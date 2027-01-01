import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { loadAdapter, plain, jsonResponse } from "../scripts/vm-test-harness.mjs";

// VM mock tests for instagram/_helper.js and all 15 instagram/*.js adapters.
// Run: node --test test/instagram-adapters.test.mjs

const ADAPTER_NAMES = [
  "comment",
  "comments",
  "follow",
  "followers",
  "following",
  "like",
  "messages",
  "notifications",
  "post",
  "profile",
  "search",
  "send-message",
  "thread",
  "unfollow",
  "user-posts"
];

const DEFAULT_APP_ID = "936619743392459";
const SEND_MSG_APP_ID = "1217981644879628";

async function readInstagramFile(filename) {
  return readFile(new URL("../instagram/" + filename, import.meta.url), "utf8");
}

function parseMetaAndBody(source, filename) {
  const match = source.match(/^\/\*\s*@meta\s*\n([\s\S]*?)\n\*\/\s*\n([\s\S]*)$/);
  assert.ok(match, `${filename} must start with /* @meta ... */`);
  const meta = JSON.parse(match[1]);
  const body = match[2].trim();
  return { meta, body };
}

function expectedHeaders(csrf, extra = {}) {
  const headers = {};
  if (extra["Content-Type"]) {
    headers["Content-Type"] = extra["Content-Type"];
  }
  headers["X-CSRFToken"] = csrf;
  headers["X-IG-App-ID"] = extra["X-IG-App-ID"] || DEFAULT_APP_ID;
  headers["X-Requested-With"] = "XMLHttpRequest";
  if (extra["X-FB-Friendly-Name"]) {
    headers["X-FB-Friendly-Name"] = extra["X-FB-Friendly-Name"];
  }
  if (extra["X-FB-LSD"]) {
    headers["X-FB-LSD"] = extra["X-FB-LSD"];
  }
  return headers;
}

async function loadInstagramAdapter(name, options = {}) {
  const cookie = options.cookie !== undefined ? options.cookie : "sessionid=abc; csrftoken=csrf_tok_123";
  const modules = options.modules || {};
  const storage = options.localStorage || {};

  return loadAdapter(`instagram/${name}.js`, {
    fetch: options.fetch || (async () => { throw new Error("unexpected fetch"); }),
    globals: {
      document: { cookie },
      require: (modName) => {
        if (Object.prototype.hasOwnProperty.call(modules, modName)) {
          return modules[modName];
        }
        throw new Error("Module not found: " + modName);
      },
      localStorage: {
        getItem: (key) => (Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null)
      },
      crypto: {
        randomUUID: () => options.uuid || "00000000-0000-4000-8000-000000000001"
      },
      globalThis: {}
    },
    returnContext: true
  });
}

test("instagram/_helper.js and all 15 adapters satisfy syntax, @meta, and zero-duplication contracts", async () => {
  const helperSrc = await readInstagramFile("_helper.js");
  assert.doesNotMatch(helperSrc, /\/\*\s*@meta/);
  assert.doesNotMatch(helperSrc, /^\s*(?:import|export)\b/m);
  assert.doesNotThrow(() => new vm.Script(helperSrc, { filename: "instagram/_helper.js" }));

  for (const name of ADAPTER_NAMES) {
    const src = await readInstagramFile(name + ".js");
    const { meta, body } = parseMetaAndBody(src, `instagram/${name}.js`);

    assert.equal(meta.name, `instagram/${name}`);
    assert.equal(meta.domain, "www.instagram.com");
    assert.equal(typeof meta.description, "string");
    assert.equal(typeof meta.args, "object");
    assert.equal(typeof meta.readOnly, "boolean");
    assert.equal(typeof meta.example, "string");

    assert.doesNotThrow(() => new Function("return (" + body + ")"));
    assert.doesNotThrow(() => new vm.Script("(" + body + ")", { filename: `instagram/${name}.js` }));

    const codeOnly = body
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\r\n]*/g, "");

    assert.doesNotMatch(codeOnly, /document\.cookie/, `instagram/${name}.js must not parse document.cookie directly`);
    assert.doesNotMatch(codeOnly, /936619743392459/, `instagram/${name}.js must not hardcode default X-IG-App-ID`);
    assert.doesNotMatch(codeOnly, /DTSGInitialData/, `instagram/${name}.js must not read DTSGInitialData directly`);
    assert.doesNotMatch(codeOnly, /LSDToken/, `instagram/${name}.js must not read LSDToken directly`);
    assert.doesNotMatch(codeOnly, /\.params\.id/, `instagram/${name}.js must not duplicate docId resolution`);
    assert.doesNotMatch(codeOnly, /['"]\/graphql\/query['"]/, `instagram/${name}.js must delegate /graphql/query to _helper.js`);
    assert.doesNotMatch(codeOnly, /['"]\/api\/graphql['"]/, `instagram/${name}.js must delegate /api/graphql to _helper.js`);
  }
});

test("instagram/comment validates args, handles missing cookie/HTTP error, and posts comment", async () => {
  const { adapter: noCookie } = await loadInstagramAdapter("comment", { cookie: "" });
  assert.deepEqual(plain(await noCookie({})), { error: "Missing argument: pk", hint: "请提供帖子 pk ID" });
  assert.deepEqual(plain(await noCookie({ pk: "abc", text: "hi" })), { error: "Invalid argument: pk", hint: "帖子 pk ID 必须为纯数字" });
  assert.deepEqual(plain(await noCookie({ pk: "123" })), { error: "Missing argument: text", hint: "请提供评论内容" });
  assert.deepEqual(plain(await noCookie({ pk: "123", text: "   \t\n " })), { error: "Missing argument: text", hint: "请提供评论内容" });
  assert.deepEqual(plain(await noCookie({ pk: "123", text: "hi" })), {
    error: "Not logged in",
    hint: "请先登录 Instagram",
    action: "bb-browser open https://www.instagram.com/accounts/login/"
  });

  const { adapter: errAdapter } = await loadInstagramAdapter("comment", {
    fetch: async () => jsonResponse({}, false, 403)
  });
  assert.deepEqual(plain(await errAdapter({ pk: "123", text: "hi" })), {
    error: "HTTP 403",
    hint: "评论失败，可能帖子已关闭评论"
  });

  let req = null;
  const { adapter } = await loadInstagramAdapter("comment", {
    fetch: async (url, init) => {
      req = { url, init };
      return jsonResponse({ status: "ok", pk: "c99" });
    }
  });
  const res = plain(await adapter({ pk: "123", text: "Great post!" }));
  assert.equal(req.url, "/api/v1/web/comments/123/add/");
  assert.equal(req.init.method, "POST");
  assert.equal(req.init.credentials, "include");
  assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123", { "Content-Type": "application/x-www-form-urlencoded" }));
  assert.equal(req.init.body, "comment_text=Great+post%21");
  assert.deepEqual(res, { pk: "123", status: "ok", comment_id: "c99", text: "Great post!" });
});

test("instagram/comments validates args, handles missing cookie/HTTP error, and maps comments", async () => {
  const { adapter: noCookie } = await loadInstagramAdapter("comments", { cookie: "" });
  assert.deepEqual(plain(await noCookie({ pk: "123" })), {
    error: "Not logged in",
    hint: "请先在浏览器中登录 Instagram",
    action: "bb-browser open https://www.instagram.com/accounts/login/"
  });

  const { adapter: errAdapter } = await loadInstagramAdapter("comments", {
    fetch: async () => jsonResponse({}, false, 404)
  });
  assert.deepEqual(plain(await errAdapter({ pk: "123" })), {
    error: "HTTP 404",
    hint: "帖子不存在或评论已关闭"
  });

  let req = null;
  const { adapter } = await loadInstagramAdapter("comments", {
    fetch: async (url, init) => {
      req = { url, init };
      return jsonResponse({
        comment_count: 5,
        has_more_comments: true,
        comments: [
          { pk: "c1", text: "nice", user: { username: "alice", pk: "u1" }, comment_like_count: 2, child_comment_count: 1, created_at_utc: 1700000000 }
        ]
      });
    }
  });
  const res = plain(await adapter({ pk: "123" }));
  assert.equal(req.url, "/api/v1/media/123/comments/?can_support_threading=true&permalink_enabled=false");
  assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123"));
  assert.deepEqual(res, {
    pk: "123",
    comment_count: 5,
    count: 1,
    comments: [
      { id: "c1", content: "nice", author: "alice", author_pk: "u1", like_count: 2, reply_count: 1, created_at: 1700000000 }
    ],
    has_more: true
  });
});

test("instagram/like validates args, handles missing cookie/HTTP error, and likes post", async () => {
  const { adapter: noCookie } = await loadInstagramAdapter("like", { cookie: "" });
  assert.deepEqual(plain(await noCookie({ pk: "123" })), {
    error: "Not logged in",
    hint: "请先登录 Instagram",
    action: "bb-browser open https://www.instagram.com/accounts/login/"
  });

  const { adapter: errAdapter } = await loadInstagramAdapter("like", {
    fetch: async () => jsonResponse({}, false, 500)
  });
  assert.deepEqual(plain(await errAdapter({ pk: "123" })), { error: "HTTP 500", hint: "点赞失败" });

  let req = null;
  const { adapter } = await loadInstagramAdapter("like", {
    fetch: async (url, init) => {
      req = { url, init };
      return jsonResponse({ status: "ok" });
    }
  });
  const res = plain(await adapter({ pk: "123" }));
  assert.equal(req.url, "/api/v1/web/likes/123/like/");
  assert.equal(req.init.method, "POST");
  assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123", { "Content-Type": "application/x-www-form-urlencoded" }));
  assert.deepEqual(res, { pk: "123", status: "ok" });
});

test("instagram/notifications handles missing cookie, HTTP error, and story mapping", async () => {
  const { adapter: noCookie } = await loadInstagramAdapter("notifications", { cookie: "" });
  assert.deepEqual(plain(await noCookie({})), {
    error: "Not logged in",
    hint: "请先在浏览器中登录 Instagram",
    action: "bb-browser open https://www.instagram.com/accounts/login/"
  });

  const { adapter: errAdapter } = await loadInstagramAdapter("notifications", {
    fetch: async () => jsonResponse({}, false, 401)
  });
  assert.deepEqual(plain(await errAdapter({})), { error: "HTTP 401", hint: "请求失败" });

  let req = null;
  const { adapter } = await loadInstagramAdapter("notifications", {
    fetch: async (url, init) => {
      req = { url, init };
      return jsonResponse({
        counts: { likes: 1 },
        new_stories: [{ story_type: 60, args: { text: "liked", timestamp: 123, profile_name: "bob", profile_id: "2", media: [{ id: "m1" }] } }],
        old_stories: []
      });
    }
  });
  const res = plain(await adapter({}));
  assert.equal(req.url, "/api/v1/news/inbox/");
  assert.equal(req.init.method, "POST");
  assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123", { "Content-Type": "application/x-www-form-urlencoded" }));
  assert.deepEqual(res, {
    counts: { likes: 1 },
    new_count: 1,
    old_count: 0,
    new_stories: [{ type: 60, text: "liked", timestamp: 123, profile_name: "bob", profile_id: "2", media_id: "m1" }],
    old_stories: []
  });
});

test("instagram/post validates args, handles missing cookie/HTTP error, and extracts carousel images", async () => {
  const { adapter: noCookie } = await loadInstagramAdapter("post", { cookie: "" });
  assert.deepEqual(plain(await noCookie({ pk: "123" })), {
    error: "Not logged in",
    hint: "请先在浏览器中登录 Instagram",
    action: "bb-browser open https://www.instagram.com/accounts/login/"
  });

  const { adapter: errAdapter } = await loadInstagramAdapter("post", {
    fetch: async () => jsonResponse({}, false, 404)
  });
  assert.deepEqual(plain(await errAdapter({ pk: "123" })), { error: "HTTP 404", hint: "帖子不存在或已被删除" });

  let req = null;
  const { adapter } = await loadInstagramAdapter("post", {
    fetch: async (url, init) => {
      req = { url, init };
      return jsonResponse({
        items: [
          {
            pk: "123",
            media_type: 8,
            code: "ABC",
            caption: { text: "hello" },
            user: { pk: "u1", username: "alice", full_name: "Alice", is_verified: true },
            like_count: 10,
            comment_count: 2,
            taken_at: 1700000000,
            carousel_media: [
              { image_versions2: { candidates: [{ url: "https://img/1.jpg" }] } },
              { image_versions2: { candidates: [{ url: "https://img/2.jpg" }] } }
            ]
          }
        ]
      });
    }
  });
  const res = plain(await adapter({ pk: "123" }));
  assert.equal(req.url, "/api/v1/media/123/info/");
  assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123"));
  assert.deepEqual(res, {
    pk: "123",
    media_type: 8,
    caption: "hello",
    user: { pk: "u1", username: "alice", full_name: "Alice", is_verified: true },
    like_count: 10,
    comment_count: 2,
    taken_at: 1700000000,
    image_count: 2,
    images: ["https://img/1.jpg", "https://img/2.jpg"],
    url: "https://www.instagram.com/p/ABC/"
  });
});

for (const edge of ["followers", "following"]) {
  test(`instagram/${edge} delegates to shared friendship list helper`, async () => {
    const { adapter: noCookie } = await loadInstagramAdapter(edge, { cookie: "" });
    assert.deepEqual(plain(await noCookie({})), { error: "Missing argument: user_id", hint: "请提供用户 pk ID" });
    assert.deepEqual(plain(await noCookie({ user_id: "bad" })), { error: "Invalid argument: user_id", hint: "用户 pk ID 必须为纯数字" });
    assert.deepEqual(plain(await noCookie({ user_id: "22326145" })), {
      error: "Not logged in",
      hint: "请先登录 Instagram",
      action: "bb-browser open https://www.instagram.com/accounts/login/"
    });

    const { adapter: errAdapter } = await loadInstagramAdapter(edge, {
      fetch: async () => jsonResponse({}, false, 403)
    });
    assert.deepEqual(plain(await errAdapter({ user_id: "22326145" })), {
      error: "HTTP 403",
      hint: "用户不存在或为私密账号"
    });

    let req = null;
    const { adapter } = await loadInstagramAdapter(edge, {
      fetch: async (url, init) => {
        req = { url, init };
        return jsonResponse({
          has_more: true,
          next_max_id: "cursor1",
          users: [{ pk: "1", username: "u1", full_name: "User One", is_verified: true, is_private: false, profile_pic_url: "https://p/1" }]
        });
      }
    });
    const res = plain(await adapter({ user_id: "22326145", count: "5" }));
    assert.equal(req.url, `/api/v1/friendships/22326145/${edge}/?count=5`);
    assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123"));
    assert.deepEqual(res, {
      user_id: "22326145",
      count: 1,
      has_more: true,
      next_max_id: "cursor1",
      users: [{ pk: "1", username: "u1", full_name: "User One", is_verified: true, is_private: false, profile_pic_url: "https://p/1" }]
    });
  });
}

test("instagram/follow and instagram/unfollow preserve distinct endpoints, hints, and result field", async () => {
  for (const cfg of [
    { name: "follow", action: "create", hint: "关注失败", hasResult: true },
    { name: "unfollow", action: "destroy", hint: "取消关注失败", hasResult: false }
  ]) {
    const { adapter: noCookie } = await loadInstagramAdapter(cfg.name, { cookie: "" });
    assert.deepEqual(plain(await noCookie({ user_id: "22326145" })), {
      error: "Not logged in",
      hint: "请先登录 Instagram",
      action: "bb-browser open https://www.instagram.com/accounts/login/"
    });

    const { adapter: errAdapter } = await loadInstagramAdapter(cfg.name, {
      fetch: async () => jsonResponse({}, false, 400)
    });
    assert.deepEqual(plain(await errAdapter({ user_id: "22326145" })), {
      error: "HTTP 400",
      hint: cfg.hint
    });

    let req = null;
    const { adapter } = await loadInstagramAdapter(cfg.name, {
      fetch: async (url, init) => {
        req = { url, init };
        return jsonResponse({ status: "ok", friendship_status: { following: cfg.hasResult }, result: "following" });
      }
    });
    const res = plain(await adapter({ user_id: "22326145" }));
    assert.equal(req.url, `/api/v1/friendships/${cfg.action}/22326145/`);
    assert.equal(req.init.method, "POST");
    assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123", { "Content-Type": "application/x-www-form-urlencoded" }));
    assert.equal("result" in res, cfg.hasResult);
    if (cfg.hasResult) {
      assert.equal(res.result, "following");
    }
  }
});

test("instagram/profile, search, and user-posts use shared Polaris /graphql/query helper", async () => {
  // profile
  const { adapter: profileMissingMod } = await loadInstagramAdapter("profile");
  assert.deepEqual(plain(await profileMissingMod({ user_id: "22326145" })), {
    error: "Query module not found: PolarisProfilePageContentQuery",
    hint: "刷新页面后重试"
  });

  let profileReq = null;
  const { adapter: profileAdapter } = await loadInstagramAdapter("profile", {
    modules: { "PolarisProfilePageContentQuery.graphql": { params: { id: "doc_prof" } } },
    fetch: async (url, init) => {
      profileReq = { url, init };
      return jsonResponse({
        data: {
          user: {
            pk: "22326145",
            username: "design",
            full_name: "Design",
            biography: "bio",
            follower_count: 100,
            following_count: 10,
            media_count: 5,
            is_verified: true
          }
        }
      });
    }
  });
  const profRes = plain(await profileAdapter({ user_id: "22326145" }));
  assert.equal(profileReq.url, "/graphql/query");
  assert.deepEqual(plain(profileReq.init.headers), expectedHeaders("csrf_tok_123", { "Content-Type": "application/x-www-form-urlencoded" }));
  const profParams = new URLSearchParams(profileReq.init.body);
  assert.equal(profParams.get("doc_id"), "doc_prof");
  assert.equal(profParams.get("fb_api_req_friendly_name"), "PolarisProfilePageContentQuery");
  assert.equal(profRes.url, "https://www.instagram.com/design/");

  // search
  const { adapter: searchErr } = await loadInstagramAdapter("search", {
    modules: { PolarisSearchBoxRefetchableQuery: { params: { id: "doc_search" } } },
    fetch: async () => jsonResponse({}, false, 429)
  });
  assert.deepEqual(plain(await searchErr({ query: "ui" })), {
    error: "HTTP 429",
    hint: "请求失败，可能需要重新登录"
  });

  const { adapter: searchAdapter } = await loadInstagramAdapter("search", {
    modules: { PolarisSearchBoxRefetchableQuery: { params: { id: "doc_search" } } },
    fetch: async () =>
      jsonResponse({
        data: {
          xdt_api__v1__fbsearch__topsearch_connection: {
            users: [
              { user: { pk: "1", username: "u1", full_name: "U1" } },
              { user: { pk: "2", username: "u2", full_name: "U2" } }
            ],
            hashtags: [
              { hashtag: { name: "ui", media_count: 50 } },
              { hashtag: { name: "ux", media_count: 30 } }
            ]
          }
        }
      })
  });
  const searchRes = plain(await searchAdapter({ query: "ui", count: "1" }));
  assert.equal(searchRes.query, "ui");
  assert.equal(searchRes.count, 2);
  assert.equal(searchRes.user_count, 1);
  assert.equal(searchRes.hashtag_count, 1);

  // user-posts
  const { adapter: postsErr } = await loadInstagramAdapter("user-posts", {
    modules: { PolarisProfilePostsQuery: { params: { id: "doc_posts" } } },
    fetch: async () => jsonResponse({}, false, 500)
  });
  assert.deepEqual(plain(await postsErr({ username: "design" })), {
    error: "HTTP 500",
    hint: "请求失败"
  });

  const { adapter: postsAdapter } = await loadInstagramAdapter("user-posts", {
    modules: { "PolarisProfilePostsQuery.graphql": { params: { id: "doc_posts" } } },
    fetch: async () =>
      jsonResponse({
        data: {
          xdt_api__v1__feed__user_timeline_graphql_connection: {
            edges: [{ node: { pk: "p1", media_type: 1, code: "XYZ", caption: { text: "hello" }, like_count: 3, comment_count: 1, taken_at: 100 } }],
            page_info: { has_next_page: false }
          }
        }
      })
  });
  const postsRes = plain(await postsAdapter({ username: "design" }));
  assert.equal(postsRes.username, "design");
  assert.equal(postsRes.count, 1);
  assert.equal(postsRes.posts[0].url, "https://www.instagram.com/p/XYZ/");
});

test("instagram/messages uses shared RelayModern helper and preserves DM inbox hint and LSD fallback", async () => {
  const { adapter: noDtsg } = await loadInstagramAdapter("messages");
  assert.deepEqual(plain(await noDtsg({})), {
    error: "No fb_dtsg token",
    hint: "请刷新页面后重试",
    action: "bb-browser refresh"
  });

  const { adapter: noDoc } = await loadInstagramAdapter("messages", {
    modules: { DTSGInitialData: { token: "dtsg_1" } }
  });
  assert.deepEqual(plain(await noDoc({})), {
    error: "Query module not loaded",
    hint: "请先打开 DM 页面",
    action: "bb-browser open https://www.instagram.com/direct/inbox/"
  });

  let req = null;
  const { adapter } = await loadInstagramAdapter("messages", {
    modules: {
      DTSGInitialData: { token: "dtsg_1" },
      LSDToken: { token: "lsd_fallback" },
      "PolarisDirectInboxQuery.graphql": { params: { id: "26472232189128878" } }
    },
    localStorage: { "chatd-deviceid": "dev-123" },
    fetch: async (url, init) => {
      req = { url, init };
      return jsonResponse({
        data: {
          get_slide_mailbox_for_iris_subscription: {
            threads_by_folder: {
              edges: [
                {
                  node: {
                    as_ig_direct_thread: {
                      thread_key: "t1",
                      is_group: false,
                      users: [{ id: "u1", username: "alice", full_name: "Alice" }],
                      slide_messages: { edges: [{ node: { text_body: "hi", sender: { name: "alice" }, timestamp_ms: 10, content_type: "TEXT" } }] },
                      last_activity_timestamp_ms: 10
                    }
                  }
                }
              ]
            }
          }
        }
      });
    }
  });
  const res = plain(await adapter({}));
  assert.equal(req.url, "/api/graphql");
  const headers = plain(req.init.headers);
  assert.deepEqual(headers, expectedHeaders("csrf_tok_123", {
    "Content-Type": "application/x-www-form-urlencoded",
    "X-FB-LSD": "lsd_fallback"
  }));
  assert.equal("X-FB-Friendly-Name" in headers, false);
  const bodyParams = new URLSearchParams(req.init.body);
  assert.equal(bodyParams.get("fb_api_req_friendly_name"), "PolarisDirectInboxQuery");
  assert.equal(bodyParams.get("lsd"), "lsd_fallback");
  assert.equal(res.thread_count, 1);
  assert.equal(res.threads[0].thread_key, "t1");
});

test("instagram/thread uses RelayModern helper with fallback docId and X-FB-Friendly-Name header", async () => {
  const { adapter: noArg } = await loadInstagramAdapter("thread", { cookie: "" });
  assert.deepEqual(plain(await noArg({})), {
    error: "Missing argument: thread_id",
    hint: "请提供线程 ID",
    action: "bb-browser site instagram/messages"
  });

  let req = null;
  const { adapter } = await loadInstagramAdapter("thread", {
    modules: {
      DTSGInitialData: { token: "dtsg_2" },
      LSD: { token: "lsd_2" }
    },
    fetch: async (url, init) => {
      req = { url, init };
      return jsonResponse({
        data: {
          get_slide_thread_nullable: {
            as_ig_direct_thread: {
              thread_title: "Chat",
              is_group: false,
              users: [{ id: "u1", username: "alice", full_name: "Alice", interop_messaging_user_fbid: "fb1" }],
              slide_messages: {
                edges: [{ node: { message_id: "m1", text_body: "yo", sender_fbid: "fb1", timestamp_ms: 99, content_type: "TEXT" } }],
                page_info: { has_next_page: false }
              }
            }
          }
        }
      });
    }
  });

  const res = plain(await adapter({ thread_id: "114349499961298" }));
  assert.equal(req.url, "/api/graphql");
  assert.deepEqual(plain(req.init.headers), expectedHeaders("csrf_tok_123", {
    "Content-Type": "application/x-www-form-urlencoded",
    "X-FB-Friendly-Name": "IGDThreadDetailQuery",
    "X-FB-LSD": "lsd_2"
  }));
  const bodyParams = new URLSearchParams(req.init.body);
  assert.equal(bodyParams.get("doc_id"), "28007469415578650");
  assert.equal(res.message_count, 1);
  assert.equal(res.messages[0].sender, "alice");
});

test("instagram/send-message keeps 936619743392459 on REST calls and 1217981644879628 on GraphQL mutation", async () => {
  const sendMsgSrc = await readInstagramFile("send-message.js");
  const { meta: sendMsgMeta } = parseMetaAndBody(sendMsgSrc, "instagram/send-message.js");
  assert.equal(sendMsgMeta.args.thread_id.pattern, "^\\d+$");
  const threadIdRe = new RegExp(sendMsgMeta.args.thread_id.pattern);
  assert.equal(threadIdRe.test("70223396376"), true);
  assert.equal(threadIdRe.test("abc"), false);
  assert.equal(threadIdRe.test("../evil"), false);

  const { adapter: noCookie } = await loadInstagramAdapter("send-message", { cookie: "" });
  assert.deepEqual(plain(await noCookie({})), { error: "Missing argument: text", hint: "请提供消息内容" });
  assert.deepEqual(plain(await noCookie({ text: "   \t\n ", thread_id: "123" })), { error: "Missing argument: text", hint: "请提供消息内容" });
  assert.deepEqual(plain(await noCookie({ text: "hi" })), { error: "Missing argument: thread_id", hint: "请提供对话 ID 或用户 pk ID" });
  assert.deepEqual(plain(await noCookie({ text: "hi", thread_id: "   " })), { error: "Missing argument: thread_id", hint: "请提供对话 ID 或用户 pk ID" });
  assert.deepEqual(plain(await noCookie({ text: "hi", thread_id: "123" })), {
    error: "Not logged in",
    hint: "请先登录 Instagram",
    action: "bb-browser open https://www.instagram.com/accounts/login/"
  });

  const calls = [];
  const { adapter } = await loadInstagramAdapter("send-message", {
    modules: {
      DTSGInitialData: { token: "dtsg_3" },
      LSD: { token: "lsd_3" }
    },
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url === "/api/v1/direct_v2/inbox/?limit=20") {
        return jsonResponse({ inbox: { threads: [] } });
      }
      if (url === "/api/v1/direct_v2/create_group_thread/") {
        return jsonResponse({ thread_v2_id: "tv2_999" });
      }
      if (url === "/api/graphql") {
        return jsonResponse({ data: { ok: true } });
      }
      throw new Error("unexpected url: " + url);
    }
  });

  const res = plain(await adapter({ text: "Hello!", thread_id: "70223396376" }));
  assert.equal(calls.length, 3);
  assert.deepEqual(plain(calls[0].init.headers), expectedHeaders("csrf_tok_123"));
  assert.deepEqual(plain(calls[1].init.headers), expectedHeaders("csrf_tok_123", {
    "Content-Type": "application/x-www-form-urlencoded"
  }));
  assert.deepEqual(plain(calls[2].init.headers), expectedHeaders("csrf_tok_123", {
    "Content-Type": "application/x-www-form-urlencoded",
    "X-IG-App-ID": SEND_MSG_APP_ID,
    "X-FB-Friendly-Name": "IGDirectTextSendMutation",
    "X-FB-LSD": "lsd_3"
  }));
  const bodyParams = new URLSearchParams(calls[2].init.body);
  assert.equal(bodyParams.get("doc_id"), "26911679871773184");
  assert.deepEqual(res, { status: "ok", thread_id: "tv2_999", text: "Hello!" });

  // HTTP error on GraphQL mutation preserves hint
  const { adapter: errAdapter } = await loadInstagramAdapter("send-message", {
    modules: { DTSGInitialData: { token: "dtsg_3" } },
    fetch: async (url) => {
      if (url === "/api/v1/direct_v2/inbox/?limit=20") {
        return jsonResponse({ inbox: { threads: [{ thread_v2_id: "tv2_1", users: [] }] } });
      }
      return jsonResponse({}, false, 500);
    }
  });
  assert.deepEqual(plain(await errAdapter({ text: "Hello!", thread_id: "tv2_1" })), {
    error: "HTTP 500",
    hint: "发送失败"
  });
});
