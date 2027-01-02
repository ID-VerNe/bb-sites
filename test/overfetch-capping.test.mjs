import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadAdapter, plain } from "../scripts/vm-test-harness.mjs";

// Regression tests for upstream limit clamping and pre-map capping across:
// producthunt/today.js, zhihu/hot.js, twitter/search.js, boss/search.js, xiaohongshu/search.js
// Run: node --test test/overfetch-capping.test.mjs

async function loadStandaloneAdapter(relPath, sandboxOverrides = {}) {
  const sandbox = {
    Date,
    Math,
    JSON,
    Promise,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    document: { querySelector: () => null, querySelectorAll: () => [], title: "", cookie: "" },
    location: { href: "https://example.com/", search: "" },
    window: {},
    ...sandboxOverrides
  };
  sandbox.globalThis = sandbox;
  return loadAdapter(relPath, { globals: sandbox });
}

test("producthunt/today.js passes clamped $first GraphQL variable and stops mapping at count", async () => {
  const requests = [];
  let excessReads = 0;

  const makeEdges = (n) =>
    Array.from({ length: n }, (_, i) => {
      const node = {
        id: String(i + 1),
        name: `Product ${i + 1}`,
        tagline: `Tag ${i + 1}`,
        description: `Desc ${i + 1}`,
        votesCount: 100 - i,
        commentsCount: i,
        slug: `prod-${i + 1}`,
        topics: { edges: [] },
        makers: []
      };
      if (i >= 5) {
        return {
          get node() {
            excessReads++;
            return node;
          }
        };
      }
      return { node };
    });

  const adapter = await loadStandaloneAdapter("producthunt/today.js", {
    fetch: async (_url, init) => {
      const payload = JSON.parse(init.body);
      requests.push(payload);
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { homefeed: { edges: makeEdges(50) } } })
      };
    }
  });

  // Default count = 20
  const defRes = plain(await adapter({}));
  assert.equal(requests[0].variables.first, 20);
  assert.match(requests[0].query, /first:\s*\$first/);
  assert.equal(defRes.count, 20);

  // Small count = 5 -> stops mapping after 5 even when 50 edges returned
  excessReads = 0;
  const smallRes = plain(await adapter({ count: "5" }));
  assert.equal(requests[1].variables.first, 5);
  assert.equal(smallRes.count, 5);
  assert.equal(excessReads, 0, "Must not read or map GraphQL edges beyond count=5");

  // Max count clamped to 50
  await adapter({ count: "200" });
  assert.equal(requests[2].variables.first, 50);

  // Zero / negative count clamped to 1
  await adapter({ count: "0" });
  assert.equal(requests[3].variables.first, 1);
  await adapter({ count: "-10" });
  assert.equal(requests[4].variables.first, 1);
});

test("zhihu/hot.js passes clamped limit in URL and maps at most count items", async () => {
  const seenUrls = [];
  let excessMapped = 0;

  const makeItems = (n) =>
    Array.from({ length: n }, (_, i) => {
      const item = {
        target: { id: 1000 + i, title: `Topic ${i}`, excerpt: "ex", answer_count: 1, follower_count: 2 },
        detail_text: "100 万热度",
        trend: 0,
        debut: false
      };
      if (i >= 5) {
        return {
          get target() {
            excessMapped++;
            return item.target;
          },
          detail_text: item.detail_text,
          trend: 0,
          debut: false
        };
      }
      return item;
    });

  const adapter = await loadStandaloneAdapter("zhihu/hot.js", {
    fetch: async (url) => {
      seenUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: makeItems(50) })
      };
    }
  });

  // Default = 20
  const defRes = plain(await adapter({}));
  assert.equal(seenUrls[0], "https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=20");
  assert.equal(defRes.count, 20);

  // Small count = 5
  excessMapped = 0;
  const smallRes = plain(await adapter({ count: "5" }));
  assert.equal(seenUrls[1], "https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=5");
  assert.equal(smallRes.count, 5);
  assert.equal(excessMapped, 0, "Must not map Zhihu items beyond count=5");

  // Max = 50, zero/negative = 1
  await adapter({ count: "99" });
  assert.equal(seenUrls[2], "https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=50");
  await adapter({ count: "0" });
  assert.equal(seenUrls[3], "https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=1");
  await adapter({ count: "-5" });
  assert.equal(seenUrls[4], "https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=1");
});

test("boss/search.js passes clamped pageSize and slices rawJobs before mapping", async () => {
  const seenUrls = [];
  let excessMapped = 0;

  const makeJobs = (n) =>
    Array.from({ length: n }, (_, i) => {
      const job = {
        jobName: `Engineer ${i}`,
        salaryDesc: "30-50K",
        brandName: `Corp ${i}`,
        cityName: "北京",
        encryptJobId: `job_${i}`
      };
      if (i >= 5) {
        return {
          get jobName() {
            excessMapped++;
            return job.jobName;
          }
        };
      }
      return job;
    });

  const adapter = await loadStandaloneAdapter("boss/search.js", {
    fetch: async (url) => {
      seenUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: 0, zpData: { totalCount: 50, jobList: makeJobs(50) } })
      };
    }
  });

  // Omitted count -> pageSize=15
  const defRes = plain(await adapter({ query: "AI" }));
  assert.equal(new URL(seenUrls[0]).searchParams.get("pageSize"), "15");
  assert.equal(defRes.total, 50);

  // Small count = 5 -> pageSize=5 and pre-map capped at 5
  excessMapped = 0;
  const smallRes = plain(await adapter({ query: "AI", count: "5" }));
  assert.equal(new URL(seenUrls[1]).searchParams.get("pageSize"), "5");
  assert.equal(smallRes.count, 5);
  assert.equal(smallRes.total, 50);
  assert.equal(excessMapped, 0, "Must not map BOSS job objects beyond limit=5");

  // Large count = 30 -> pageSize capped at 15
  await adapter({ query: "AI", count: "30" });
  assert.equal(new URL(seenUrls[2]).searchParams.get("pageSize"), "15");

  // Zero / negative count clamped to 1
  await adapter({ query: "AI", count: "0" });
  assert.equal(new URL(seenUrls[3]).searchParams.get("pageSize"), "1");
  await adapter({ query: "AI", count: "-2" });
  assert.equal(new URL(seenUrls[4]).searchParams.get("pageSize"), "1");
});

test("twitter/search.js requests remaining page size across pages, clamps count >= 1, and caps collect before mapping", async () => {
  const requestedCounts = [];
  let excessTweetReads = 0;

  const makePageEntries = (startId, n, cursorVal, trapAfterIdx = null) => {
    const entries = Array.from({ length: n }, (_, i) => {
      const result = {
        rest_id: String(startId + i),
        core: { user_results: { result: { core: { screen_name: "u" + i, name: "U" + i } } } },
        details: { full_text: "tweet " + (startId + i), created_at_ms: 1797390890000 },
        counts: { favorite_count: i, retweet_count: 0 }
      };
      if (trapAfterIdx !== null && i >= trapAfterIdx) {
        return {
          content: {
            get itemContent() {
              excessTweetReads++;
              return { tweet_results: { result } };
            }
          }
        };
      }
      return { content: { itemContent: { tweet_results: { result } } } };
    });
    if (cursorVal) {
      entries.push({
        content: { __typename: "TimelineTimelineCursor", cursor_type: "Bottom", value: cursorVal }
      });
    }
    return {
      data: {
        search_by_raw_query: {
          search_timeline: {
            timeline: { instructions: [{ entries }] }
          }
        }
      }
    };
  };

  let mode = "small";
  let pageNum = 0;
  const adapter = await loadAdapter("twitter/search.js", {
    fetch: async (url) => {
      const vars = JSON.parse(decodeURIComponent(url.match(/variables=([^&]+)/)[1]));
      requestedCounts.push(vars.count);
      pageNum++;
      if (mode === "small") {
        return { ok: true, status: 200, json: async () => makePageEntries(1, 50, "c2", 5) };
      }
      if (mode === "multipage") {
        if (pageNum === 1) {
          return { ok: true, status: 200, json: async () => makePageEntries(1, 20, "cursor_page_2") };
        }
        return { ok: true, status: 200, json: async () => makePageEntries(21, 20, "cursor_page_3", 5) };
      }
      return { ok: true, status: 200, json: async () => makePageEntries(1, 5, null) };
    },
    globals: {
      document: { cookie: "ct0=test_ct0_token" },
      window: { location: { pathname: "/search" } },
      performance: { getEntriesByType: () => [] },
      setTimeout: (fn) => { fn(); return 0; }
    }
  });

  // 1. Small count=5 requests count=5 and does not read/map items beyond 5
  mode = "small";
  pageNum = 0;
  excessTweetReads = 0;
  const smallRes = plain(await adapter({ query: "test", count: "5" }));
  assert.deepEqual(requestedCounts.slice(-1), [5]);
  assert.equal(smallRes.count, 5);
  assert.equal(excessTweetReads, 0, "twitter/search must stop parsing tweets once tweets.length >= count");

  // 2. Multi-page count=25 requests 20 on page 1, then 5 on page 2, and stops parsing at 25
  mode = "multipage";
  pageNum = 0;
  requestedCounts.length = 0;
  excessTweetReads = 0;
  const multiRes = plain(await adapter({ query: "test", count: "25" }));
  assert.deepEqual(requestedCounts, [20, 5]);
  assert.equal(multiRes.count, 25);
  assert.equal(excessTweetReads, 0, "twitter/search page 2 must stop parsing tweets at 25");

  // 3. Zero and negative count clamped to 1
  mode = "clamp";
  requestedCounts.length = 0;
  await adapter({ query: "test", count: "0" });
  await adapter({ query: "test", count: "-5" });
  assert.deepEqual(requestedCounts, [1, 1]);
});

test("xiaohongshu/search.js clamps pageSize, restores previous pageSize in finally, and pre-map caps notes", async () => {
  const seenPageSizes = [];
  let excessMapped = 0;

  class MockXMLHttpRequest {
    open(method, url) { this._method = method; this._url = url; }
    send(body) { this._body = body; }
  }

  const makeItems = (n) =>
    Array.from({ length: n }, (_, i) => {
      const id = (0x69aa716000000000n + BigInt(i)).toString(16);
      const item = {
        id,
        xsecToken: `tok_${i}`,
        noteCard: {
          displayTitle: `Note ${i}`,
          type: "normal",
          user: { nickname: `Author ${i}`, userId: `u_${i}` },
          interactInfo: { likedCount: String(i) },
          lastUpdateTime: 1700000000 + i
        }
      };
      return item;
    });

  let sandboxRef;
  const searchStore = {
    filters: [{ id: "sort_type", filterTags: [{ id: "general", name: "综合" }] }],
    searchContext: { pageSize: 20 },
    feeds: [],
    hasMore: true,
    mutateSearchValue() {},
    resetSearchNoteStore() {},
    searchNotes() {
      seenPageSizes.push(this.searchContext.pageSize);
      const xhr = new sandboxRef.XMLHttpRequest();
      xhr.open("POST", "https://edith.xiaohongshu.com/api/sns/web/v1/search/notes");
      xhr.send("{}");
      xhr.readyState = 4;
      xhr.responseText = JSON.stringify({ success: true, data: { items: makeItems(50), has_more: true } });
      if (xhr.onreadystatechange) xhr.onreadystatechange();
    }
  };

  const router = {
    currentRoute: { value: { path: "/explore", query: {} } },
    push(loc) {
      this.currentRoute.value = { path: loc.path, query: loc.query || {} };
      return Promise.resolve();
    }
  };

  const stores = new Map([
    ["user", { loggedIn: true }],
    ["search", searchStore]
  ]);

  const sandbox = {
    console,
    URL,
    Date,
    Math,
    JSON,
    Promise,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    document: {
      querySelector: (sel) => (sel === "#app" ? { __vue_app__: { config: { globalProperties: { $pinia: { _s: stores }, $router: router } } } } : null),
      querySelectorAll: () => []
    },
    XMLHttpRequest: MockXMLHttpRequest,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}), clone() { return this; } })
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandboxRef = sandbox;

  const runSearch = async (args) => {
    const adapter = await loadAdapter("xiaohongshu/search.js", {
      globals: sandbox,
      onContextReady(ctx) {
        vm.runInContext(`
          const __origMap = helper.mapNoteCardItem;
          helper.mapNoteCardItem = function(item) {
            if (globalThis.__countMapCalls) globalThis.__mapCalls++;
            return __origMap(item);
          };
          const __origRemember = helper.rememberNoteTokens;
          helper.rememberNoteTokens = function(items) {
            globalThis.__countMapCalls = false;
            const r = __origRemember(items);
            globalThis.__countMapCalls = true;
            return r;
          };
          globalThis.__mapCalls = 0;
          globalThis.__countMapCalls = false;
        `, ctx);
      }
    });
    const res = plain(await adapter(args));
    return { res, mapCalls: sandbox.__mapCalls };
  };

  // count=5 -> pageSize=5 during request, restored to 20 after, and maps only 5 notes
  const { res: r5, mapCalls: m5 } = await runSearch({ query: "coffee", count: "5" });
  assert.equal(seenPageSizes[0], 5);
  assert.equal(searchStore.searchContext.pageSize, 20, "searchContext.pageSize must be restored in finally");
  assert.equal(r5.count, 5);
  assert.equal(m5, 5, "xiaohongshu/search must break out of mapping loop once notes.length >= limit");

  // count=0 -> clamped to 1, restored to 20 after
  const { res: r0, mapCalls: m0 } = await runSearch({ query: "coffee", count: "0" });
  assert.equal(seenPageSizes[1], 1);
  assert.equal(searchStore.searchContext.pageSize, 20);
  assert.equal(r0.count, 1);
  assert.equal(m0, 1);
});

test("twitter/thread.js bounds pagination and extraction with optional count and max_pages", async () => {
  let excessReads = 0;

  function makeThreadPage(pageIdx, countPerPage, nextCursor, trapAfterIdx = null) {
    const startId = 1000 + pageIdx * 100;
    const entries = Array.from({ length: countPerPage }, (_, i) => {
      const tweetResult = {
        rest_id: String(startId + i),
        core: { user_results: { result: { core: { screen_name: "u" + i, name: "U" + i } } } },
        details: { full_text: "reply " + (startId + i), created_at_ms: 1797390890000 },
        counts: { favorite_count: i, retweet_count: 0 }
      };
      if (trapAfterIdx !== null && i >= trapAfterIdx) {
        return {
          content: {
            get itemContent() {
              excessReads += 1;
              return { tweet_results: { result: tweetResult } };
            }
          }
        };
      }
      return { content: { itemContent: { tweet_results: { result: tweetResult } } } };
    });
    if (nextCursor) {
      entries.push({
        content: { entryType: "TimelineTimelineCursor", cursorType: "Bottom", value: nextCursor }
      });
    }
    return {
      data: {
        threaded_conversation_with_injections_v2: {
          instructions: [{ entries }]
        }
      }
    };
  }

  async function runThread(args, trapAfterIdx = null) {
    let fetchCalls = 0;
    excessReads = 0;
    const adapter = await loadAdapter("twitter/thread.js", {
      fetch: async () => {
        const pageIdx = fetchCalls++;
        const nextCursor = pageIdx < 5 ? "cursor-" + (pageIdx + 1) : null;
        return {
          ok: true,
          status: 200,
          json: async () => makeThreadPage(pageIdx, 20, nextCursor, pageIdx === 0 ? trapAfterIdx : null)
        };
      },
      globals: {
        document: { cookie: "ct0=testcsrf123", querySelectorAll: () => [] },
        location: { href: "https://x.com/home" }
      }
    });
    const res = plain(await adapter({ tweet_id: "1000", ...args }));
    return { res, fetchCalls, excessReads };
  }

  // count="5" -> 1 fetch, 5 tweets, zero reads past index 5
  const rCount5 = await runThread({ count: "5" }, 5);
  assert.equal(rCount5.fetchCalls, 1);
  assert.equal(rCount5.res.count, 5);
  assert.equal(rCount5.res.tweets.length, 5);
  assert.equal(rCount5.excessReads, 0, "Must not unwrap entries past count");

  // max_pages="1" -> 1 fetch, 20 tweets
  const rMax1 = await runThread({ max_pages: "1" });
  assert.equal(rMax1.fetchCalls, 1);
  assert.equal(rMax1.res.count, 20);

  // Boundary clamping: count="0" / "-5" -> 1, count="200" -> 100, max_pages="0" -> 1, max_pages="99" -> 5
  const rZero = await runThread({ count: "0" }, 1);
  assert.equal(rZero.fetchCalls, 1);
  assert.equal(rZero.res.count, 1);
  assert.equal(rZero.excessReads, 0);

  const rNeg = await runThread({ count: "-5", max_pages: "-2" }, 1);
  assert.equal(rNeg.fetchCalls, 1);
  assert.equal(rNeg.res.count, 1);

  const rOver = await runThread({ count: "200", max_pages: "99" });
  assert.equal(rOver.fetchCalls, 5);
  assert.equal(rOver.res.count, 100);

  // Default omitted -> backward-compatible 5 pages, 100 tweets
  const rDef = await runThread({});
  assert.equal(rDef.fetchCalls, 5);
  assert.equal(rDef.res.count, 100);

  // Non-numeric ignored -> fallback to defaults
  const rNaN = await runThread({ count: "abc", max_pages: "xyz" });
  assert.equal(rNaN.fetchCalls, 5);
  assert.equal(rNaN.res.count, 100);
});

