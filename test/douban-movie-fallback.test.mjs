import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// 这些用例只用桩替代 fetch，验证「可选增强全部失败时核心字段仍在」。
// 跑法：node --test test/douban-movie-fallback.test.mjs

const ABSTRACT_URL = "https://movie.douban.com/j/subject_abstract?subject_id=3541415";
const REXXAR_URL = "https://m.douban.com/rexxar/api/v2/movie/3541415";
const PAGE_URL = "https://movie.douban.com/subject/3541415/";
const COMMENTS_URL = "https://movie.douban.com/j/subject/3541415/comments?start=0&limit=5&status=P&sort=new_score";

const SUBJECT = {
  id: "3541415",
  subtype: "Movie",
  is_tv: false,
  title: "盗梦空间 Inception‎ (2010)",
  release_year: "2010",
  url: "https://movie.douban.com/subject/3541415/",
  actors: ["莱昂纳多·迪卡普里奥", "约瑟夫·高登-莱维特"],
  directors: ["克里斯托弗·诺兰"],
  types: ["剧情", "科幻", "悬疑", "冒险"],
  playable: true,
  rate: "9.4",
  duration: "148分钟",
  region: "美国",
  episodes_count: ""
};

async function loadAdapter(fetchImpl) {
  const source = await readFile(new URL("../douban/movie.js", import.meta.url), "utf8");
  const patched = source.replace(
    /async function\s*\(\s*args\s*\)\s*\{/,
    "globalThis.__adapter = async function(args) {"
  );
  const context = vm.createContext({
    fetch: fetchImpl,
    console,
    URL,
    // 详情页 fetch 失败时不应该走到 DOMParser
    DOMParser: class {
      constructor() {
        throw new Error("DOMParser must not be used when the detail page fetch fails");
      }
    },
    globalThis: {}
  });
  vm.runInContext(patched, context, { filename: "douban/movie.js" });
  assert.equal(typeof context.globalThis.__adapter, "function");
  return context.globalThis.__adapter;
}

function jsonResponse(body, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

// adapter 在 vm realm 里执行，数组/对象原型与当前 realm 不同，比较前先归一化
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("keeps core fields when rexxar, the detail page and comments all fail", async () => {
  const seen = [];
  const adapter = await loadAdapter(async (url) => {
    seen.push(url);
    if (url === ABSTRACT_URL) return jsonResponse({ r: 0, subject: SUBJECT });
    if (url === REXXAR_URL) throw new TypeError("Failed to fetch");
    if (url === PAGE_URL) throw new TypeError("Failed to fetch");
    if (url === COMMENTS_URL) throw new TypeError("Failed to fetch");
    throw new Error("unexpected url: " + url);
  });

  const result = await adapter({ id: "3541415" });

  // 关键：不返回 error，核心字段全部保留
  assert.equal(result.error, undefined);
  assert.equal(result.id, "3541415");
  assert.equal(result.title, SUBJECT.title);
  assert.equal(result.subtype, "Movie");
  assert.equal(result.is_tv, false);
  assert.equal(result.rating, 9.4);
  assert.equal(result.votes, null);
  assert.deepEqual(plain(result.rating_distribution), {});
  assert.deepEqual(plain(result.directors), SUBJECT.directors);
  assert.deepEqual(plain(result.actors), SUBJECT.actors);
  assert.deepEqual(plain(result.types), SUBJECT.types);
  assert.equal(result.region, "美国");
  assert.equal(result.duration, "148分钟");
  assert.equal(result.release_year, "2010");
  assert.equal(result.summary, "");
  assert.equal(result.playable, true);
  assert.equal(result.url, SUBJECT.url);
  assert.deepEqual(plain(result.hot_comments), []);
  assert.deepEqual(plain(result.recommendations), []);

  // 失败信息落在 warnings，带 code 和请求 URL
  const codes = result.warnings.map((w) => w.code);
  assert.ok(codes.includes("REXXAR_FETCH_FAILED"), codes.join(","));
  assert.ok(codes.includes("PAGE_FETCH_FAILED"), codes.join(","));
  assert.ok(codes.includes("COMMENTS_FETCH_FAILED"), codes.join(","));
  for (const warning of result.warnings) {
    assert.match(warning.message, /url: https:\/\//);
  }
  assert.equal(seen.length, 4);
});

test("still returns core fields when rexxar and the page fail but comments succeed", async () => {
  const adapter = await loadAdapter(async (url) => {
    if (url === ABSTRACT_URL) return jsonResponse({ r: 0, subject: SUBJECT });
    if (url === REXXAR_URL) {
      return {
        ok: false,
        status: 503,
        json: async () => ({}),
        text: async () => ""
      };
    }
    if (url === PAGE_URL) throw new TypeError("Failed to fetch");
    if (url === COMMENTS_URL) {
      return jsonResponse({
        result: {
          normal: [
            {
              user: { name: "豆友" },
              rating_word: "力荐",
              content: "活在梦里很美好",
              votes: 7,
              time: "2026-12-16"
            }
          ]
        }
      });
    }
    throw new Error("unexpected url: " + url);
  });

  const result = await adapter({ id: "3541415" });

  assert.equal(result.error, undefined);
  assert.equal(result.title, SUBJECT.title);
  assert.equal(result.summary, "");
  assert.equal(result.hot_comments.length, 1);
  assert.equal(result.hot_comments[0].author, "豆友");
  assert.equal(result.hot_comments[0].rating, "力荐");
  assert.equal(result.hot_comments[0].votes, 7);
  assert.ok(result.warnings.some((w) => w.code === "REXXAR_HTTP" && /HTTP 503/.test(w.message)));
  assert.ok(result.warnings.some((w) => w.code === "PAGE_FETCH_FAILED"));
});

test("records an opaqueredirect page as a plain redirect/block warning", async () => {
  const adapter = await loadAdapter(async (url) => {
    if (url === ABSTRACT_URL) return jsonResponse({ r: 0, subject: SUBJECT });
    if (url === REXXAR_URL) {
      return jsonResponse({ intro: "rexxar 简介", rating: { count: 2374407 } });
    }
    if (url === PAGE_URL) {
      return {
        ok: false,
        status: 0,
        type: "opaqueredirect",
        text: async () => ""
      };
    }
    if (url === COMMENTS_URL) return jsonResponse({ result: { normal: [] } });
    throw new Error("unexpected url: " + url);
  });

  const result = await adapter({ id: "3541415" });

  const pageWarning = result.warnings.find((w) => w.code === "PAGE_REDIRECTED");
  assert.ok(pageWarning, JSON.stringify(result.warnings));
  assert.match(pageWarning.message, /redirected or blocked/);
  assert.match(pageWarning.message, /url: https:\/\/movie\.douban\.com\/subject\/3541415\//);
  // 不把重定向断言成 sec 风控
  assert.doesNotMatch(pageWarning.message, /sec\.douban|anti-bot/i);

  // 页面拿不到时用 rexxar 的 intro / rating.count 兜底
  assert.equal(result.summary, "rexxar 简介");
  assert.equal(result.votes, 2374407);
});

test("returns a URL-bearing error when subject_abstract itself throws", async () => {
  const adapter = await loadAdapter(async (url) => {
    assert.equal(url, ABSTRACT_URL);
    throw new TypeError("Failed to fetch");
  });

  const result = await adapter({ id: "3541415" });

  assert.match(result.error, /Failed to fetch/);
  assert.match(result.error, /url: https:\/\/movie\.douban\.com\/j\/subject_abstract\?subject_id=3541415/);
  assert.equal(result.url, ABSTRACT_URL);
});

test("returns HTTP status and URL when subject_abstract responds non-2xx", async () => {
  const adapter = await loadAdapter(async (url) => {
    assert.equal(url, ABSTRACT_URL);
    return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
  });

  const result = await adapter({ id: "3541415" });

  assert.match(result.error, /HTTP 500/);
  assert.match(result.error, /subject_abstract\?subject_id=3541415/);
  assert.equal(result.url, ABSTRACT_URL);
});

test("returns a URL-bearing error when the subject does not exist", async () => {
  const adapter = await loadAdapter(async (url) => {
    assert.equal(url, ABSTRACT_URL);
    return jsonResponse({ r: 1, subject: null });
  });

  const result = await adapter({ id: "3541415" });

  assert.match(result.error, /Subject not found/);
  assert.match(result.error, /url: https:\/\/movie\.douban\.com\/j\/subject_abstract\?subject_id=3541415/);
  assert.equal(result.url, ABSTRACT_URL);
});
