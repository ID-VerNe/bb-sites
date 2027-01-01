import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { loadAdapterSync, plain, jsonResponse } from "../scripts/vm-test-harness.mjs";

// VM mock tests for twitter/reply.js (write adapter). Never sends a real tweet.
// Run: node --test test/twitter-reply.test.mjs

const EXPECTED_DECODED_BEARER =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

function parseMetaAndBody(source, filename) {
  const match = source.match(/^\/\*\s*@meta\s*\n([\s\S]*?)\n\*\/\s*\n([\s\S]*)$/);
  assert.ok(match, `${filename} must start with /* @meta ... */`);
  const meta = JSON.parse(match[1]);
  const body = match[2].trim();
  return { meta, body };
}

function loadReplyAdapter(options = {}) {
  const cookie = options.cookie !== undefined ? options.cookie : "ct0=test_ct0_token; auth_token=abc";
  const win = {
    location: { pathname: "/home" },
    ...(options.webpackModules
      ? {
          webpackChunk_twitter_responsive_web: {
            push(chunk) {
              chunk[2]({ m: options.webpackModules });
            },
          },
        }
      : {}),
  };
  return loadAdapterSync("twitter/reply.js", {
    fetch: options.fetch || (async () => {
      throw new Error("unexpected fetch");
    }),
    globals: {
      document: { cookie, querySelector: () => null, querySelectorAll: () => [] },
      window: win,
      performance: { getEntriesByType: () => [] },
    },
  });
}

function okJson(body) {
  return jsonResponse(body, { ok: true, status: 200 });
}

function createdTweetPayload() {
  return {
    data: {
      create_tweet: {
        tweet_results: {
          result: {
            rest_id: "111222333",
            legacy: { full_text: "Thanks!" },
            core: { user_results: { result: { legacy: { screen_name: "alice" } } } },
          },
        },
      },
    },
  };
}

test("twitter/reply passes @meta checks (readOnly:false, bilingual description) and has no inline bearer token", async () => {
  const src = await readFile(new URL("../twitter/reply.js", import.meta.url), "utf8");
  const { meta, body } = parseMetaAndBody(src, "twitter/reply.js");
  assert.equal(meta.name, "twitter/reply");
  assert.equal(meta.domain, "x.com");
  assert.equal(meta.readOnly, false, "twitter/reply is a write adapter and must not be readOnly");
  assert.match(meta.description, /[\u4e00-\u9fff]/);
  assert.match(meta.description, /\([^)]*[A-Za-z]{2,}[^)]*\)/);
  assert.equal(typeof meta.args.tweet_id, "object");
  assert.equal(meta.args.tweet_id.required, true);
  assert.equal(typeof meta.args.tweet_id.pattern, "string");
  const tweetIdRe = new RegExp(meta.args.tweet_id.pattern);
  for (const valid of [
    "2032858943874281782",
    "https://x.com/alice/status/12345?s=20",
    "https://twitter.com/bob/status/67890/photo/1",
    "https://www.x.com/i/web/status/24680",
    "https://mobile.twitter.com/user_1/status/999",
  ]) {
    assert.ok(tweetIdRe.test(valid), `pattern should match valid tweet_id: ${valid}`);
  }
  for (const invalid of [
    "abc",
    "../../etc/passwd",
    "123&injected=1",
    "https://evil.com/alice/status/123",
    "https://x.com.evil.com/alice/status/123",
    "https://x.com/alice/status/notanumber",
    "https://x.com/alice/status/",
  ]) {
    assert.equal(tweetIdRe.test(invalid), false, `pattern should reject malformed tweet_id: ${invalid}`);
  }
  assert.equal(meta.args.text.required, true);
  assert.equal(typeof meta.example, "string");

  assert.doesNotThrow(() => new Function("return (" + body + ")"));
  assert.doesNotThrow(() => new vm.Script("(" + body + ")", { filename: "twitter/reply.js" }));
  assert.doesNotMatch(src, /AAAAAAAAAAAAAAAAAAAAANRILg/, "must reuse helper bearer instead of inlining it");
  assert.doesNotMatch(src, /\/i\/api\/graphql\//, "GraphQL URL assembly belongs to twitter/_helper.js");
});

test("twitter/reply posts CreateTweet with auth headers and parses the created tweet", async () => {
  const calls = [];
  const adapter = loadReplyAdapter({
    fetch: async (url, opts) => {
      calls.push({ url, opts });
      return okJson(createdTweetPayload());
    },
  });

  const res = await adapter({ tweet_id: "2032858943874281782", text: "Thanks!" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.method, "POST");
  assert.equal(calls[0].opts.credentials, "include");
  assert.equal(calls[0].url, "/i/api/graphql/oB-5XsHNAbjvARJEc8CZFw/CreateTweet");
  assert.equal(calls[0].opts.headers.Authorization, "Bearer " + EXPECTED_DECODED_BEARER);
  assert.equal(calls[0].opts.headers["X-Csrf-Token"], "test_ct0_token");
  assert.equal(calls[0].opts.headers["X-Twitter-Auth-Type"], "OAuth2Session");
  assert.equal(calls[0].opts.headers["X-Twitter-Active-User"], "yes");
  assert.equal(calls[0].opts.headers["Content-Type"], "application/json");

  const sent = JSON.parse(calls[0].opts.body);
  assert.equal(sent.variables.tweet_text, "Thanks!");
  assert.equal(sent.variables.reply.in_reply_to_tweet_id, "2032858943874281782");
  assert.deepEqual(plain(sent.variables.reply.exclude_reply_user_ids), []);
  assert.equal(sent.features.communities_web_enable_tweet_community_results_fetch, true);

  assert.deepEqual(plain(res), {
    success: true,
    id: "111222333",
    text: "Thanks!",
    url: "https://x.com/alice/status/111222333",
    in_reply_to: "2032858943874281782",
  });
});

test("twitter/reply accepts x.com and twitter.com status URLs as tweet_id", async () => {
  const seen = [];
  const adapter = loadReplyAdapter({
    fetch: async (url, opts) => {
      const body = JSON.parse(opts.body);
      seen.push(body.variables.reply.in_reply_to_tweet_id);
      return okJson(createdTweetPayload());
    },
  });

  await adapter({ tweet_id: "https://x.com/alice/status/12345?s=20", text: "hi" });
  await adapter({ tweet_id: "https://twitter.com/bob/status/67890/photo/1", text: "hi" });
  await adapter({ tweet_id: "https://www.x.com/i/web/status/24680", text: "hi" });
  assert.deepEqual(seen, ["12345", "67890", "24680"]);
});

test("twitter/reply parses nested result.tweet shape", async () => {
  const adapter = loadReplyAdapter({
    fetch: async () => okJson({
      data: {
        create_tweet: {
          tweet_results: {
            result: {
              tweet: {
                rest_id: "444",
                legacy: { full_text: "Nested reply" },
                core: { user_results: { result: { core: { screen_name: "carol" } } } },
              },
            },
          },
        },
      },
    }),
  });
  const res = await adapter({ tweet_id: "123", text: "Nested reply" });
  assert.equal(res.success, true);
  assert.equal(res.id, "444");
  assert.equal(res.url, "https://x.com/carol/status/444");
});

test("twitter/reply prefers a discovered CreateTweet queryId over the fallback", async () => {
  const seen = [];
  const adapter = loadReplyAdapter({
    webpackModules: {
      1: {
        toString() {
          return 'function(e){e.exports={queryId:"DISCOVERED_QID",operationName:"CreateTweet"};}';
        },
      },
    },
    fetch: async (url) => {
      seen.push(url);
      return okJson(createdTweetPayload());
    },
  });
  const res = await adapter({ tweet_id: "123", text: "hi" });
  assert.equal(res.success, true);
  assert.equal(seen[0], "/i/api/graphql/DISCOVERED_QID/CreateTweet");
});

test("twitter/reply rejects missing or whitespace-only arguments without calling fetch", async () => {
  const adapter = loadReplyAdapter();
  assert.match((await adapter({})).error, /Missing argument: tweet_id/);
  assert.match((await adapter({ tweet_id: "   ", text: "hi" })).error, /Missing argument: tweet_id/);
  assert.match((await adapter({ tweet_id: "123" })).error, /Missing argument: text/);
  assert.match((await adapter({ tweet_id: "123", text: "   \t\n " })).error, /Missing argument: text/);
  assert.match((await adapter({ text: "hi" })).error, /Missing argument: tweet_id/);
});

test("twitter/reply rejects malformed tweet_id without calling fetch", async () => {
  const seen = [];
  const adapter = loadReplyAdapter({
    fetch: async (url) => {
      seen.push(url);
      return okJson(createdTweetPayload());
    },
  });
  const badIds = [
    "abc",
    "../../etc/passwd",
    "123&injected=1",
    "https://evil.com/alice/status/123",
    "https://x.com.evil.com/alice/status/123",
    "https://x.com/alice/status/notanumber",
    "https://x.com/alice/status/",
  ];
  for (const tweet_id of badIds) {
    const res = await adapter({ tweet_id, text: "hi" });
    assert.ok(res && typeof res.error === "string", `expected error for ${tweet_id}`);
  }
  assert.equal(seen.length, 0);
});

test("twitter/reply returns a login hint when ct0 cookie is missing", async () => {
  const seen = [];
  const adapter = loadReplyAdapter({
    cookie: "auth_token=abc",
    fetch: async (url) => {
      seen.push(url);
      return okJson(createdTweetPayload());
    },
  });
  const res = await adapter({ tweet_id: "123", text: "hi" });
  assert.equal(res.error, "No ct0 cookie");
  assert.match(res.hint, /x\.com/);
  assert.equal(seen.length, 0);
});

test("twitter/reply surfaces non-2xx responses with detail and safe hints", async () => {
  const fetch403 = loadReplyAdapter({
    fetch: async () => jsonResponse({ errors: [{ message: "nope" }] }, { ok: false, status: 403 }),
  });
  const r403 = await fetch403({ tweet_id: "123", text: "hi" });
  assert.equal(r403.error, "HTTP 403");
  assert.match(r403.hint, /signed in/);
  assert.ok(r403.detail.includes("nope"));
  assert.doesNotMatch(r403.hint, /unauthorized|forbidden|login required|sign in|not logged/i);

  const fetch429 = loadReplyAdapter({
    fetch: async () => jsonResponse({}, { ok: false, status: 429 }),
  });
  const r429 = await fetch429({ tweet_id: "123", text: "hi" });
  assert.equal(r429.error, "HTTP 429");
  assert.match(r429.hint, /rate limited/i);
});

test("twitter/reply marks post-POST network, read, HTML challenge, empty body and invalid JSON failures as ambiguousWrite/non-retrySafe", async () => {
  const net = loadReplyAdapter({
    fetch: async () => {
      throw new Error("socket hang up");
    },
  });
  const rNet = await net({ tweet_id: "123", text: "hi" });
  assert.match(rNet.error, /Network error: socket hang up/);
  assert.match(rNet.hint, /may not have been sent/);
  assert.equal(rNet.retrySafe, false);
  assert.equal(rNet.ambiguousWrite, true);

  const readFail = loadReplyAdapter({
    fetch: async () => ({
      ok: true,
      status: 200,
      text: async () => {
        throw new Error("stream aborted");
      },
    }),
  });
  const rReadFail = await readFail({ tweet_id: "123", text: "hi" });
  assert.match(rReadFail.error, /Failed to read response body/);
  assert.equal(rReadFail.retrySafe, false);
  assert.equal(rReadFail.ambiguousWrite, true);

  const html = loadReplyAdapter({
    fetch: async () => jsonResponse("<html><body>Just a moment...</body></html>", { ok: true, status: 200 }),
  });
  const rHtml = await html({ tweet_id: "123", text: "hi" });
  assert.match(rHtml.error, /HTML response/);
  assert.equal(rHtml.retrySafe, false);
  assert.equal(rHtml.ambiguousWrite, true);

  const empty = loadReplyAdapter({
    fetch: async () => jsonResponse("   ", { ok: true, status: 200 }),
  });
  const rEmpty = await empty({ tweet_id: "123", text: "hi" });
  assert.match(rEmpty.error, /Empty response body/);
  assert.equal(rEmpty.retrySafe, false);
  assert.equal(rEmpty.ambiguousWrite, true);

  const badJson = loadReplyAdapter({
    fetch: async () => jsonResponse("{not-json", { ok: true, status: 200 }),
  });
  const rBadJson = await badJson({ tweet_id: "123", text: "hi" });
  assert.match(rBadJson.error, /Invalid JSON response/);
  assert.equal(rBadJson.retrySafe, false);
  assert.equal(rBadJson.ambiguousWrite, true);
});

test("twitter/reply reports GraphQL errors and missing created tweet payloads as failures", async () => {
  const gqlErr = loadReplyAdapter({
    fetch: async () => okJson({ errors: [{ message: "Tweet not found" }, { code: 144 }] }),
  });
  const rErr = await gqlErr({ tweet_id: "123", text: "hi" });
  assert.match(rErr.error, /CreateTweet failed: Tweet not found; 144/);

  const emptyPayload = loadReplyAdapter({
    fetch: async () => okJson({ data: { create_tweet: { tweet_results: {} } } }),
  });
  const rEmpty = await emptyPayload({ tweet_id: "123", text: "hi" });
  assert.match(rEmpty.error, /missing created tweet/);

  const noId = loadReplyAdapter({
    fetch: async () => okJson({ data: { create_tweet: { tweet_results: { result: { legacy: {} } } } } }),
  });
  assert.match((await noId({ tweet_id: "123", text: "hi" })).error, /missing created tweet id/);
});