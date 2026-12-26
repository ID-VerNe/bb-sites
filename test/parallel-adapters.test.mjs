import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const ADAPTER_FILES = [
  "weibo/favorites.js",
  "douban/movie.js",
  "douban/movie-hot.js",
  "bilibili/video.js",
  "bilibili/me.js",
  "bilibili/opus.js",
  "weibo/user.js",
  "reddit/posts.js",
  "xiaoyuzhoufm/episode.js",
];

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function jsonResponse(body, { ok = true, status = 200, headers = null } = {}) {
  return {
    ok,
    status,
    headers: headers
      ? {
          get(name) {
            const key = name.toLowerCase();
            for (const [k, v] of Object.entries(headers)) {
              if (k.toLowerCase() === key) return String(v);
            }
            return null;
          },
        }
      : undefined,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

async function loadAdapter(relPath, fetchImpl, extraGlobals = {}) {
  const source = await readFile(new URL("../" + relPath, import.meta.url), "utf8");
  const stripped = source.replace(/\/\*[\s\S]*?\*\//, "").trim();
  const script = new vm.Script("(" + stripped + ")", { filename: relPath });
  const context = vm.createContext({
    fetch: fetchImpl,
    console,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    ...extraGlobals,
  });
  const fn = script.runInContext(context);
  assert.equal(typeof fn, "function");
  return fn;
}

/**
 * Simulates a 20ms network RTT and tracks concurrent waves.
 * Any fetches started while another wave is NOT yet finished overlap in the same wave;
 * a new wave starts whenever inFlight transitions from 0 -> 1.
 */
function createWaveTracker(handler, rttMs = 20) {
  let inFlight = 0;
  let maxInFlight = 0;
  let waves = 0;
  const waveLog = [];
  let currentWave = null;

  const fetchImpl = async (url, options) => {
    if (inFlight === 0) {
      waves++;
      currentWave = [];
      waveLog.push(currentWave);
    }
    const myWave = currentWave;
    myWave.push(url);
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    try {
      await new Promise((r) => setTimeout(r, rttMs));
      return await handler(url, options);
    } finally {
      inFlight--;
    }
  };

  return {
    fetchImpl,
    stats: () => ({ waves, maxInFlight, waveLog }),
  };
}

test("all 9 modified adapters have valid @meta JSON and parse cleanly via vm.Script", async () => {
  for (const relPath of ADAPTER_FILES) {
    const source = await readFile(new URL("../" + relPath, import.meta.url), "utf8");
    const metaMatch = source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//);
    assert.ok(metaMatch, `${relPath} missing @meta block`);
    const meta = JSON.parse(metaMatch[1]);
    assert.equal(typeof meta.name, "string", `${relPath} meta.name`);
    assert.equal(typeof meta.description, "string", `${relPath} meta.description`);
    assert.equal(typeof meta.domain, "string", `${relPath} meta.domain`);
    assert.equal(typeof meta.args, "object", `${relPath} meta.args`);
    assert.equal(typeof meta.readOnly, "boolean", `${relPath} meta.readOnly`);
    assert.equal(typeof meta.example, "string", `${relPath} meta.example`);

    const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
    const script = new vm.Script("(" + body + ")", { filename: relPath });
    const fn = script.runInNewContext({});
    assert.equal(typeof fn, "function", `${relPath} body should evaluate to function`);
  }
});

test("weibo/favorites.js completes 10-page page=all in 4 waves with max concurrency 4 and preserves order", async () => {
  const tracker = createWaveTracker(async (url) => {
    if (url.startsWith("/ajax/favorites/tags")) {
      return jsonResponse({ fav_total_num: 160 });
    }
    const m = url.match(/page=(\d+)/);
    const pageNum = Number(m[1]);
    return jsonResponse({
      ok: 1,
      data: [
        {
          idstr: String(pageNum * 100 + 1),
          mblogid: "m" + pageNum + "_1",
          text_raw: "Post " + pageNum + "-1",
          created_at: "2026-01-01",
          user: { id: 10, screen_name: "u" + pageNum },
        },
        {
          idstr: String(pageNum * 100 + 2),
          mblogid: "m" + pageNum + "_2",
          text_raw: "Post " + pageNum + "-2",
          created_at: "2026-01-01",
          user: { id: 10, screen_name: "u" + pageNum },
        },
      ],
    });
  }, 20);

  const adapter = await loadAdapter("weibo/favorites.js", tracker.fetchImpl);
  const res = plain(await adapter({ page: "all" }));
  const { waves, maxInFlight, waveLog } = tracker.stats();

  assert.equal(waves, 4, `expected 4 waves, got ${waves}: ${JSON.stringify(waveLog)}`);
  assert.equal(maxInFlight, 4);
  assert.equal(res.total, 160);
  assert.equal(res.count, 20);
  assert.deepEqual(
    res.posts.map((p) => p.text),
    Array.from({ length: 10 }, (_, i) => [`Post ${i + 1}-1`, `Post ${i + 1}-2`]).flat()
  );
});

test("weibo/favorites.js stops scheduling new batches after empty page and returns first error in page order", async () => {
  // Empty page stops scheduling further batches
  const seenPages = [];
  const adapterEmpty = await loadAdapter("weibo/favorites.js", async (url) => {
    if (url.startsWith("/ajax/favorites/tags")) return jsonResponse({ fav_total_num: 320 });
    const p = Number(url.match(/page=(\d+)/)[1]);
    seenPages.push(p);
    if (p <= 2) {
      return jsonResponse({
        ok: 1,
        data: [{ idstr: String(p), mblogid: "m" + p, text_raw: "P" + p, user: { id: 1, screen_name: "u" } }],
      });
    }
    if (p === 3) return jsonResponse({ ok: 1, data: [] });
    // Page 4 error should NOT override empty page 3 stop
    return jsonResponse({}, { ok: false, status: 500 });
  });

  const emptyRes = plain(await adapterEmpty({ page: "all" }));
  assert.equal(emptyRes.error, undefined);
  assert.equal(emptyRes.count, 2);
  assert.deepEqual(seenPages.sort((a, b) => a - b), [1, 2, 3, 4]);

  // First error in page order (page 2 fails slower than page 3, but page 2 error must be returned)
  const adapterErr = await loadAdapter("weibo/favorites.js", async (url) => {
    if (url.startsWith("/ajax/favorites/tags")) return jsonResponse({ fav_total_num: 160 });
    const p = Number(url.match(/page=(\d+)/)[1]);
    if (p === 2) {
      await new Promise((r) => setTimeout(r, 25));
      return jsonResponse({}, { ok: false, status: 403 });
    }
    if (p === 3) {
      await new Promise((r) => setTimeout(r, 5));
      return jsonResponse({ ok: 0, msg: "rate limited" });
    }
    return jsonResponse({
      ok: 1,
      data: [{ idstr: String(p), mblogid: "m" + p, text_raw: "P" + p, user: { id: 1, screen_name: "u" } }],
    });
  });

  const errRes = plain(await adapterErr({ page: "all" }));
  assert.equal(errRes.error, "HTTP 403");
});

test("douban/movie.js runs in 2 waves on happy path and 3 waves on comments fallback with deterministic warning order", async () => {
  const SUBJECT = {
    id: "3541415",
    subtype: "Movie",
    is_tv: false,
    title: "Inception",
    release_year: "2010",
    url: "https://movie.douban.com/subject/3541415/",
    actors: ["Leo"],
    directors: ["Nolan"],
    types: ["Sci-Fi"],
    playable: true,
    rate: "9.4",
    duration: "148m",
    region: "US",
    episodes_count: "",
  };

  const fakeDOMParser = class {
    parseFromString() {
      return {
        querySelector(sel) {
          if (sel === '[property="v:summary"]') return { textContent: "HTML summary" };
          if (sel === '[property="v:votes"]') return { textContent: "1000" };
          if (sel === "#info") return { innerText: "IMDb: tt1375666" };
          return null;
        },
        querySelectorAll(sel) {
          if (sel === "#hot-comments .comment-item") {
            return [
              {
                querySelector(s) {
                  if (s === ".comment-info a") return { textContent: "Alice" };
                  if (s === ".comment-info .rating") return { title: "力荐" };
                  if (s === ".short") return { textContent: "Great" };
                  if (s === ".vote-count") return { textContent: "42" };
                  if (s === ".comment-time") return { textContent: "2026-01-01" };
                  return null;
                },
              },
            ];
          }
          return [];
        },
      };
    }
  };

  // Happy path: 2 waves (abstract -> rexxar + page)
  const happyTracker = createWaveTracker(async (url) => {
    if (url.includes("subject_abstract")) return jsonResponse({ r: 0, subject: SUBJECT });
    if (url.includes("rexxar")) return jsonResponse({ intro: "rexxar", aka: ["盗梦空间"] });
    if (url.includes("/subject/3541415/")) return jsonResponse("<html></html>");
    throw new Error("unexpected url: " + url);
  }, 20);

  const happyAdapter = await loadAdapter("douban/movie.js", happyTracker.fetchImpl, {
    DOMParser: fakeDOMParser,
  });
  const happyRes = plain(await happyAdapter({ id: "3541415" }));
  assert.equal(happyTracker.stats().waves, 2);
  assert.equal(happyRes.summary, "HTML summary");
  assert.equal(happyRes.imdb, "tt1375666");
  assert.equal(happyRes.hot_comments.length, 1);

  // Fallback path: 3 waves (abstract -> rexxar + page -> comments)
  // Also verify warning order: even if page fails faster than rexxar, REXXAR warning comes first
  const fallbackTracker = createWaveTracker(async (url) => {
    if (url.includes("subject_abstract")) return jsonResponse({ r: 0, subject: SUBJECT });
    if (url.includes("rexxar")) {
      await new Promise((r) => setTimeout(r, 15));
      return jsonResponse({}, { ok: false, status: 503 });
    }
    if (url.endsWith("/subject/3541415/")) {
      throw new TypeError("Failed to fetch");
    }
    if (url.includes("/comments?")) {
      return jsonResponse({ result: { normal: [{ user: { name: "Bob" }, content: "Nice", votes: 3 }] } });
    }
    throw new Error("unexpected url: " + url);
  }, 20);

  const fallbackAdapter = await loadAdapter("douban/movie.js", fallbackTracker.fetchImpl);
  const fallbackRes = plain(await fallbackAdapter({ id: "3541415" }));
  assert.equal(fallbackTracker.stats().waves, 3);
  assert.deepEqual(
    fallbackRes.warnings.map((w) => w.code),
    ["REXXAR_HTTP", "PAGE_FETCH_FAILED"]
  );
  assert.equal(fallbackRes.hot_comments.length, 1);
  assert.equal(fallbackRes.hot_comments[0].author, "Bob");
});

test("bilibili/video.js runs in 1 wave and isolates archive/related failures", async () => {
  const tracker = createWaveTracker(async (url) => {
    if (url.includes("/view?")) {
      return jsonResponse({
        code: 0,
        data: {
          bvid: "BV1test",
          aid: 123,
          title: "Test Video",
          desc: "Desc",
          pic: "https://pic",
          duration: 125,
          owner: { name: "Up", mid: 1, face: "f" },
          tname: "Tech",
          stat: { view: 100 },
          pages: [],
        },
      });
    }
    if (url.includes("/archive/related?")) {
      return jsonResponse({
        code: 0,
        data: [{ bvid: "BV2", title: "Rel", owner: { name: "U2" }, stat: { view: 50 }, duration: 60 }],
      });
    }
    throw new Error("unexpected url: " + url);
  }, 20);

  const adapter = await loadAdapter("bilibili/video.js", tracker.fetchImpl);
  const res = plain(await adapter({ bvid: "BV1test" }));
  assert.equal(tracker.stats().waves, 1);
  assert.equal(res.title, "Test Video");
  assert.equal(res.related.length, 1);

  // Isolate archive/related failure
  const failAdapter = await loadAdapter("bilibili/video.js", async (url) => {
    if (url.includes("/archive/related?")) throw new Error("related down");
    return jsonResponse({
      code: 0,
      data: { bvid: "BV1test", aid: 1, title: "Still Works", duration: 60, owner: { name: "U" }, stat: {} },
    });
  });
  const failRes = plain(await failAdapter({ bvid: "BV1test" }));
  assert.equal(failRes.title, "Still Works");
  assert.equal(failRes.related, undefined);
});

test("bilibili/me.js runs in 1 wave and keeps follower/following null when nav/stat fails", async () => {
  const tracker = createWaveTracker(async (url) => {
    if (url.endsWith("/nav")) {
      return jsonResponse({
        code: 0,
        data: { isLogin: true, mid: 42, uname: "tester", level_info: { current_level: 6 }, vipType: 2 },
      });
    }
    if (url.endsWith("/nav/stat")) {
      return jsonResponse({ code: 0, data: { follower: 100, following: 25 } });
    }
    throw new Error("unexpected url: " + url);
  }, 20);

  const adapter = await loadAdapter("bilibili/me.js", tracker.fetchImpl);
  const res = plain(await adapter({}));
  assert.equal(tracker.stats().waves, 1);
  assert.equal(res.mid, 42);
  assert.equal(res.follower, 100);
  assert.equal(res.following, 25);

  const failAdapter = await loadAdapter("bilibili/me.js", async (url) => {
    if (url.endsWith("/nav/stat")) throw new Error("stat down");
    return jsonResponse({ code: 0, data: { isLogin: true, mid: 42, uname: "tester", vipType: 0 } });
  });
  const failRes = plain(await failAdapter({}));
  assert.equal(failRes.mid, 42);
  assert.equal(failRes.follower, null);
  assert.equal(failRes.following, null);
});

test("bilibili/opus.js executes article/view and v2/reply in the same wave (2 waves total)", async () => {
  const tracker = createWaveTracker(async (url) => {
    if (url.includes("/detail?")) {
      return jsonResponse({
        code: 0,
        data: {
          item: {
            id_str: "999",
            type: "DYNAMIC_TYPE_ARTICLE",
            basic: { comment_id_str: "777", comment_type: 12 },
            modules: {
              module_author: { name: "Author", mid: 1, pub_ts: 1700000000 },
              module_dynamic: {
                desc: { text: "Intro" },
                major: { article: { id: 555, title: "Art Title", covers: [] } },
              },
              module_stat: { comment: { count: 1 }, forward: { count: 2 }, like: { count: 3 } },
            },
          },
        },
      });
    }
    if (url.includes("/article/view?")) {
      return jsonResponse({
        code: 0,
        data: { content: "<p>Hello &amp; world</p>", stats: { view: 10, like: 2, favorite: 1, share: 0 } },
      });
    }
    if (url.includes("/v2/reply?")) {
      return jsonResponse({
        code: 0,
        data: { replies: [{ member: { uname: "R1" }, content: { message: "Nice" }, like: 5, ctime: 1700000100 }] },
      });
    }
    throw new Error("unexpected url: " + url);
  }, 20);

  const adapter = await loadAdapter("bilibili/opus.js", tracker.fetchImpl);
  const res = plain(await adapter({ id: "999" }));
  const { waves, waveLog } = tracker.stats();

  assert.equal(waves, 2, `expected 2 waves, got ${waves}: ${JSON.stringify(waveLog)}`);
  assert.equal(waveLog[1].length, 2);
  assert.ok(waveLog[1].some((u) => u.includes("/article/view?")));
  assert.ok(waveLog[1].some((u) => u.includes("/v2/reply?")));
  assert.equal(res.article.content, "Hello & world");
  assert.equal(res.top_replies.length, 1);
});

test("weibo/user.js runs in 1 wave for numeric uid and 2 waves for screen_name", async () => {
  const handler = async (url) => {
    if (url.startsWith("/ajax/profile/info?")) {
      return jsonResponse({
        ok: 1,
        data: { user: { id: 1654184992, screen_name: "Alice", gender: "f", followers_count: 10 } },
      });
    }
    if (url.startsWith("/ajax/profile/detail?uid=1654184992")) {
      return jsonResponse({
        ok: 1,
        data: { birthday: "1995-01-01", ip_location: "Beijing" },
      });
    }
    throw new Error("unexpected url: " + url);
  };

  // Numeric uid: 1 wave
  const uidTracker = createWaveTracker(handler, 20);
  const uidAdapter = await loadAdapter("weibo/user.js", uidTracker.fetchImpl);
  const uidRes = plain(await uidAdapter({ id: "1654184992" }));
  assert.equal(uidTracker.stats().waves, 1);
  assert.equal(uidRes.screen_name, "Alice");
  assert.equal(uidRes.birthday, "1995-01-01");

  // Screen name: 2 sequential waves
  const nameTracker = createWaveTracker(handler, 20);
  const nameAdapter = await loadAdapter("weibo/user.js", nameTracker.fetchImpl);
  const nameRes = plain(await nameAdapter({ id: "Alice" }));
  assert.equal(nameTracker.stats().waves, 2);
  assert.equal(nameRes.id, 1654184992);
  assert.equal(nameRes.ip_location, "Beijing");
});

test("reddit/posts.js respects limit, skips final sleep, and adapts delay from rate-limit headers", async () => {
  const sleepCalls = [];
  const fakeSetTimeout = (fn, ms) => {
    sleepCalls.push(ms);
    fn();
    return 0;
  };

  const makePage = (pageIndex, count, after) => ({
    data: {
      after,
      children: Array.from({ length: count }, (_, i) => ({
        data: {
          name: `t3_${pageIndex}_${i}`,
          title: `Post ${pageIndex}-${i}`,
          subreddit_name_prefixed: "r/test",
          score: 1,
          num_comments: 0,
          created_utc: 1700000000,
          permalink: `/r/test/comments/${pageIndex}_${i}/`,
          selftext: "body",
        },
      })),
    },
  });

  // 1. With limit=25: 1 page fetched, 0 sleeps
  let calls = 0;
  const adapterLimit = await loadAdapter(
    "reddit/posts.js",
    async (url) => {
      calls++;
      assert.match(url, /limit=25/);
      return jsonResponse(makePage(1, 25, "t3_next"), {
        headers: { "x-ratelimit-remaining": "50", "x-ratelimit-reset": "30" },
      });
    },
    { setTimeout: fakeSetTimeout }
  );
  const resLimit = plain(await adapterLimit({ username: "tester", limit: "25" }));
  assert.equal(calls, 1);
  assert.equal(resLimit.total, 25);
  assert.equal(resLimit.posts.length, 25);
  assert.deepEqual(sleepCalls, []);

  // 2. Multi-page with adaptive delays & zero sleep on final page (limit=150)
  sleepCalls.length = 0;
  let pageReq = 0;
  const adapterMulti = await loadAdapter(
    "reddit/posts.js",
    async () => {
      pageReq++;
      if (pageReq === 1) {
        return jsonResponse(makePage(1, 100, "t3_p2"), {
          headers: { "x-ratelimit-remaining": "40", "x-ratelimit-reset": "20" },
        });
      }
      return jsonResponse(makePage(2, 100, "t3_p3"), {
        headers: { "x-ratelimit-remaining": "1", "x-ratelimit-reset": "3" },
      });
    },
    { setTimeout: fakeSetTimeout }
  );
  const resMulti = plain(await adapterMulti({ username: "tester", limit: 150 }));
  assert.equal(pageReq, 2);
  assert.equal(resMulti.total, 150);
  assert.equal(resMulti.posts.length, 150);
  // Only 1 sleep between page 1 and page 2 (100ms because remaining=40 >= 10), zero after page 2
  assert.deepEqual(sleepCalls, [100]);

  // 3. Default 20-page cap without limit: 19 sleeps (zero sleep after page 20), low remaining triggers backoff
  sleepCalls.length = 0;
  let capPage = 0;
  const adapterCap = await loadAdapter(
    "reddit/posts.js",
    async () => {
      capPage++;
      const headers =
        capPage === 1
          ? { "x-ratelimit-remaining": "1", "x-ratelimit-reset": "2" }
          : { "x-ratelimit-remaining": "50", "x-ratelimit-reset": "60" };
      return jsonResponse(makePage(capPage, 2, "t3_more_" + capPage), { headers });
    },
    { setTimeout: fakeSetTimeout }
  );
  const resCap = plain(await adapterCap({ username: "tester" }));
  assert.equal(capPage, 20);
  assert.equal(resCap.total, 40);
  assert.equal(sleepCalls.length, 19);
  assert.equal(sleepCalls[0], 2000);
  assert.equal(sleepCalls[1], 100);
});

test("xiaoyuzhoufm/episode.js runs in 1 wave with tab buildId, falls back when absent, and handles 404 stale vs unchanged buildId", async () => {
  const EPISODE_ID = "69ba2e32f8b8079bfaef73e5";
  const makeEpisodePayload = (title) => ({
    pageProps: {
      episode: {
        title,
        podcast: { title: "Pod", pid: "pid1" },
        playCount: 100,
        commentCount: 5,
        favoriteCount: 10,
        duration: 1800,
        pubDate: "2026-01-01",
        shownotes: "",
      },
    },
  });

  // 1. Happy path: window.__NEXT_DATA__.buildId present -> 1 wave, 1 fetch
  const happyTracker = createWaveTracker(async (url) => {
    assert.ok(url.includes("/_next/data/tab-build-1/episode/" + EPISODE_ID + ".json"));
    return jsonResponse(makeEpisodePayload("Tab Build Episode"));
  }, 20);
  const happyAdapter = await loadAdapter("xiaoyuzhoufm/episode.js", happyTracker.fetchImpl, {
    window: { __NEXT_DATA__: { buildId: "tab-build-1" } },
  });
  const happyRes = plain(await happyAdapter({ eid: EPISODE_ID }));
  assert.equal(happyTracker.stats().waves, 1);
  assert.equal(happyTracker.stats().waveLog[0].length, 1);
  assert.equal(happyRes.title, "Tab Build Episode");
  assert.equal(happyRes.durationMin, 30);

  // 2. Fallback when window.__NEXT_DATA__ is absent -> 2 waves (homepage -> episode)
  const fallbackTracker = createWaveTracker(async (url) => {
    if (url === "https://www.xiaoyuzhoufm.com/") {
      return jsonResponse('<html><script id="__NEXT_DATA__">{"buildId":"home-build-2"}</script></html>');
    }
    if (url.includes("/_next/data/home-build-2/episode/" + EPISODE_ID + ".json")) {
      return jsonResponse(makeEpisodePayload("Fallback Episode"));
    }
    throw new Error("unexpected url: " + url);
  }, 20);
  const fallbackAdapter = await loadAdapter("xiaoyuzhoufm/episode.js", fallbackTracker.fetchImpl, {
    window: {},
  });
  const fallbackRes = plain(await fallbackAdapter({ eid: EPISODE_ID }));
  assert.equal(fallbackTracker.stats().waves, 2);
  assert.equal(fallbackRes.title, "Fallback Episode");

  // 3. Stale tab buildId returns 404 -> fetches homepage once -> retries with fresh buildId -> succeeds
  const staleUrls = [];
  const staleTracker = createWaveTracker(async (url) => {
    staleUrls.push(url);
    if (url.includes("/_next/data/stale-build/episode/")) {
      return jsonResponse({}, { ok: false, status: 404 });
    }
    if (url === "https://www.xiaoyuzhoufm.com/") {
      return jsonResponse('<html>{"buildId":"fresh-build"}</html>');
    }
    if (url.includes("/_next/data/fresh-build/episode/" + EPISODE_ID + ".json")) {
      return jsonResponse(makeEpisodePayload("Recovered Episode"));
    }
    throw new Error("unexpected url: " + url);
  }, 20);
  const staleAdapter = await loadAdapter("xiaoyuzhoufm/episode.js", staleTracker.fetchImpl, {
    window: { __NEXT_DATA__: { buildId: "stale-build" } },
  });
  const staleRes = plain(await staleAdapter({ eid: EPISODE_ID }));
  assert.equal(staleRes.title, "Recovered Episode");
  assert.equal(staleUrls.length, 3);
  assert.equal(staleUrls[1], "https://www.xiaoyuzhoufm.com/");

  // 4. Nonexistent episode ID with unchanged buildId -> fetches homepage once, no duplicate episode retry
  const missingUrls = [];
  const missingTracker = createWaveTracker(async (url) => {
    missingUrls.push(url);
    if (url.includes("/_next/data/current-build/episode/")) {
      return jsonResponse({}, { ok: false, status: 404 });
    }
    if (url === "https://www.xiaoyuzhoufm.com/") {
      return jsonResponse('<html>{"buildId":"current-build"}</html>');
    }
    throw new Error("unexpected url: " + url);
  }, 20);
  const missingAdapter = await loadAdapter("xiaoyuzhoufm/episode.js", missingTracker.fetchImpl, {
    window: { __NEXT_DATA__: { buildId: "current-build" } },
  });
  const missingRes = plain(await missingAdapter({ eid: EPISODE_ID }));
  assert.deepEqual(missingRes, { error: "API HTTP 404" });
  assert.equal(missingUrls.length, 2, "must not retry /_next/data when buildId is unchanged");
});

test("douban/movie-hot.js runs search_subjects and search_tags in 1 wave and isolates search_tags errors", async () => {
  const SUBJECTS = [
    {
      id: "123",
      title: "Test Movie",
      rate: "8.9",
      cover: "https://img.example/1.jpg",
      url: "https://movie.douban.com/subject/123/",
      playable: true,
      is_new: false,
      episodes_info: "",
    },
  ];

  // 1. Happy path: 1 wave, maxInFlight === 2
  const tracker = createWaveTracker(async (url) => {
    if (url.includes("/j/search_subjects?")) {
      return jsonResponse({ subjects: SUBJECTS });
    }
    if (url.includes("/j/search_tags?")) {
      return jsonResponse({ tags: ["热门", "最新", "豆瓣高分"] });
    }
    throw new Error("unexpected url: " + url);
  }, 20);
  const adapter = await loadAdapter("douban/movie-hot.js", tracker.fetchImpl);
  const res = plain(await adapter({ type: "movie", tag: "豆瓣高分", count: "10" }));
  assert.equal(tracker.stats().waves, 1);
  assert.equal(tracker.stats().maxInFlight, 2);
  assert.equal(res.type, "movie");
  assert.equal(res.tag, "豆瓣高分");
  assert.equal(res.count, 1);
  assert.deepEqual(res.available_tags, ["热门", "最新", "豆瓣高分"]);
  assert.equal(res.items[0].rating, 8.9);

  // 2. Network error in /j/search_tags is isolated
  const netErrAdapter = await loadAdapter("douban/movie-hot.js", async (url) => {
    if (url.includes("/j/search_tags?")) throw new Error("tags network down");
    return jsonResponse({ subjects: SUBJECTS });
  });
  const netErrRes = plain(await netErrAdapter({}));
  assert.equal(netErrRes.error, undefined);
  assert.equal(netErrRes.count, 1);
  assert.deepEqual(netErrRes.available_tags, []);

  // 3. Invalid JSON parse error in /j/search_tags is isolated
  const parseErrAdapter = await loadAdapter("douban/movie-hot.js", async (url) => {
    if (url.includes("/j/search_tags?")) {
      return {
        ok: true,
        status: 200,
        json: async () => { throw new SyntaxError("Unexpected token <"); },
      };
    }
    return jsonResponse({ subjects: SUBJECTS });
  });
  const parseErrRes = plain(await parseErrAdapter({}));
  assert.equal(parseErrRes.error, undefined);
  assert.equal(parseErrRes.count, 1);
  assert.deepEqual(parseErrRes.available_tags, []);
});
