import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadAdapter, plain, jsonResponse } from "../scripts/vm-test-harness.mjs";

// Unit tests for bilibili/_helper.js and the 11 Bilibili JS adapters.
// Run: node --test test/bilibili-helper.test.mjs

test("bilibili/_helper.js has no @meta block or ES module syntax", async () => {
  const helperSrc = await readFile(new URL("../bilibili/_helper.js", import.meta.url), "utf8");
  assert.doesNotMatch(helperSrc, /\/\*\s*@meta/);
  assert.doesNotMatch(helperSrc, /^\s*(?:import|export)\b/m);
});

test("biliFetchJson preserves HTTP and API error hints across video, opus, user-opus, and comments", async () => {
  // HTTP error with default hint ('Not logged in?')
  const videoHttpErr = await loadAdapter("bilibili/video.js", {
    fetch: async () => jsonResponse({}, false, 403)
  });
  assert.deepEqual(plain(await videoHttpErr({ bvid: "BV1test" })), {
    error: "HTTP 403",
    hint: "Not logged in?"
  });

  // Video -404 hint
  const videoNotFound = await loadAdapter("bilibili/video.js", {
    fetch: async (url) => {
      if (url.includes("/view?")) return jsonResponse({ code: -404, message: "啥都木有" });
      return jsonResponse({ code: 0, data: [] });
    }
  });
  assert.deepEqual(plain(await videoNotFound({ bvid: "BV1missing" })), {
    error: "啥都木有",
    hint: "Video not found"
  });

  // Comments view fallback error when message is empty
  const commentsFail = await loadAdapter("bilibili/comments.js", {
    fetch: async () => jsonResponse({ code: -400, message: "" })
  });
  assert.deepEqual(plain(await commentsFail({ bvid: "BV1bad" })), {
    error: "Failed to get video info",
    hint: "Not logged in?"
  });

  // Opus omits HTTP hint and maps 4101128 to 'Opus not found'
  const opusHttpErr = await loadAdapter("bilibili/opus.js", {
    fetch: async () => jsonResponse({}, false, 502)
  });
  assert.deepEqual(plain(await opusHttpErr({ id: "123" })), { error: "HTTP 502" });

  const opusNotFound = await loadAdapter("bilibili/opus.js", {
    fetch: async () => jsonResponse({ code: 4101128, message: "动态不存在" })
  });
  assert.deepEqual(plain(await opusNotFound({ id: "123" })), {
    error: "动态不存在",
    hint: "Opus not found"
  });

  // User-opus omits HTTP hint and uses custom API hint
  const userOpusHttpErr = await loadAdapter("bilibili/user-opus.js", {
    fetch: async () => jsonResponse({}, false, 500)
  });
  assert.deepEqual(plain(await userOpusHttpErr({ mid: "42" })), { error: "HTTP 500" });

  const userOpusApiErr = await loadAdapter("bilibili/user-opus.js", {
    fetch: async () => jsonResponse({ code: -404, message: "" })
  });
  assert.deepEqual(plain(await userOpusApiErr({ mid: "42" })), {
    error: "API error -404",
    hint: "Not logged in or user not found?"
  });
});

test("biliFetchOptionalJson isolates secondary fetch failures without failing primary payload", async () => {
  const me = await loadAdapter("bilibili/me.js", {
    fetch: async (url) => {
      if (url.includes("/nav/stat")) throw new Error("network down");
      return jsonResponse({
        code: 0,
        data: {
          isLogin: true,
          mid: 12345,
          uname: "TestUser",
          face: "https://i0.hdslb.com/a.jpg",
          level_info: { current_level: 5 },
          money: 100,
          vipType: 2,
          vip_label: { text: "年度大会员" },
          moral: 70,
          email_verified: 1,
          mobile_verified: 0
        }
      });
    }
  });
  const res = plain(await me({}));
  assert.equal(res.mid, 12345);
  assert.equal(res.username, "TestUser");
  assert.equal(res.vip_type, "annual");
  assert.equal(res.follower, null);
  assert.equal(res.following, null);
});

test("biliUnixToIso and biliFormatDuration handle zero, padding, and null timestamps in history and video", async () => {
  const history = await loadAdapter("bilibili/history.js", {
    fetch: async () => jsonResponse({
      code: 0,
      data: {
        list: [
          {
            history: { bvid: "BV1a" },
            title: "Completed",
            author_name: "A",
            author_mid: 1,
            cover: "c1",
            duration: 65,
            progress: -1,
            view_at: 1700000000,
            tag_name: "tech"
          },
          {
            history: { bvid: "BV1b" },
            title: "InProgress",
            author_name: "B",
            author_mid: 2,
            cover: "c2",
            duration: 0,
            progress: 125,
            view_at: 0,
            tag_name: "life"
          },
          {
            history: { bvid: "BV1c" },
            title: "NotStarted",
            author_name: "C",
            author_mid: 3,
            cover: "c3",
            duration: 600,
            progress: 0,
            view_at: null,
            tag_name: "game"
          }
        ]
      }
    })
  });
  const res = plain(await history({ count: "10" }));
  assert.equal(res.count, 3);
  assert.equal(res.items[0].progress, "completed");
  assert.equal(res.items[0].duration_text, "1:05");
  assert.equal(res.items[0].view_at, new Date(1700000000 * 1000).toISOString());
  assert.equal(res.items[1].progress, "2:05");
  assert.equal(res.items[1].duration_text, null);
  assert.equal(res.items[1].view_at, null);
  assert.equal(res.items[2].progress, "not_started");
  assert.equal(res.items[2].duration_text, "10:00");
  assert.equal(res.items[2].view_at, null);
});

test("biliMapVideoCard preserves exact fields for popular.js (with extra fields) and ranking.js", async () => {
  const sampleVideo = {
    bvid: "BV1xyz",
    title: "Sample",
    owner: { name: "Creator", mid: 99 },
    pic: "https://img/cover.jpg",
    duration: 300,
    stat: { view: 1000, like: 50, danmaku: 10, reply: 5, favorite: 20, coin: 15, share: 3 },
    tname: "知识",
    pubdate: 1700000000,
    rcmd_reason: { content: "百万播放" }
  };

  const popular = await loadAdapter("bilibili/popular.js", {
    fetch: async () => jsonResponse({ code: 0, data: { list: [sampleVideo], no_more: false } })
  });
  const popRes = plain(await popular({ count: "10", page: "2" }));
  assert.equal(popRes.videos[0].rank, 11);
  assert.equal(popRes.videos[0].reply, 5);
  assert.equal(popRes.videos[0].share, 3);
  assert.equal(popRes.videos[0].reason, "百万播放");
  assert.equal(popRes.videos[0].pub_date, new Date(1700000000 * 1000).toISOString());

  const ranking = await loadAdapter("bilibili/ranking.js", {
    fetch: async () => jsonResponse({ code: 0, data: { list: [sampleVideo] } })
  });
  const rankRes = plain(await ranking({ category: "36", count: "5" }));
  assert.equal(rankRes.category, "knowledge");
  assert.deepEqual(Object.keys(rankRes.videos[0]).sort(), [
    "author", "author_mid", "bvid", "category", "coin", "cover",
    "danmaku", "duration", "favorite", "like", "pub_date", "rank",
    "title", "url", "view"
  ]);
  assert.equal(rankRes.videos[0].rank, 1);
  assert.equal(rankRes.videos[0].url, "https://www.bilibili.com/video/BV1xyz");
});

test("dynamic/opus helpers preserve exact shapes across feed.js, opus.js, and user-opus.js", async () => {
  const drawItem = {
    id_str: "9001",
    type: "DYNAMIC_TYPE_DRAW",
    modules: {
      module_author: { name: "UpA", mid: 11, face: "f1", pub_ts: 1700000000, pub_action: "投稿了" },
      module_dynamic: {
        desc: { text: "Hello draw" },
        major: {
          draw: { items: [{ src: "https://img/1.png", width: 800, height: 600 }] }
        }
      },
      module_stat: { comment: { count: 2 }, forward: { count: 1 }, like: { count: 9 } }
    }
  };
  const avItem = {
    id_str: "9002",
    type: "DYNAMIC_TYPE_AV",
    modules: {
      module_author: { name: "UpB", mid: 12, face: "f2", pub_ts: 1700000100, pub_action: "投稿了视频" },
      module_dynamic: {
        desc: { text: "New video" },
        major: {
          archive: {
            bvid: "BV1vid",
            title: "VidTitle",
            cover: "https://img/v.jpg",
            duration_text: "05:00",
            stat: { play: "1.2万", danmaku: "100" }
          }
        }
      },
      module_stat: { comment: { count: 3 }, forward: { count: 4 }, like: { count: 5 } }
    }
  };
  const opusItem = {
    id_str: "9003",
    type: "DYNAMIC_TYPE_ARTICLE",
    modules: {
      module_author: { name: "UpC", mid: 13, face: "f3", pub_ts: 1700000200 },
      module_dynamic: {
        desc: { text: null },
        major: {
          article: { id: 777, title: "ArtTitle", covers: ["https://img/c.jpg"] },
          opus: {
            title: "OpusTitle",
            summary: { text: "OpusSummary" },
            paragraphs: [
              { text: { nodes: [{ word: { words: "Para 1" } }] } },
              { pic: { url: "https://img/p.jpg" } }
            ],
            pics: [{ url: "https://img/p.jpg", width: 640, height: 480 }]
          }
        }
      },
      module_stat: { comment: { count: 6 }, forward: { count: 7 }, like: { count: 8 } }
    }
  };

  // feed.js: flat counts, pub_action, video support, URL string images, article covers
  const feed = await loadAdapter("bilibili/feed.js", {
    fetch: async () => jsonResponse({ code: 0, data: { items: [drawItem, avItem], has_more: true } })
  });
  const feedRes = plain(await feed({}));
  assert.equal(feedRes.count, 2);
  assert.equal(feedRes.items[0].pub_action, "投稿了");
  assert.equal(feedRes.items[0].like_count, 9);
  assert.deepEqual(feedRes.items[0].images, ["https://img/1.png"]);
  assert.equal(feedRes.items[1].video.bvid, "BV1vid");

  // user-opus.js: omits author fields, flat counts, image_count + URL strings, article omits covers
  const userOpus = await loadAdapter("bilibili/user-opus.js", {
    fetch: async () => jsonResponse({ code: 0, data: { items: [drawItem, avItem, opusItem], has_more: false, offset: "next_1" } })
  });
  const uoRes = plain(await userOpus({ mid: "11" }));
  assert.equal(uoRes.total_in_page, 3);
  assert.equal(uoRes.count, 2); // DYNAMIC_TYPE_AV filtered out
  assert.equal("author" in uoRes.items[0], false);
  assert.equal(uoRes.items[0].image_count, 1);
  assert.deepEqual(uoRes.items[0].images, ["https://img/1.png"]);
  assert.deepEqual(uoRes.items[1].article, { id: 777, title: "ArtTitle", url: "https://www.bilibili.com/read/cv777" });
  assert.equal(uoRes.items[1].title, "OpusTitle");
  assert.equal(uoRes.items[1].image_count, 1);
  assert.deepEqual(uoRes.items[1].images, ["https://img/p.jpg"]);

  // opus.js: nested stat, dimension image objects, article covers, opus paragraphs
  const opus = await loadAdapter("bilibili/opus.js", {
    fetch: async (url) => {
      if (url.includes("/detail?")) return jsonResponse({ code: 0, data: { item: opusItem } });
      if (url.includes("/article/view?")) return jsonResponse({ code: 0, data: { content: "<p>Body</p>", stats: { view: 10, like: 2, favorite: 1, share: 0 } } });
      return jsonResponse({ code: 0, data: { replies: [{ member: { uname: "R1" }, content: { message: "Nice" }, like: 3, ctime: 1700000300 }] } });
    }
  });
  const opusRes = plain(await opus({ id: "9003" }));
  assert.deepEqual(opusRes.stat, { comment: 6, forward: 7, like: 8 });
  assert.deepEqual(opusRes.images, [{ src: "https://img/p.jpg", width: 640, height: 480 }]);
  assert.deepEqual(opusRes.content, ["Para 1", "[图片: https://img/p.jpg]"]);
  assert.deepEqual(opusRes.article.covers, ["https://img/c.jpg"]);
  assert.equal(opusRes.article.content, "Body");
  assert.equal(opusRes.top_replies[0].time, new Date(1700000300 * 1000).toISOString());
});
