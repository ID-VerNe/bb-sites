import test from "node:test";
import assert from "node:assert/strict";
import { loadAdapter, plain } from "../scripts/vm-test-harness.mjs";

function makeMetaChunk(name, slug) {
  return `\\"actorName\\":\\"${name}\\",\\"postSlugUrl\\":\\"${slug}\\"`;
}

function makeFormatABlock(line1, line2) {
  return `\\"textProps\\":{\\"className\\":\\"text-attr\\",\\"children\\":[null,\\"${line1}\\"],[\\"$\\",\\"br\\",null,{}],\\"${line2}\\"]}`;
}

function makeFormatBLineClampBlock(text) {
  return `\\"textProps\\":{\\"children\\":[\\"${text}\\"], \\"lineClamp\\":3}`;
}

function makeFormatBAltBlock(text) {
  return `\\"textProps\\":{\\"children\\":[\\"${text}\\"]}`;
}

function createHtmlFetch(html) {
  return async () => ({
    ok: true,
    status: 200,
    text: async () => html,
  });
}

test("linkedin/search extracts Format A, Format B with/without lineClamp, deduplicates, and caps at count", async () => {
  const htmlParts = [
    makeMetaChunk("Alice", "https://www.linkedin.com/posts/alice-1"),
    makeMetaChunk("Bob", "https://www.linkedin.com/posts/bob-2"),
    makeMetaChunk("Carol", "https://www.linkedin.com/posts/carol-3"),
    makeMetaChunk("Dave", "https://www.linkedin.com/posts/dave-4"),
    makeFormatABlock("First paragraph from Alice in Format A", "Second line after break"),
    // Duplicate of Alice's text should be skipped
    makeFormatABlock("First paragraph from Alice in Format A", "Second line after break"),
    // Short Format B (21-49 chars) with lineClamp — now matched directly by fixed directRe
    makeFormatBLineClampBlock("Short Format B post with lineClamp!"),
    // Long Format B (>= 50 chars) without lineClamp — matched by altRe
    makeFormatBAltBlock("Long Format B post without lineClamp that definitely exceeds fifty characters in length\\\\nSecond line"),
    makeFormatBLineClampBlock("Fourth post that should be skipped when count=3"),
  ];
  const pad = " ".repeat(15050);
  const html = htmlParts.join(pad);

  const adapter = await loadAdapter("linkedin/search.js", {
    fetch: createHtmlFetch(html),
    globals: { document: { cookie: 'JSESSIONID="ajax:123456"' } },
  });

  const result = plain(await adapter({ query: "AI agent", count: "3" }));
  assert.equal(result.query, "AI agent");
  assert.equal(result.count, 3);
  assert.equal(result.posts.length, 3);
  assert.equal(result.posts[0].author, "Alice");
  assert.equal(result.posts[0].text, "First paragraph from Alice in Format A\nSecond line after break");
  assert.equal(result.posts[1].author, "Bob");
  assert.equal(result.posts[1].text, "Short Format B post with lineClamp!");
  assert.equal(result.posts[2].author, "Carol");
  assert.match(result.posts[2].text, /Long Format B post without lineClamp/);
  assert.ok(result.posts[2].text.includes("\nSecond line"));
});

test("linkedin/search falls back to authors when metadata exists but text extraction yields none", async () => {
  const html = [
    makeMetaChunk("ImageOnly1", "https://www.linkedin.com/posts/img-1"),
    makeMetaChunk("ImageOnly2", "https://www.linkedin.com/posts/img-2"),
  ].join(" ");

  const adapter = await loadAdapter("linkedin/search.js", {
    fetch: createHtmlFetch(html),
    globals: { document: { cookie: 'JSESSIONID="ajax:123456"' } },
  });

  const result = plain(await adapter({ query: "design", count: "1" }));
  assert.equal(result.count, 1);
  assert.deepEqual(result.posts, [
    {
      author: "ImageOnly1",
      url: "https://www.linkedin.com/posts/img-1",
      text: "(text extraction failed)",
    },
  ]);
});

test("linkedin/search returns No posts found when HTML has no metadata", async () => {
  const adapter = await loadAdapter("linkedin/search.js", {
    fetch: createHtmlFetch("<html><body>empty</body></html>"),
    globals: { document: { cookie: 'JSESSIONID="ajax:123456"' } },
  });

  const result = plain(await adapter({ query: "nothing" }));
  assert.equal(result.error, "No posts found");
  assert.match(result.hint, /Fetched \d+ bytes/);
});
