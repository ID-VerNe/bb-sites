import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Regression tests for linuxdo/topic.js HTML-to-text parsing.
// Run: node --test test/linuxdo-topic-domparser.test.mjs

const TOPIC_URL = "https://linux.do/t/123.json";

async function loadTopicAdapter(fetchImpl, { domParserImpl, documentImpl } = {}) {
  const [helperSource, source] = await Promise.all([
    readFile(new URL("../linuxdo/_helper.js", import.meta.url), "utf8"),
    readFile(new URL("../linuxdo/topic.js", import.meta.url), "utf8")
  ]);
  const patched = source.replace(
    /async function\s*\(\s*args\s*\)\s*\{/,
    "globalThis.__adapter = async function(args) {"
  );
  const context = vm.createContext({
    fetch: fetchImpl,
    console,
    URL,
    DOMParser: domParserImpl,
    document: documentImpl,
    globalThis: {}
  });
  vm.runInContext(helperSource + "\n" + patched, context, { filename: "linuxdo/topic.js" });
  assert.equal(typeof context.globalThis.__adapter, "function");
  return context.globalThis.__adapter;
}

function jsonResponse(body, ok = true, status = 200) {
  return {
    ok,
    status,
    headers: {
      get: (name) => (name.toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null)
    },
    text: async () => JSON.stringify(body)
  };
}

function makeTopicPayload(posts) {
  return {
    id: 123,
    title: "Test Topic",
    slug: "test-topic",
    fancy_title: "Test Topic",
    posts_count: posts.length,
    reply_count: 0,
    views: 42,
    like_count: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    last_posted_at: "2026-01-01T00:00:00.000Z",
    bumped_at: "2026-01-01T00:00:00.000Z",
    archetype: "regular",
    pinned: false,
    pinned_globally: false,
    visible: true,
    category_id: 1,
    tags: ["test"],
    post_stream: { posts }
  };
}

test("linuxdo/topic.js has valid @meta JSON, compiles cleanly, and does not use innerHTML", async () => {
  const source = await readFile(new URL("../linuxdo/topic.js", import.meta.url), "utf8");
  const metaMatch = source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//);
  assert.ok(metaMatch, "Expected @meta block");
  const meta = JSON.parse(metaMatch[1]);
  assert.equal(meta.name, "linuxdo/topic");
  assert.equal(meta.domain, "linux.do");
  assert.equal(meta.readOnly, true);

  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  const fn = new Function("return (" + body + ")")();
  assert.equal(typeof fn, "function");

  assert.doesNotMatch(source, /\.innerHTML\b/);
});

test("parses post.cooked via inert DOMParser without touching live document", async () => {
  const parseCalls = [];
  const subresourceRequests = [];

  const cookedHtml =
    '<p>Hello   world</p><img src="https://linux.do/inert-marker" alt="" onerror="globalThis.__xss=true">';

  class StubDOMParser {
    parseFromString(html, mimeType) {
      parseCalls.push({ html, mimeType });
      // Strip HTML tags inertly without loading subresources or executing handlers
      const textContent = html.replace(/<[^>]*>/g, " ");
      return { body: { textContent } };
    }
  }

  const forbiddenDocument = {
    createElement() {
      throw new Error("Live document.createElement must not be called during post text extraction");
    }
  };

  const adapter = await loadTopicAdapter(
    async (url) => {
      if (url === TOPIC_URL) {
        return jsonResponse(
          makeTopicPayload([
            {
              id: 1,
              post_number: 1,
              username: "alice",
              name: "Alice",
              created_at: "2026-01-01T00:00:00.000Z",
              updated_at: "2026-01-01T00:00:00.000Z",
              reply_count: 0,
              reads: 10,
              score: 1,
              can_edit: false,
              can_delete: false,
              post_url: "/t/test-topic/123/1",
              cooked: cookedHtml
            }
          ])
        );
      }
      subresourceRequests.push(url);
      throw new Error("Unexpected fetch: " + url);
    },
    { domParserImpl: StubDOMParser, documentImpl: forbiddenDocument }
  );

  const result = await adapter({ id: "123" });

  assert.equal(result.error, undefined);
  assert.equal(result.post_count, 1);
  assert.equal(result.posts[0].text, "Hello world");
  assert.equal(result.posts[0].cooked, cookedHtml);
  assert.equal(result.posts[0].url, "https://linux.do/t/test-topic/123/1");
  assert.equal(parseCalls.length, 1);
  assert.equal(parseCalls[0].html, cookedHtml);
  assert.equal(parseCalls[0].mimeType, "text/html");
  assert.deepEqual(subresourceRequests, []);
});

test("handles empty, missing, non-string cooked values and null doc.body safely", async () => {
  let parseCount = 0;

  class NullBodyDOMParser {
    parseFromString() {
      parseCount += 1;
      return { body: null };
    }
  }

  const adapter = await loadTopicAdapter(
    async (url) => {
      assert.equal(url, TOPIC_URL);
      return jsonResponse(
        makeTopicPayload([
          { id: 1, post_number: 1, username: "u1", cooked: "" },
          { id: 2, post_number: 2, username: "u2", cooked: null },
          { id: 3, post_number: 3, username: "u3", cooked: 42 },
          { id: 4, post_number: 4, username: "u4", cooked: "<p>body is null</p>" }
        ])
      );
    },
    {
      domParserImpl: NullBodyDOMParser,
      documentImpl: {
        createElement() {
          throw new Error("createElement must not be called");
        }
      }
    }
  );

  const result = await adapter({ id: "123" });

  assert.equal(result.error, undefined);
  assert.equal(result.post_count, 4);
  assert.deepEqual(
    Array.from(result.posts, (p) => p.text),
    ["", "", "", ""]
  );
  // Only the non-empty string cooked value should invoke DOMParser
  assert.equal(parseCount, 1);
});
