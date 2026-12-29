import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Unit & regression tests for O(N) Reddit comment tree traversal (reddit/thread.js)
// and O(1) Map ancestor chain resolution (reddit/context.js).
// Run: node --test test/reddit-comment-tree.test.mjs

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function stripMeta(source) {
  return source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
}

async function loadRedditAdapter(filename, fetchImpl) {
  const source = await readFile(new URL("../reddit/" + filename, import.meta.url), "utf8");
  const body = stripMeta(source);
  const context = vm.createContext({
    fetch: fetchImpl,
    URL,
    URLSearchParams,
    Map,
    Set,
    Array,
    Object,
    Number,
    Math,
    console
  });
  return vm.runInContext("(" + body + ")", context, { filename: "reddit/" + filename });
}

function makeCommentNode(id, parentId, replies = [], extra = {}) {
  return {
    kind: "t1",
    data: {
      name: id,
      parent_id: parentId,
      author: "author_" + id,
      score: 10,
      body: "body_" + id,
      permalink: "/r/test/comments/p1/slug/" + id.replace(/^t1_/, "") + "/",
      replies: replies.length > 0 ? { data: { children: replies } } : "",
      ...extra
    }
  };
}

function makeMoreNode(ids) {
  return { kind: "more", data: { children: ids } };
}

test("reddit/thread.js avoids Array.concat, preserves exact DFS order and pagination stats, and stops allocating past limit", async () => {
  const src = await readFile(new URL("../reddit/thread.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.concat\s*\(/, "reddit/thread.js must not use quadratic Array.concat");

  let excessBodyReads = 0;
  const deepChild = makeCommentNode("t1_c1_1_1", "t1_c1_1", [
    makeCommentNode("t1_c1_1_1_1", "t1_c1_1_1")
  ]);
  const c1_1 = makeCommentNode("t1_c1_1", "t1_c1", [deepChild, makeMoreNode(["m1", "m2"])]);
  const c1 = makeCommentNode("t1_c1", "t3_p1", [c1_1]);

  // c2 and c3 will be past limit=2 when depthLimit=2
  const c2 = {
    kind: "t1",
    data: {
      name: "t1_c2",
      parent_id: "t3_p1",
      author: "a2",
      score: 5,
      get body() {
        excessBodyReads++;
        return "body_c2";
      },
      permalink: "/r/test/comments/p1/slug/c2/",
      replies: {
        data: {
          children: [
            {
              kind: "t1",
              data: {
                name: "t1_c2_1",
                parent_id: "t1_c2",
                author: "a21",
                score: 3,
                get body() {
                  excessBodyReads++;
                  return "body_c2_1";
                },
                permalink: "/r/test/comments/p1/slug/c2_1/",
                replies: ""
              }
            },
            makeMoreNode(["m3"])
          ]
        }
      }
    }
  };

  const payload = [
    { data: { children: [{ data: { name: "t3_p1", title: "Post 1", author: "op", subreddit_name_prefixed: "r/test", score: 42, num_comments: 10, selftext: "", url: "https://www.reddit.com/r/test/comments/p1/", created_utc: 1700000000 } }] } },
    { data: { children: [c1, c2] } }
  ];

  const adapter = await loadRedditAdapter("thread.js", async () => ({
    ok: true,
    status: 200,
    json: async () => payload
  }));

  const res = plain(await adapter({ url: "https://www.reddit.com/r/test/comments/p1/", depth: "2", count: "2" }));
  assert.equal(res.data.comments_total, 2);
  assert.deepEqual(res.data.comments.map((c) => [c.id, c.depth]), [
    ["t1_c1", 0],
    ["t1_c1_1", 1]
  ]);
  // t1_c1_1_1 (depth 2), t1_c2 (depth 0), t1_c2_1 (depth 1) are truncated by limit (3 total)
  // t1_c1_1_1 has 1 reply truncated by depthLimit=2
  // more placeholders: 2 under t1_c1_1 + 1 under t1_c2 = 3
  const pagination = res.__pinix_site_result.metadata.pagination;
  assert.equal(pagination.comments_returned, 2);
  assert.equal(pagination.limit_truncated, 3);
  assert.equal(pagination.depth_truncated, 1);
  assert.equal(pagination.more_children_omitted, 3);
  assert.equal(res.__pinix_site_result.metadata.completeness, "partial");
  assert.equal(res.__pinix_site_result.metadata.reason, "comments_omitted");
  assert.equal(excessBodyReads, 0, "Must not allocate comment objects past limit");
});

test("reddit/context.js uses Map lookup, builds exact root-to-target chain, and guards missing targets and cycles", async () => {
  const src = await readFile(new URL("../reddit/context.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.concat\s*\(/, "reddit/context.js must not use quadratic Array.concat");
  assert.doesNotMatch(src, /\.unshift\s*\(/, "reddit/context.js must use push + reverse instead of unshift");

  const leaf = makeCommentNode("t1_leaf", "t1_mid");
  const mid = makeCommentNode("t1_mid", "t1_root", [leaf]);
  const root = makeCommentNode("t1_root", "t3_p1", [mid]);
  const payload = [
    { data: { children: [{ data: { name: "t3_p1", title: "Post 1", author: "op", permalink: "/r/test/comments/p1/" } }] } },
    { data: { children: [root] } }
  ];

  const adapter = await loadRedditAdapter("context.js", async () => ({
    ok: true,
    status: 200,
    json: async () => payload
  }));

  // 1. Valid ancestor chain order: root -> mid -> leaf
  const okRes = plain(await adapter({ url: "https://www.reddit.com/r/test/comments/p1/comment/leaf/" }));
  assert.equal(okRes.post.id, "t3_p1");
  assert.equal(okRes.target_comment.id, "t1_leaf");
  assert.deepEqual(
    okRes.ancestor_chain.map((c) => [c.id, c.depth]),
    [
      ["t1_root", 0],
      ["t1_mid", 1],
      ["t1_leaf", 2]
    ]
  );

  // 2. Missing target returns exact error
  const missRes = plain(await adapter({ url: "https://www.reddit.com/r/test/comments/p1/comment/doesnotexist/" }));
  assert.equal(missRes.error, "Comment t1_doesnotexist not found");

  // 3. Malformed self-reference / cycle terminates safely
  const cyclePayload = [
    { data: { children: [{ data: { name: "t3_p1", title: "Post 1", author: "op", permalink: "/r/test/comments/p1/" } }] } },
    {
      data: {
        children: [
          makeCommentNode("t1_cyc1", "t1_cyc2", [makeCommentNode("t1_cyc2", "t1_cyc1")])
        ]
      }
    }
  ];
  const cycleAdapter = await loadRedditAdapter("context.js", async () => ({
    ok: true,
    status: 200,
    json: async () => cyclePayload
  }));
  const cycRes = plain(await cycleAdapter({ url: "https://www.reddit.com/r/test/comments/p1/comment/cyc2/" }));
  assert.deepEqual(
    cycRes.ancestor_chain.map((c) => c.id),
    ["t1_cyc1", "t1_cyc2"]
  );
});
