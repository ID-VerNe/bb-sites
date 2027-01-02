import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { loadAdapter as loadVmAdapter, plain, jsonResponse } from "../scripts/vm-test-harness.mjs";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractMeta(source, filePath) {
  const match = source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//);
  assert.ok(match, `${filePath} must contain a /* @meta ... */ block`);
  return JSON.parse(match[1]);
}

async function loadAdapter(path, fetchImpl, extraGlobals = {}) {
  return loadVmAdapter(path, { fetch: fetchImpl, globals: extraGlobals });
}

function createConcurrencyTracker(handler) {
  let inFlight = 0;
  let maxConcurrentInFlight = 0;
  let totalCalls = 0;

  async function trackedFetch(url, options) {
    totalCalls += 1;
    inFlight += 1;
    if (inFlight > maxConcurrentInFlight) {
      maxConcurrentInFlight = inFlight;
    }
    try {
      return await handler(url, options);
    } finally {
      inFlight -= 1;
    }
  }

  return {
    fetch: trackedFetch,
    stats: () => ({ inFlight, maxConcurrentInFlight, totalCalls })
  };
}

// Build a deterministic k-ary HN tree:
// levels = [10, 10] -> 1 root + 10 depth-0 + 100 depth-1 = 111 items
// levels = [10, 10, 10] -> 1 + 10 + 100 + 1000 = 1,111 items
function buildHnTree(branchingPerLevel) {
  const items = {};
  let nextId = 1;

  function buildNode(level) {
    const id = nextId++;
    const kids = [];
    if (level < branchingPerLevel.length) {
      for (let i = 0; i < branchingPerLevel[level]; i++) {
        kids.push(buildNode(level + 1));
      }
    }
    if (level === 0) {
      items[String(id)] = {
        id,
        type: "story",
        title: "Synthetic tree story",
        url: "https://example.com/tree",
        by: "root_author",
        score: 99,
        descendants: nextId - 2,
        time: 1700000000,
        kids
      };
    } else {
      items[String(id)] = {
        id,
        type: "comment",
        by: "user_" + id,
        text: "Comment #" + id,
        time: 1700000000 + id,
        kids
      };
    }
    return id;
  }

  const rootId = buildNode(0);
  return { rootId, items, totalItems: nextId - 1 };
}

class MockDOMParser {
  static constructCount = 0;
  constructor() {
    MockDOMParser.constructCount += 1;
  }
  parseFromString(html) {
    const nextDataMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    const scriptMatches = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => ({
      textContent: m[1]
    }));
    const anchorMatches = [...html.matchAll(/<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({
      getAttribute(name) {
        return name === "href" ? m[1] : null;
      }
    }));
    const textContent = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return {
      querySelector(selector) {
        if (selector === "#__NEXT_DATA__") {
          return nextDataMatch ? { textContent: nextDataMatch[1] } : null;
        }
        return null;
      },
      querySelectorAll(selector) {
        if (selector === "script") return scriptMatches;
        if (selector === "a[href]") return anchorMatches;
        return [];
      },
      body: { textContent }
    };
  }
}

test("modified adapters pass @meta JSON and vm.Script syntax checks and _helper.js has no @meta", async () => {
  const helperSource = await readFile(new URL("../hackernews/_helper.js", import.meta.url), "utf8");
  assert.equal(/\/\*\s*@meta/.test(helperSource), false, "hackernews/_helper.js must not have an @meta header");
  new vm.Script(helperSource, { filename: "hackernews/_helper.js" });

  for (const relPath of ["hackernews/thread.js", "hackernews/top.js", "xiaoyuzhoufm/podcast.js"]) {
    const source = await readFile(new URL("../" + relPath, import.meta.url), "utf8");
    const meta = extractMeta(source, relPath);
    assert.equal(meta.max_concurrency, 4, `${relPath} must declare max_concurrency: 4`);
    const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
    new vm.Script(`(${body})`, { filename: relPath });
  }
});

test("hackernews/top bounds in-flight fetches to <= 4 for count=20 and count=50 while preserving rank order", async () => {
  for (const count of [20, 50]) {
    const ids = Array.from({ length: count + 5 }, (_, i) => 1000 + i);
    const tracker = createConcurrencyTracker(async (url) => {
      if (url.endsWith("/topstories.json")) {
        return jsonResponse(ids);
      }
      const id = Number(url.match(/item\/(\d+)\.json/)?.[1]);
      // Earlier items finish slower than later items to verify order preservation
      const idx = ids.indexOf(id);
      await delay((count - (idx % count)) % 7 + 1);
      return jsonResponse({
        id,
        type: "story",
        title: "Story " + id,
        url: "https://example.com/" + id,
        by: "author_" + id,
        score: id,
        descendants: idx
      });
    });

    const adapter = await loadAdapter("hackernews/top.js", tracker.fetch);
    const result = await adapter({ count: String(count) });
    const stats = tracker.stats();

    assert.ok(stats.maxConcurrentInFlight <= 4, `count=${count} peak concurrency was ${stats.maxConcurrentInFlight}`);
    assert.ok(stats.maxConcurrentInFlight >= 2, `count=${count} should run concurrently up to 4`);
    assert.equal(stats.inFlight, 0);
    assert.equal(result.data.count, count);
    assert.deepEqual(
      plain(result.data.posts.map((p) => ({ rank: p.rank, id: p.id }))),
      ids.slice(0, count).map((id, i) => ({ rank: i + 1, id }))
    );
  }
});

test("hackernews/thread bounds concurrency to <= 4 and preserves tree order on 111-item tree within budget", async () => {
  const tree = buildHnTree([10, 10]); // 1 + 10 + 100 = 111 items
  assert.equal(tree.totalItems, 111);

  const tracker = createConcurrencyTracker(async (url) => {
    const id = url.match(/item\/(\d+)\.json/)?.[1];
    // Vary latency by ID so children resolve out of order
    await delay((Number(id) % 5) + 1);
    return jsonResponse(tree.items[id] || null);
  });

  const adapter = await loadAdapter("hackernews/thread.js", tracker.fetch);
  const result = await adapter({ id: String(tree.rootId), depth: "2" });
  const stats = tracker.stats();

  assert.ok(stats.maxConcurrentInFlight <= 4, `111-item tree peak concurrency was ${stats.maxConcurrentInFlight}`);
  assert.ok(stats.maxConcurrentInFlight >= 2, "111-item tree should utilize concurrency up to 4");
  assert.equal(stats.inFlight, 0);
  assert.equal(result.__pinix_site_result.metadata.completeness, "complete");
  assert.equal(result.__pinix_site_result.metadata.pagination.comments_returned, 110);
  assert.equal(result.__pinix_site_result.metadata.pagination.budget_truncated, 0);
  assert.equal(result.__pinix_site_result.metadata.pagination.fetch_failed_omitted, 0);

  // Verify exact ordering of top-level comments and nested replies
  const expectedTopIds = tree.items[String(tree.rootId)].kids;
  assert.deepEqual(plain(result.data.comments.map((c) => c.id)), expectedTopIds);
  for (let i = 0; i < expectedTopIds.length; i++) {
    const expectedChildIds = tree.items[String(expectedTopIds[i])].kids;
    assert.deepEqual(plain(result.data.comments[i].replies.map((r) => r.id)), expectedChildIds);
  }
});

test("hackernews/thread enforces comment fetch budget and concurrency <= 4 on 1,111-item tree", async () => {
  const tree = buildHnTree([10, 10, 10]); // 1 + 10 + 100 + 1,000 = 1,111 items
  assert.equal(tree.totalItems, 1111);

  const tracker = createConcurrencyTracker(async (url) => {
    const id = url.match(/item\/(\d+)\.json/)?.[1];
    await delay(1);
    return jsonResponse(tree.items[id] || null);
  });

  const adapter = await loadAdapter("hackernews/thread.js", tracker.fetch);
  const result = await adapter({ id: String(tree.rootId), depth: "3" });
  const stats = tracker.stats();
  const meta = result.__pinix_site_result.metadata;

  assert.ok(stats.maxConcurrentInFlight <= 4, `1,111-item tree peak concurrency was ${stats.maxConcurrentInFlight}`);
  assert.equal(stats.inFlight, 0);
  // 1 root fetch + at most comment_fetch_budget comment fetches
  assert.ok(
    stats.totalCalls <= 1 + meta.pagination.comment_fetch_budget,
    `Expected <= ${1 + meta.pagination.comment_fetch_budget} total fetches, got ${stats.totalCalls}`
  );
  assert.equal(meta.completeness, "partial");
  assert.equal(meta.reason, "comments_omitted");
  assert.ok(meta.pagination.budget_truncated > 0, "Expected budget_truncated > 0");
  assert.equal(meta.pagination.comments_returned, meta.pagination.comment_fetch_budget);
  assert.ok(meta.warnings.some((w) => w.code === "PARTIAL_COMMENTS"));
});

test("hackernews/thread isolates per-item fetch errors without rejecting the adapter", async () => {
  const items = {
    "500": { id: 500, type: "story", title: "Resilience test", by: "op", score: 10, descendants: 5, time: 1700000000, kids: [501, 502, 503, 504] },
    "501": { id: 501, type: "comment", by: "a", text: "ok 1", time: 1700000001, kids: [505] },
    "504": { id: 504, type: "comment", by: "d", text: "ok 4", time: 1700000004, kids: [] },
    "505": { id: 505, type: "comment", by: "e", text: "nested ok", time: 1700000005, kids: [] }
  };

  const adapter = await loadAdapter("hackernews/thread.js", async (url) => {
    const id = url.match(/item\/(\d+)\.json/)?.[1];
    if (id === "502") throw new TypeError("Failed to fetch");
    if (id === "503") return jsonResponse({ error: "rate limited" }, false, 429);
    return jsonResponse(items[id] || null);
  });

  const result = await adapter({ id: "500", depth: "2" });
  const meta = result.__pinix_site_result.metadata;

  assert.equal(result.error, undefined);
  assert.equal(result.data.post.id, 500);
  assert.deepEqual(plain(result.data.comments.map((c) => c.id)), [501, 504]);
  assert.deepEqual(plain(result.data.comments[0].replies.map((r) => r.id)), [505]);
  assert.equal(meta.completeness, "partial");
  assert.equal(meta.reason, "comments_omitted");
  assert.equal(meta.pagination.fetch_failed_omitted, 2);
  assert.equal(meta.pagination.comments_returned, 3);
  assert.ok(meta.warnings.some((w) => w.code === "PARTIAL_COMMENTS"));
});

test("xiaoyuzhoufm/podcast bounds in-flight episode fetches to <= 4 and preserves episode order", async () => {
  const pid = "626b46ea9cbbf0451cf5a962";
  const buildId = "build-123";
  const eids = Array.from({ length: 22 }, (_, i) => i.toString(16).padStart(24, "a"));

  const nextData = {
    buildId,
    props: {
      pageProps: {
        podcast: {
          title: "Test Podcast",
          author: "Host",
          description: "Podcast description",
          subscriptionCount: 1234,
          episodeCount: 22,
          latestEpisodePubDate: "2026-12-01"
        }
      }
    }
  };
  const schema = {
    "@context": "https://schema.org",
    workExample: eids.map((eid, i) => ({
      name: "Episode " + i,
      datePublished: "2026-12-" + String((i % 28) + 1).padStart(2, "0") + "T00:00:00Z",
      description: "Desc " + i
    }))
  };
  const episodeLinksHtml = eids.map((eid) => `<a href="/episode/${eid}">${eid}</a>`).join("");
  const pageHtml = `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script><script type="application/ld+json">${JSON.stringify(schema)}</script></head><body>${episodeLinksHtml}</body></html>`;

  const tracker = createConcurrencyTracker(async (url) => {
    if (url === "https://www.xiaoyuzhoufm.com/podcast/" + pid) {
      return { ok: true, status: 200, text: async () => pageHtml };
    }
    const eid = url.match(/episode\/([a-f0-9]{24})\.json/)?.[1];
    const idx = eids.indexOf(eid);
    // Earlier episodes resolve slower than later episodes to test order preservation
    await delay((20 - (idx % 20)) % 6 + 1);
    if (idx === 5) {
      return jsonResponse({}, false, 500);
    }
    return jsonResponse({
      pageProps: {
        episode: {
          playCount: 100 + idx,
          commentCount: 10 + idx,
          favoriteCount: 5 + idx,
          shownotes: `<p>Notes for ${idx} <a href="https://example.com/ep/${idx}">link</a></p>`
        }
      }
    });
  });

  MockDOMParser.constructCount = 0;
  const adapter = await loadAdapter("xiaoyuzhoufm/podcast.js", tracker.fetch, {
    DOMParser: MockDOMParser
  });
  const result = await adapter({ pid });
  const stats = tracker.stats();

  assert.ok(stats.maxConcurrentInFlight <= 4, `podcast peak concurrency was ${stats.maxConcurrentInFlight}`);
  assert.ok(stats.maxConcurrentInFlight >= 2, "podcast should run concurrently up to 4");
  assert.equal(stats.inFlight, 0);
  assert.equal(MockDOMParser.constructCount, 1, "should reuse a single DOMParser instance per run");
  assert.equal(result.episodes.length, 20);
  assert.deepEqual(plain(result.episodes.map((ep) => ep.eid)), eids.slice(0, 20));
  assert.deepEqual(plain(result.episodes.map((ep) => ep.title)), eids.slice(0, 20).map((_, i) => "Episode " + i));
  assert.equal(result.episodes[0].playCount, 100);
  assert.equal(result.episodes[0].links[0], "https://example.com/ep/0");
  assert.equal(result.episodes[5].playCount, null);
  assert.equal(result.episodes[19].playCount, 119);
});

test("xiaoyuzhoufm/podcast supports optional count (0..20) with clamping and single DOMParser allocation", async () => {
  const pid = "626b46ea9cbbf0451cf5a962";
  const buildId = "build-123";
  const eids = Array.from({ length: 22 }, (_, i) => i.toString(16).padStart(24, "b"));
  const nextData = {
    buildId,
    props: {
      pageProps: {
        podcast: {
          title: "Bounded Podcast",
          author: "Host",
          description: "Podcast description",
          subscriptionCount: 500,
          episodeCount: 22,
          latestEpisodePubDate: "2026-12-01"
        }
      }
    }
  };
  const schema = {
    "@context": "https://schema.org",
    workExample: eids.map((_, i) => ({
      name: "Episode " + i,
      datePublished: "2026-12-01T00:00:00Z",
      description: "Desc " + i
    }))
  };
  const pageHtml = `<html><head><script id="__NEXT_DATA__">${JSON.stringify(nextData)}</script><script>${JSON.stringify(schema)}</script></head><body>${eids.map((eid) => `<a href="/episode/${eid}">${eid}</a>`).join("")}</body></html>`;

  async function runWithCount(countArg) {
    const tracker = createConcurrencyTracker(async (url) => {
      if (url === "https://www.xiaoyuzhoufm.com/podcast/" + pid) {
        return { ok: true, status: 200, text: async () => pageHtml };
      }
      const eid = url.match(/episode\/([a-f0-9]{24})\.json/)?.[1];
      const idx = eids.indexOf(eid);
      await delay(1);
      return jsonResponse({
        pageProps: {
          episode: {
            playCount: 100 + idx,
            commentCount: 10 + idx,
            favoriteCount: 5 + idx,
            shownotes: `<p>Notes ${idx} <a href="https://example.com/${idx}">link</a></p>`
          }
        }
      });
    });
    MockDOMParser.constructCount = 0;
    const adapter = await loadAdapter("xiaoyuzhoufm/podcast.js", tracker.fetch, { DOMParser: MockDOMParser });
    const args = countArg === undefined ? { pid } : { pid, count: countArg };
    const result = plain(await adapter(args));
    return { result, stats: tracker.stats(), parserCount: MockDOMParser.constructCount };
  }

  const r5 = await runWithCount("5");
  assert.equal(r5.stats.totalCalls, 6);
  assert.ok(r5.stats.maxConcurrentInFlight <= 4);
  assert.equal(r5.parserCount, 1);
  assert.equal(r5.result.episodes.length, 5);
  assert.equal(r5.result.episodes[4].playCount, 104);

  const r0 = await runWithCount("0");
  assert.equal(r0.stats.totalCalls, 1);
  assert.equal(r0.parserCount, 1);
  assert.equal(r0.result.title, "Bounded Podcast");
  assert.equal(r0.result.episodeCount, 22);
  assert.deepEqual(r0.result.episodes, []);

  const rNeg = await runWithCount("-1");
  assert.equal(rNeg.stats.totalCalls, 1);
  assert.deepEqual(rNeg.result.episodes, []);

  const rOver = await runWithCount("99");
  assert.equal(rOver.stats.totalCalls, 21);
  assert.equal(rOver.parserCount, 1);
  assert.equal(rOver.result.episodes.length, 20);

  const rNaN = await runWithCount("abc");
  assert.equal(rNaN.stats.totalCalls, 21);
  assert.equal(rNaN.parserCount, 1);
  assert.equal(rNaN.result.episodes.length, 20);
});

test("hackernews/top and hackernews/thread delegate fetch error and HTTP status handling to fetchHnJson", async () => {
  const topNetFail = await loadAdapter("hackernews/top.js", async () => {
    throw new TypeError("Failed to fetch");
  });
  const topNetRes = plain(await topNetFail({ count: "5" }));
  assert.equal(topNetRes.error, "Fetch failed: Failed to fetch");
  assert.match(topNetRes.hint, /hacker-news\.firebaseio\.com origin context/);
  assert.equal(topNetRes.url, "https://hacker-news.firebaseio.com/v0/topstories.json");

  const topHttpFail = await loadAdapter("hackernews/top.js", async () => jsonResponse({}, false, 503));
  assert.deepEqual(plain(await topHttpFail({ count: "5" })), { error: "HTTP 503" });

  const threadNetFail = await loadAdapter("hackernews/thread.js", async () => {
    throw new TypeError("Network down");
  });
  const threadNetRes = plain(await threadNetFail({ id: "12345" }));
  assert.equal(threadNetRes.error, "Fetch failed: Network down");
  assert.match(threadNetRes.hint, /hacker-news\.firebaseio\.com origin context/);
  assert.equal(threadNetRes.url, "https://hacker-news.firebaseio.com/v0/item/12345.json");

  const threadHttpFail = await loadAdapter("hackernews/thread.js", async () => jsonResponse({}, false, 429));
  assert.deepEqual(plain(await threadHttpFail({ id: "12345" })), { error: "HTTP 429" });
});

