import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { stripMeta } from "../scripts/adapter-validation.mjs";
import { runAdapter as runVmAdapter, plain } from "../scripts/vm-test-harness.mjs";

// Mirrors bb-browser/packages/daemon/src/site-adapter.ts:L470-L478:
// `(async function(){${helperScript}\nreturn (${jsBody})(${argsJson});})()`
// Run with: node --test test/xiaohongshu-helper.test.mjs

const ADAPTER_NAMES = ["comments", "feed", "me", "note", "search", "user_posts"];

async function readXhsFile(filename) {
  return await readFile(new URL(`../xiaohongshu/${filename}`, import.meta.url), "utf8");
}

function createMockContext(overrides = {}) {
  class MockXMLHttpRequest {
    open(method, url) {
      this._method = method;
      this._url = url;
    }
    send(body) {
      this._body = body;
    }
  }

  const stores = overrides.stores || new Map();
  const router =
    "router" in overrides
      ? overrides.router
      : {
          currentRoute: { value: { path: "/explore", query: {} } },
          pushed: [],
          push(loc) {
            this.pushed.push(loc);
            this.currentRoute.value = { path: loc.path, query: loc.query || {} };
            return Promise.resolve();
          }
        };

  const pinia =
    "pinia" in overrides
      ? overrides.pinia
      : {
          _s: stores
        };

  const appEl =
    overrides.appEl !== undefined
      ? overrides.appEl
      : {
          __vue_app__: {
            config: {
              globalProperties: {
                $pinia: pinia,
                $router: router
              }
            }
          }
        };

  const anchors = overrides.anchors || [];
  const selectorCalls = [];
  const document = {
    querySelector(selector) {
      if (selector === "#app") return appEl;
      return null;
    },
    querySelectorAll(selector) {
      selectorCalls.push(selector);
      if (selector === "a[href]" || selector.startsWith('a[href*="')) return anchors;
      return [];
    }
  };

  const domParserCalls = [];
  class MockDOMParser {
    parseFromString(html, mimeType) {
      domParserCalls.push({ html, mimeType });
      const scripts = [];
      const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
      let match;
      while ((match = scriptRe.exec(String(html ?? ""))) !== null) {
        scripts.push({ textContent: match[1] });
      }
      return {
        querySelectorAll(selector) {
          if (selector === "script") return scripts;
          return [];
        }
      };
    }
  }

  const fetchImpl =
    overrides.fetch ||
    (async () => ({
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({}),
      clone() {
        return this;
      }
    }));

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
    // Fast timer so waitFor / sleep calls do not stall unit tests.
    setTimeout: (fn) => {
      queueMicrotask(fn);
      return 0;
    },
    clearTimeout: () => {},
    location: { origin: "https://www.xiaohongshu.com", href: "https://www.xiaohongshu.com/explore" },
    document,
    DOMParser: overrides.DOMParser || MockDOMParser,
    XMLHttpRequest: overrides.XMLHttpRequest || MockXMLHttpRequest,
    fetch: fetchImpl
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  const context = vm.createContext(sandbox);
  return { context, sandbox, stores, router, selectorCalls, domParserCalls };
}

async function runAdapter(adapterName, args, context) {
  return runVmAdapter(`xiaohongshu/${adapterName}.js`, args, { context });
}

test("xiaohongshu/_helper.js has no @meta and adapters have valid @meta with zero inline helper duplication", async () => {
  const helperSrc = await readXhsFile("_helper.js");
  assert.equal(/\/\*\s*@meta/.test(helperSrc), false, "_helper.js must not have a @meta block");
  assert.equal(helperSrc.includes("__bbBrowserXhsHelper"), false, "_helper.js must not reuse globalThis.__bbBrowserXhsHelper");
  assert.equal(helperSrc.includes("__bbBrowserXhsTokenCache"), true, "_helper.js must preserve __bbBrowserXhsTokenCache");

  for (const name of ADAPTER_NAMES) {
    const src = await readXhsFile(`${name}.js`);
    const metaMatch = src.match(/\/\*\s*@meta([\s\S]*?)\*\//);
    assert.ok(metaMatch, `${name}.js must have a @meta block`);
    const meta = JSON.parse(metaMatch[1]);
    assert.equal(meta.name, `xiaohongshu/${name}`);
    assert.equal(meta.readOnly, true);

    const body = stripMeta(src);
    // Verify standalone adapter body parses cleanly as an async function expression
    new Function("return (" + body + ")");

    assert.equal(src.includes("__bbBrowserXhsHelper"), false, `${name}.js must not inline __bbBrowserXhsHelper`);
    assert.equal(src.includes("function mapNoteCardItem"), false, `${name}.js must not define mapNoteCardItem`);
    assert.equal(src.includes("function resolveNoteToken"), false, `${name}.js must not define resolveNoteToken`);
    assert.equal(src.includes("function openNoteAndWait"), false, `${name}.js must not define openNoteAndWait`);
  }
});

test("feed.js returns exact 11-field note shape and expected error shapes", async () => {
  const rawFeedItem = {
    id: "69aa7160000000001b01634d",
    xsecToken: "tok_feed_1",
    noteCard: {
      displayTitle: "Feed Note",
      type: "normal",
      user: { nickname: "Alice", userId: "u123" },
      interactInfo: { likedCount: "42" },
      cover: { urlDefault: "https://img.example/cover.jpg" },
      lastUpdateTime: 1700000000
    }
  };

  const stores = new Map([
    ["user", { loggedIn: true }],
    ["feed", { feeds: [rawFeedItem], query: { cursorScore: "cursor_1" } }]
  ]);
  const { context, sandbox } = createMockContext({ stores });
  const result = plain(await runAdapter("feed", {}, context));

  assert.equal(result.count, 1);
  assert.equal(result.has_more, true);
  assert.equal(result.notes.length, 1);
  assert.deepEqual(Object.keys(result.notes[0]), [
    "id",
    "note_id",
    "xsec_token",
    "title",
    "type",
    "url",
    "author",
    "author_id",
    "likes",
    "cover",
    "time"
  ]);
  assert.equal(result.notes[0].id, "69aa7160000000001b01634d");
  assert.equal(result.notes[0].cover, "https://img.example/cover.jpg");
  assert.equal(sandbox.__bbBrowserXhsTokenCache["69aa7160000000001b01634d"], "tok_feed_1");

  // Not logged in error
  const notLoggedIn = createMockContext({ stores: new Map([["user", { loggedIn: false }]]) });
  const err1 = plain(await runAdapter("feed", {}, notLoggedIn.context));
  assert.equal(err1.error, "Not logged in");

  // Empty feed error
  const emptyFeed = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["feed", { feeds: [], fetchFeeds: async () => {} }]
    ])
  });
  const err2 = plain(await runAdapter("feed", {}, emptyFeed.context));
  assert.equal(err2.error, "Feed data unavailable");
});

test("search.js returns exact 9-field note shape (no id or cover) and populates token cache", async () => {
  const rawSearchItem = {
    id: "69aa7160000000001b01634e",
    xsecToken: "tok_search_1",
    noteCard: {
      displayTitle: "Search Result Note",
      type: "video",
      user: { nickname: "Bob", userId: "u456" },
      interactInfo: { likedCount: "99" },
      cover: { urlDefault: "https://img.example/search-cover.jpg" },
      lastUpdateTime: 1700000123
    }
  };

  let searchStore;
  const { context, sandbox } = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      [
        "search",
        (searchStore = {
          filters: [
            {
              id: "sort_type",
              filterTags: [
                { id: "general", name: "综合" },
                { id: "popularity_descending", name: "最多点赞" }
              ]
            }
          ],
          searchContext: {},
          feeds: [],
          hasMore: true,
          mutateSearchValue() {},
          resetSearchNoteStore() {},
          searchNotes() {
            // Simulate XHR search/notes response captured by search.js
            const xhr = new sandbox.XMLHttpRequest();
            xhr.open("POST", "https://edith.xiaohongshu.com/api/sns/web/v1/search/notes");
            xhr.onreadystatechange = null;
            xhr.send("{}");
            xhr.readyState = 4;
            xhr.responseText = JSON.stringify({
              success: true,
              data: { items: [rawSearchItem], has_more: true }
            });
            if (xhr.onreadystatechange) xhr.onreadystatechange();
          }
        })
      ]
    ])
  });

  const result = plain(await runAdapter("search", { keyword: "fashion", sort: "likes" }, context));
  assert.equal(result.keyword, "fashion");
  assert.equal(result.sort, "popularity_descending");
  assert.equal(result.sort_label, "最多点赞");
  assert.equal(result.count, 1);
  assert.equal(result.has_more, true);
  assert.equal(result.notes.length, 1);

  assert.deepEqual(Object.keys(result.notes[0]), [
    "note_id",
    "xsec_token",
    "title",
    "type",
    "url",
    "author",
    "author_id",
    "likes",
    "time"
  ]);
  assert.equal("id" in result.notes[0], false, "search.js must not include id in output");
  assert.equal("cover" in result.notes[0], false, "search.js must not include cover in output");
  assert.equal(result.notes[0].note_id, "69aa7160000000001b01634e");
  assert.equal(sandbox.__bbBrowserXhsTokenCache["69aa7160000000001b01634e"], "tok_search_1");

  // Error shapes
  const missingKw = plain(await runAdapter("search", {}, context));
  assert.equal(missingKw.error, "Missing argument: query");

  const badSort = plain(await runAdapter("search", { keyword: "fashion", sort: "invalid" }, context));
  assert.equal(badSort.error, "Invalid sort: invalid");
});

test("user_posts.js returns exact 10-field note shape and handles empty/error paths", async () => {
  const ssrState = {
    user: {
      activeTab: { index: 0 },
      noteQueries: [{ hasMore: true }],
      notes: [
        [
          {
            id: "69aa7160000000001b01634f",
            xsecToken: "tok_user_1",
            noteCard: {
              displayTitle: "User Post",
              type: "normal",
              user: { nickname: "Carol", userId: "u789" },
              interactInfo: { likedCount: "7" },
              cover: { urlDefault: "https://img.example/user-cover.jpg" },
              time: 1700000999
            }
          }
        ]
      ]
    }
  };
  const html = `<script>window.__INITIAL_STATE__=${JSON.stringify(ssrState)}</script>`;

  const { context, sandbox } = createMockContext({
    stores: new Map([["user", { loggedIn: true }]]),
    fetch: async () => ({ ok: true, status: 200, text: async () => html })
  });

  const result = plain(await runAdapter("user_posts", { user_id: "u789" }, context));
  assert.equal(result.user_id, "u789");
  assert.equal(result.count, 1);
  assert.equal(result.has_more, true);
  assert.equal(result.hint, null);
  assert.deepEqual(Object.keys(result.notes[0]), [
    "note_id",
    "xsec_token",
    "title",
    "type",
    "url",
    "author",
    "author_id",
    "likes",
    "time",
    "cover"
  ]);
  assert.equal("id" in result.notes[0], false, "user_posts.js must not include id in output");
  assert.equal(result.notes[0].cover, "https://img.example/user-cover.jpg");
  assert.equal(sandbox.__bbBrowserXhsTokenCache["69aa7160000000001b01634f"], "tok_user_1");

  // Missing arg
  const errMissing = plain(await runAdapter("user_posts", {}, context));
  assert.equal(errMissing.error, "Missing argument: user_id");

  // Fetch failure
  const failCtx = createMockContext({
    stores: new Map([["user", { loggedIn: true }]]),
    fetch: async () => ({ ok: false, status: 500, text: async () => "" })
  });
  const errFetch = plain(await runAdapter("user_posts", { user_id: "u789" }, failCtx.context));
  assert.equal(errFetch.error, "Request failed: 500");
});

test("note.js and comments.js resolve token cached by search.js across invocations in one tab", async () => {
  const noteId = "69aa7160000000001b016350";
  const token = "tok_cached_from_search";

  const noteStore = {
    noteDetailMap: {},
    setCurrentNoteId() {},
    async getNoteDetailByNoteId(id) {
      this.noteDetailMap[id] = {
        note: {
          noteId: id,
          xsecToken: token,
          title: "Cached Note Title",
          desc: "Body text",
          type: "normal",
          user: { nickname: "Dave", userId: "u999" },
          interactInfo: {
            likedCount: "10",
            commentCount: "2",
            collectedCount: "3",
            shareCount: "1"
          },
          tagList: [{ name: "tag1" }],
          imageList: [{ urlDefault: "https://img.example/1.jpg" }],
          time: 1700001000,
          lastUpdateTime: 1700002000,
          ipLocation: "Shanghai"
        },
        comments: {
          firstRequestFinish: true,
          hasMore: false,
          cursor: "c1",
          list: [
            {
              id: "cm1",
              userInfo: { nickname: "Eve", userId: "u111" },
              content: "Nice post!",
              likeCount: "5",
              subCommentCount: 1,
              createTime: 1700003000
            }
          ]
        }
      };
    }
  };

  let sandboxRef;
  const searchStore = {
    filters: [{ id: "sort_type", filterTags: [{ id: "general", name: "综合" }] }],
    searchContext: {},
    feeds: [],
    hasMore: false,
    searchNotes() {
      const xhr = new sandboxRef.XMLHttpRequest();
      xhr.open("POST", "https://edith.xiaohongshu.com/api/sns/web/v1/search/notes");
      xhr.send("{}");
      xhr.readyState = 4;
      xhr.responseText = JSON.stringify({
        success: true,
        data: {
          items: [
            {
              id: noteId,
              xsecToken: token,
              noteCard: { displayTitle: "Cached Note Title", user: { nickname: "Dave", userId: "u999" } }
            }
          ],
          has_more: false
        }
      });
      if (xhr.onreadystatechange) xhr.onreadystatechange();
    }
  };

  const { context, sandbox } = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["search", searchStore],
      ["note", noteStore]
    ])
  });
  sandboxRef = sandbox;

  // 1. Run search.js first -> populates globalThis.__bbBrowserXhsTokenCache
  const searchRes = plain(await runAdapter("search", { keyword: "cached" }, context));
  assert.equal(searchRes.count, 1);
  assert.equal(sandbox.__bbBrowserXhsTokenCache[noteId], token);

  // Clear searchStore.feeds so note.js / comments.js must rely on __bbBrowserXhsTokenCache
  searchStore.feeds = [];

  // 2. Run note.js with bare note_id
  const noteRes = plain(await runAdapter("note", { note_id: noteId }, context));
  assert.deepEqual(Object.keys(noteRes), [
    "note_id",
    "xsec_token",
    "title",
    "desc",
    "type",
    "url",
    "author",
    "author_id",
    "likes",
    "comments",
    "collects",
    "shares",
    "tags",
    "images",
    "created_time",
    "last_update_time",
    "ip_location"
  ]);
  assert.equal(noteRes.note_id, noteId);
  assert.equal(noteRes.xsec_token, token);
  assert.equal(noteRes.title, "Cached Note Title");

  // Clear noteDetailMap before comments.js to ensure token cache resolves again
  noteStore.noteDetailMap = {};

  // 3. Run comments.js with bare note_id
  const commentsRes = plain(await runAdapter("comments", { note_id: noteId }, context));
  assert.deepEqual(Object.keys(commentsRes), ["note_id", "count", "has_more", "cursor", "comments"]);
  assert.equal(commentsRes.note_id, noteId);
  assert.equal(commentsRes.count, 1);
  assert.equal(commentsRes.has_more, false);
  assert.equal(commentsRes.cursor, "c1");
  assert.deepEqual(Object.keys(commentsRes.comments[0]), [
    "id",
    "author",
    "author_id",
    "content",
    "likes",
    "sub_comment_count",
    "created_time"
  ]);
  assert.equal(commentsRes.comments[0].content, "Nice post!");
});

test("running comments.js before feed.js (even with stale globalThis.__bbBrowserXhsHelper) leaves navigate available to feed.js", async () => {
  const noteId = "69aa7160000000001b016351";
  const noteStore = {
    noteDetailMap: {
      [noteId]: {
        note: { noteId, xsecToken: "tok_c" },
        comments: { firstRequestFinish: true, hasMore: false, cursor: null, list: [] }
      }
    }
  };
  const feedStore = {
    feeds: [],
    query: {},
    async fetchFeeds() {
      this.feeds = [
        {
          id: "69aa7160000000001b016352",
          xsecToken: "tok_f",
          noteCard: { displayTitle: "After Nav", user: { nickname: "Frank", userId: "u222" } }
        }
      ];
    }
  };

  const { context, sandbox, router } = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["note", noteStore],
      ["feed", feedStore]
    ])
  });

  // Simulate a stale function table left on globalThis from an older version
  sandbox.__bbBrowserXhsHelper = { rememberNoteTokens: () => ({}) };

  // Run comments.js first
  const commentsRes = plain(
    await runAdapter("comments", { note_id: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=tok_c` }, context)
  );
  assert.equal(commentsRes.note_id, noteId);
  assert.equal(commentsRes.count, 0);

  // Now run feed.js when feeds is initially empty -> must call helper.navigate("/explore", ...)
  const feedRes = plain(await runAdapter("feed", {}, context));
  assert.equal(feedRes.count, 1);
  assert.equal(feedRes.notes[0].title, "After Nav");
  assert.ok(
    router.pushed.some((loc) => loc.path === "/explore"),
    "feed.js must have called helper.navigate('/explore')"
  );
});

test("me.js uses canonical helper and preserves user output and error shapes", async () => {
  const { context } = createMockContext({
    stores: new Map([
      [
        "user",
        {
          loggedIn: true,
          userInfo: {
            nickname: "Grace",
            redId: "red_grace",
            desc: "Bio",
            gender: 1,
            userId: "u_grace"
          }
        }
      ]
    ])
  });

  const user = plain(await runAdapter("me", {}, context));
  assert.deepEqual(user, {
    nickname: "Grace",
    red_id: "red_grace",
    desc: "Bio",
    gender: 1,
    userid: "u_grace",
    url: "https://www.xiaohongshu.com/user/profile/u_grace"
  });

  // Error when page not ready
  const notReady = createMockContext({ pinia: null });
  const errNotReady = plain(await runAdapter("me", {}, notReady.context));
  assert.equal(errNotReady.error, "Page not ready");

  // Error when not logged in
  const loggedOut = createMockContext({ stores: new Map([["user", { loggedIn: false }]]) });
  const errLoggedOut = plain(await runAdapter("me", {}, loggedOut.context));
  assert.equal(errLoggedOut.error, "Not logged in");
});

test("xiaohongshu/_helper.js navigate settles without fixed waitMs sleep and openNoteAndWait polls at 50ms", async () => {
  const helperSrc = await readXhsFile("_helper.js");
  assert.doesNotMatch(helperSrc, /await\s+sleep\(waitMs\)/, "navigate must not unconditionally sleep(waitMs)");
  assert.match(helperSrc, /requireComments\s*\?\s*12000\s*:\s*8000\s*,\s*50\)/, "openNoteAndWait must poll at 50ms");

  // 1. Fast path with real timers: router.push settles immediately -> completes far below 1800ms
  const realTimerCtx = createMockContext({});
  realTimerCtx.sandbox.setTimeout = setTimeout;
  realTimerCtx.sandbox.clearTimeout = clearTimeout;
  vm.runInContext(helperSrc, realTimerCtx.context, { filename: "xiaohongshu/_helper.js" });

  const t0 = Date.now();
  const route = plain(await realTimerCtx.context.navigate("/explore/note123", { xsec_token: "tok" }, 1800));
  const elapsed = Date.now() - t0;
  assert.equal(route.path, "/explore/note123");
  assert.ok(elapsed < 300, `Expected fast-path navigate < 300ms, got ${elapsed}ms`);

  // 2. Async route settlement: router.push resolves before currentRoute updates -> 50ms poll catches update quickly
  const delayedRouter = {
    currentRoute: { value: { path: "/explore", query: {} } },
    push(loc) {
      setTimeout(() => {
        this.currentRoute.value = { path: loc.path, query: loc.query || {} };
      }, 40);
      return Promise.resolve();
    }
  };
  const delayedCtx = createMockContext({ router: delayedRouter });
  delayedCtx.sandbox.setTimeout = setTimeout;
  delayedCtx.sandbox.clearTimeout = clearTimeout;
  vm.runInContext(helperSrc, delayedCtx.context, { filename: "xiaohongshu/_helper.js" });

  const t1 = Date.now();
  const delayedRoute = plain(await delayedCtx.context.navigate("/explore/note456", {}, 1500));
  const elapsedDelayed = Date.now() - t1;
  assert.equal(delayedRoute.path, "/explore/note456");
  assert.ok(elapsedDelayed < 500, `Expected async-route navigate < 500ms, got ${elapsedDelayed}ms`);
});

test("parseInitialState avoids eval, ignores <meta> traps, and parses undefined tokens safely", async () => {
  const helperSrc = await readXhsFile("_helper.js");
  assert.doesNotMatch(helperSrc, /\beval\s*\(/, "_helper.js must not call eval");

  // 1. Canary in <meta> tag must never execute, while subsequent valid <script> parses cleanly
  const canaryHtml =
    '<!doctype html><html><head>' +
    '<meta name="description" content="__INITIAL_STATE__={canary:(globalThis.__eval_canary=\'executed\',1)}</script>">' +
    "</head><body>" +
    '<script>window.__OTHER__={"ignore":true};</script>' +
    '<script>window.__INITIAL_STATE__={"user":{"activeTab":{"index":0},"noteQueries":[{"hasMore":false}],"notes":[[{"id":"69aa7160000000001b01634a","xsecToken":"tok_safe","noteCard":{"displayTitle":"contains undefined and } and \\"quotes\\"","type":"normal","user":{"nickname":"Tester","userId":"u1"},"interactInfo":{"likedCount":"1"},"cover":{"urlDefault":"https://img.example/c.jpg"},"time":undefined,"extra":[undefined,"undefined"]}}]]}};</script>' +
    "</body></html>";

  const { context, sandbox, domParserCalls } = createMockContext({
    stores: new Map([["user", { loggedIn: true }]]),
    fetch: async () => ({ ok: true, status: 200, text: async () => canaryHtml })
  });

  const result = plain(await runAdapter("user_posts", { user_id: "u1" }, context));
  assert.notEqual(sandbox.__eval_canary, "executed", "canary expression in <meta> must never execute");
  assert.equal(domParserCalls.length, 1);
  assert.equal(domParserCalls[0].mimeType, "text/html");
  assert.equal(result.count, 1);
  assert.equal(result.has_more, false);
  assert.equal(result.notes[0].note_id, "69aa7160000000001b01634a");
  assert.equal(result.notes[0].title, 'contains undefined and } and "quotes"');
  assert.equal(result.notes[0].time, null);

  // 2. Malicious JS expression inside <script> must fail JSON.parse without executing code
  const maliciousScriptHtml =
    '<html><body><script>window.__INITIAL_STATE__={canary:(globalThis.__eval_canary="executed",1)}</script></body></html>';
  const malCtx = createMockContext({
    stores: new Map([["user", { loggedIn: true }]]),
    fetch: async () => ({ ok: true, status: 200, text: async () => maliciousScriptHtml })
  });
  const malResult = plain(await runAdapter("user_posts", { user_id: "u1" }, malCtx.context));
  assert.notEqual(malCtx.sandbox.__eval_canary, "executed", "malicious script expression must never execute");
  assert.equal(typeof malResult.error, "string");
  assert.equal(malResult.hint, "Profile page could not be loaded with the current login state");
});

test("note.js and comments.js reject traversal/injection note_id and resolve DOM tokens without selector interpolation", async () => {
  const detailCalls = [];
  const noteStore = {
    noteDetailMap: {},
    setCurrentNoteId() {},
    async getNoteDetailByNoteId(id) {
      detailCalls.push(id);
    }
  };

  const badPayloads = [
    "../../canary?xsec_token=test#",
    '"], a[href*="',
    "https://evil.example/explore/69aa7160000000001b01634d?xsec_token=tok",
    "//www.xiaohongshu.com/explore/69aa7160000000001b01634d?xsec_token=tok",
    "https://www.xiaohongshu.com/explore/69aa7160000000001b01634d/../../canary?xsec_token=tok",
    "http://www.xiaohongshu.com/explore/69aa7160000000001b01634d?xsec_token=tok"
  ];

  for (const adapterName of ["note", "comments"]) {
    for (const payload of badPayloads) {
      detailCalls.length = 0;
      const { context, router, selectorCalls } = createMockContext({
        stores: new Map([
          ["user", { loggedIn: true }],
          ["note", noteStore]
        ])
      });
      const res = plain(await runAdapter(adapterName, { note_id: payload }, context));
      assert.equal(res.error, "Invalid note_id", `${adapterName}.js must reject ${payload}`);
      assert.equal(router.pushed.length, 0, `${adapterName}.js must not navigate for ${payload}`);
      assert.equal(detailCalls.length, 0, `${adapterName}.js must not fetch detail for ${payload}`);
      assert.equal(
        selectorCalls.some((s) => s.includes(payload)),
        false,
        `${adapterName}.js must not interpolate ${payload} into querySelectorAll`
      );
    }
  }

  // Valid bare note_id resolves xsec_token from DOM anchor via safe "a[href]" query
  const validId = "69aa7160000000001b016355";
  const validStore = {
    noteDetailMap: {},
    setCurrentNoteId() {},
    async getNoteDetailByNoteId(id) {
      this.noteDetailMap[id] = {
        note: { noteId: id, xsecToken: "tok_dom_1", title: "From DOM" },
        comments: { firstRequestFinish: true, hasMore: false, cursor: null, list: [] }
      };
    }
  };
  const domCtx = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["note", validStore]
    ]),
    anchors: [
      { href: `https://www.xiaohongshu.com/explore/${validId}?xsec_token=tok_dom_1` }
    ]
  });
  const okRes = plain(await runAdapter("note", { note_id: validId }, domCtx.context));
  assert.equal(okRes.note_id, validId);
  assert.equal(okRes.xsec_token, "tok_dom_1");
  assert.deepEqual(domCtx.selectorCalls, ["a[href]"]);
});

test("xiaohongshu/_helper.js defaults waitFor intervalMs to 50ms and adapters remove blind sleeps", async () => {
  const helperSrc = await readXhsFile("_helper.js");
  const searchSrc = await readXhsFile("search.js");
  const feedSrc = await readXhsFile("feed.js");
  const meSrc = await readXhsFile("me.js");

  assert.match(helperSrc, /async function waitFor\(predicate,\s*timeoutMs = 8000,\s*intervalMs = 50\)/);
  assert.match(helperSrc, /async function waitForStoreReady\(/);
  assert.match(helperSrc, /function createResponseCapture\(/);

  assert.doesNotMatch(searchSrc, /helper\.sleep\s*\(/, "search.js must contain zero helper.sleep calls");
  assert.match(searchSrc, /helper\.navigate\s*\(/, "search.js must use helper.navigate");
  assert.doesNotMatch(feedSrc, /helper\.sleep\s*\(\s*500\s*\)/, "feed.js must not unconditionally sleep 500ms");
  assert.doesNotMatch(meSrc, /helper\.sleep\s*\(\s*500\s*\)/, "me.js must not unconditionally sleep 500ms");
});

test("warm xiaohongshu search, feed, and me runs complete in under 50ms without blind sleeps and restore interceptors", async () => {
  // 1. Warm search.js with real timers and async XHR response after 10ms
  const rawItem = {
    id: "69aa7160000000001b016399",
    xsecToken: "tok_fast_1",
    noteCard: {
      displayTitle: "Fast Search Note",
      type: "normal",
      user: { nickname: "FastUser", userId: "u_fast" },
      interactInfo: { likedCount: "12" },
      lastUpdateTime: 1700000001
    }
  };

  let searchSandbox;
  const searchStore = {
    filters: [{ id: "sort_type", filterTags: [{ id: "general", name: "综合" }] }],
    searchContext: { pageSize: 20 },
    feeds: [],
    hasMore: false,
    mutateSearchValue() {},
    resetSearchNoteStore() {},
    searchNotes() {
      const xhr = new searchSandbox.XMLHttpRequest();
      xhr.open("POST", "https://edith.xiaohongshu.com/api/sns/web/v1/search/notes");
      xhr.send("{}");
      setTimeout(() => {
        xhr.readyState = 4;
        xhr.responseText = JSON.stringify({ success: true, data: { items: [rawItem], has_more: false } });
        if (xhr.onreadystatechange) xhr.onreadystatechange();
      }, 10);
    }
  };
  const searchCtx = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["search", searchStore]
    ])
  });
  searchSandbox = searchCtx.sandbox;
  searchSandbox.setTimeout = setTimeout;
  searchSandbox.clearTimeout = clearTimeout;
  const origXhrOpen = searchSandbox.XMLHttpRequest.prototype.open;
  const origXhrSend = searchSandbox.XMLHttpRequest.prototype.send;
  const origFetch = searchSandbox.fetch;

  const tSearch = Date.now();
  const searchRes = plain(await runAdapter("search", { query: "fast" }, searchCtx.context));
  const searchElapsed = Date.now() - tSearch;
  assert.equal(searchRes.count, 1);
  assert.ok(searchElapsed < 50, `Expected warm search < 50ms, got ${searchElapsed}ms`);
  assert.equal(searchSandbox.XMLHttpRequest.prototype.open, origXhrOpen, "XHR.open must be restored");
  assert.equal(searchSandbox.XMLHttpRequest.prototype.send, origXhrSend, "XHR.send must be restored");
  assert.equal(searchSandbox.fetch, origFetch, "fetch must be restored");

  // 2. Warm feed.js with real timers: fetchFeeds populates store synchronously before resolving -> 0 sleeps
  const feedStore = {
    feeds: [],
    query: { cursorScore: "c1" },
    async fetchFeeds() {
      this.feeds = [rawItem];
    }
  };
  const feedCtx = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["feed", feedStore]
    ])
  });
  feedCtx.sandbox.setTimeout = setTimeout;
  feedCtx.sandbox.clearTimeout = clearTimeout;

  const tFeed = Date.now();
  const feedRes = plain(await runAdapter("feed", {}, feedCtx.context));
  const feedElapsed = Date.now() - tFeed;
  assert.equal(feedRes.count, 1);
  assert.ok(feedElapsed < 50, `Expected warm feed < 50ms, got ${feedElapsed}ms`);

  // 3. Warm me.js with real timers: getUserInfo populates userInfo -> 0 sleeps
  const userStore = {
    loggedIn: true,
    userInfo: null,
    async getUserInfo() {
      this.userInfo = { nickname: "FastMe", redId: "red_fast", userId: "u_me" };
    }
  };
  const meCtx = createMockContext({
    stores: new Map([["user", userStore]])
  });
  meCtx.sandbox.setTimeout = setTimeout;
  meCtx.sandbox.clearTimeout = clearTimeout;

  const tMe = Date.now();
  const meRes = plain(await runAdapter("me", {}, meCtx.context));
  const meElapsed = Date.now() - tMe;
  assert.equal(meRes.nickname, "FastMe");
  assert.ok(meElapsed < 50, `Expected warm me < 50ms, got ${meElapsed}ms`);

  // 4. me.js fallback network capture via fetch resolves immediately on /user/me response
  let meFetchSandbox;
  const meFetchStore = {
    loggedIn: true,
    userInfo: null,
    async getUserInfo() {
      setTimeout(() => {
        meFetchSandbox.fetch("https://edith.xiaohongshu.com/api/sns/web/v2/user/me");
      }, 10);
    }
  };
  const meFetchCtx = createMockContext({
    stores: new Map([["user", meFetchStore]]),
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { nickname: "NetMe", red_id: "red_net", user_id: "u_net" } }),
      clone() { return this; }
    })
  });
  meFetchSandbox = meFetchCtx.sandbox;
  meFetchSandbox.setTimeout = setTimeout;
  meFetchSandbox.clearTimeout = clearTimeout;
  const origMeFetch = meFetchSandbox.fetch;

  const tMeNet = Date.now();
  const meNetRes = plain(await runAdapter("me", {}, meFetchCtx.context));
  const meNetElapsed = Date.now() - tMeNet;
  assert.equal(meNetRes.nickname, "NetMe");
  assert.ok(meNetElapsed < 50, `Expected me network capture < 50ms, got ${meNetElapsed}ms`);
  assert.equal(meFetchSandbox.fetch, origMeFetch, "me.js must restore fetch in finally");
});

test("xiaohongshu adapters contain zero inline XHR/fetch monkey-patching and restore globals on thrown errors", async () => {
  for (const name of ADAPTER_NAMES) {
    const src = await readXhsFile(`${name}.js`);
    assert.doesNotMatch(src, /XMLHttpRequest\.prototype\.(open|send)\s*=/, `${name}.js must not monkey-patch XMLHttpRequest.prototype`);
    assert.doesNotMatch(src, /globalThis\.fetch\s*=/, `${name}.js must not monkey-patch globalThis.fetch`);
  }

  // Simulate an unexpected error thrown inside searchStore.mutateSearchValue to confirm finally restores XHR & fetch
  const searchStore = {
    filters: [{ id: "sort_type", filterTags: [{ id: "general", name: "综合" }] }],
    searchContext: { pageSize: 20 },
    mutateSearchValue() {
      throw new Error("boom in mutateSearchValue");
    }
  };
  const { context, sandbox } = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["search", searchStore]
    ])
  });
  const origOpen = sandbox.XMLHttpRequest.prototype.open;
  const origSend = sandbox.XMLHttpRequest.prototype.send;
  const origFetch = sandbox.fetch;

  const res = plain(await runAdapter("search", { query: "test", count: "5" }, context));
  assert.match(res.error, /boom in mutateSearchValue/);
  assert.equal(sandbox.XMLHttpRequest.prototype.open, origOpen, "XHR.prototype.open must be restored after throw");
  assert.equal(sandbox.XMLHttpRequest.prototype.send, origSend, "XHR.prototype.send must be restored after throw");
  assert.equal(sandbox.fetch, origFetch, "globalThis.fetch must be restored after throw");
  assert.equal(searchStore.searchContext.pageSize, 20, "searchContext.pageSize must be restored after throw");
});

test("xiaohongshu loadNoteDetail maps missing/invalid/open errors and projectNoteCards preserves exact keys and limit", async () => {
  const { context } = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }],
      ["note", { noteDetailMap: {} }]
    ])
  });

  // Missing note_id
  const missingNote = plain(await runAdapter("note", {}, context));
  assert.deepEqual(missingNote, { error: "Missing argument: note_id" });

  // Missing xsec token
  const missingToken = plain(await runAdapter("comments", { note_id: "69aa7160000000001b01634d" }, context));
  assert.equal(missingToken.error, "Missing xsec token for note");

  // openNoteAndWait failure mapped to caller fallback / error message
  const failingStoreCtx = createMockContext({
    stores: new Map([
      ["user", { loggedIn: true }]
    ])
  });
  const openFailNote = plain(await runAdapter("note", {
    note_id: "https://www.xiaohongshu.com/explore/69aa7160000000001b01634d?xsec_token=tok1"
  }, failingStoreCtx.context));
  assert.equal(openFailNote.error, "Note store not found");
  assert.equal(openFailNote.hint, "The note may be unavailable, deleted, or restricted");

  const openFailComments = plain(await runAdapter("comments", {
    note_id: "https://www.xiaohongshu.com/explore/69aa7160000000001b01634d?xsec_token=tok1"
  }, failingStoreCtx.context));
  assert.equal(openFailComments.error, "Note store not found");
  assert.equal(openFailComments.hint, "The note may be unavailable, deleted, or restricted");

  // Verify projectNoteCards directly for 9-field vs 10-field key order and limit capping
  const helperSrc = await readXhsFile("_helper.js");
  const projCtx = vm.createContext({ encodeURIComponent, console });
  vm.runInContext(helperSrc, projCtx, { filename: "xiaohongshu/_helper.js" });
  const raw = [
    { id: "69aa7160000000001b01634d", xsecToken: "t1", noteCard: { displayTitle: "A", cover: { urlDefault: "https://img/1.jpg" } } },
    { id: "not-hex!", xsecToken: "t2", noteCard: { displayTitle: "Skip" } },
    { id: "69aa7160000000001b01634e", xsecToken: "t3", noteCard: { displayTitle: "B", cover: { urlDefault: "https://img/2.jpg" } } }
  ];
  const nine = plain(vm.runInContext("helper.projectNoteCards", projCtx)(raw, { includeCover: false, limit: 1 }));
  assert.equal(nine.length, 1);
  assert.deepEqual(Object.keys(nine[0]), ["note_id", "xsec_token", "title", "type", "url", "author", "author_id", "likes", "time"]);

  const ten = plain(vm.runInContext("helper.projectNoteCards", projCtx)(raw, { includeCover: true }));
  assert.equal(ten.length, 2);
  assert.deepEqual(Object.keys(ten[0]), ["note_id", "xsec_token", "title", "type", "url", "author", "author_id", "likes", "time", "cover"]);
  assert.equal(ten[0].cover, "https://img/1.jpg");
});

