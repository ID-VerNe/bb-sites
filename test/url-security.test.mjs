import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function collectAdapters(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "test" || entry.name === "fixtures") continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectAdapters(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".js") && !entry.name.startsWith("_")) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function parseMeta(source, relPath) {
  const match = source.match(/\/\*\s*@meta\s*\n([\s\S]*?)\*\//);
  assert.ok(match, `${relPath}: missing /* @meta ... */ block`);
  return JSON.parse(match[1]);
}

function loadAdapter(relPath, { fetchImpl, xhrImpl, cookie = "csrftoken=test-csrf-token" } = {}) {
  const fullPath = join(REPO_ROOT, relPath);
  const source = readFileSync(fullPath, "utf8");
  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  const context = vm.createContext({
    fetch: fetchImpl || (async () => { throw new Error("unexpected fetch"); }),
    XMLHttpRequest: xhrImpl || class UnexpectedXHR {
      open(method, url) {
        throw new Error(`unexpected XMLHttpRequest ${method} ${url}`);
      }
    },
    URL,
    URLSearchParams,
    encodeURIComponent,
    document: { cookie },
    DOMParser: class MockDOMParser {
      parseFromString() {
        return {
          querySelector: () => null,
          querySelectorAll: () => [],
          body: { textContent: "" },
        };
      }
    },
    console,
  });
  const fn = vm.runInContext(`(${body})`, context, { filename: relPath });
  assert.equal(typeof fn, "function", `${relPath}: adapter must evaluate to a function`);
  return fn;
}

test("all adapters have valid @meta JSON, valid regex patterns, and valid JS syntax", () => {
  const adapters = collectAdapters(REPO_ROOT);
  assert.ok(adapters.length > 0, "expected at least one adapter");

  for (const fullPath of adapters) {
    const relPath = relative(REPO_ROOT, fullPath);
    const source = readFileSync(fullPath, "utf8");
    const meta = parseMeta(source, relPath);

    if (meta.args && typeof meta.args === "object") {
      for (const [argName, def] of Object.entries(meta.args)) {
        if (def && typeof def === "object" && def.pattern !== undefined) {
          assert.equal(typeof def.pattern, "string", `${relPath}: args.${argName}.pattern must be a string`);
          assert.doesNotThrow(
            () => new RegExp(def.pattern),
            `${relPath}: args.${argName}.pattern is not a valid RegExp: ${def.pattern}`,
          );
        }
      }
    }

    const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
    assert.doesNotThrow(
      () => new Function("return (" + body + ")"),
      `${relPath}: adapter JS body failed syntax check`,
    );
  }
});

test("lint: no adapter interpolates raw unencoded args.* into request URLs", () => {
  const adapters = collectAdapters(REPO_ROOT);
  const violations = [];

  // Matches raw `args.foo` concatenated into a URL path/query string or template literal
  // (e.g. `'https://.../repos/' + args.repo`, `'/api/' + args.id + '/'`, `` `https://.../${args.repo}` ``,
  // `url += '&after=' + args.after`), while allowing `encodeURIComponent(args.foo)` and `URLSearchParams`.
  const rawConcatUrlRe = /(['"`][^'"`]*(?:https?:\/\/|\/[a-zA-Z0-9_.-]+\/|[?&][a-zA-Z0-9_.-]+=)[^'"`]*['"`]\s*\+\s*args\.[A-Za-z0-9_]+(?!\s*\)))|(\+\s*args\.[A-Za-z0-9_]+\s*\+\s*['"`](?:\/|\?|&|\.))|(`[^`]*(?:https?:\/\/|\/[a-zA-Z0-9_.-]+\/|[?&][a-zA-Z0-9_.-]+=)[^`]*\$\{\s*args\.[A-Za-z0-9_]+\s*\})/;

  // Non-request metadata return properties like `profileUrl: 'https://...' + args.username`
  // or `profile_url: 'https://...' + args.xpt` are not network requests.
  const metadataPropRe = /^\s*(?:profileUrl|profile_url)\s*:/;
  // Already-guarded ternary where numeric branch is checked with /^\d+$/ (e.g. weibo/user.js)
  const guardedNumericQueryRe = /isUid\s*\?\s*'uid='\s*\+\s*args\.id\s*:\s*'screen_name='\s*\+\s*encodeURIComponent\(args\.id\)/;

  for (const fullPath of adapters) {
    const relPath = relative(REPO_ROOT, fullPath);
    const source = readFileSync(fullPath, "utf8");
    const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "");
    const lines = body.split("\n");

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (metadataPropRe.test(line)) continue;
      if (guardedNumericQueryRe.test(line)) continue;
      if (rawConcatUrlRe.test(line)) {
        violations.push(`${relPath}:${i + 1}: ${line.trim()}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found unencoded args.* URL interpolation:\n${violations.join("\n")}`,
  );
});

const NUMERIC_ADAPTERS = [
  { file: "instagram/follow.js", arg: "user_id", validArgs: { user_id: "22326145" }, expectedUrl: "/api/v1/friendships/create/22326145/" },
  { file: "instagram/unfollow.js", arg: "user_id", validArgs: { user_id: "22326145" }, expectedUrl: "/api/v1/friendships/destroy/22326145/" },
  { file: "instagram/like.js", arg: "pk", validArgs: { pk: "3891044838099909701" }, expectedUrl: "/api/v1/web/likes/3891044838099909701/like/" },
  { file: "instagram/comment.js", arg: "pk", validArgs: { pk: "3891044838099909701", text: "nice" }, expectedUrl: "/api/v1/web/comments/3891044838099909701/add/" },
  { file: "instagram/post.js", arg: "pk", validArgs: { pk: "3891044838099909701" }, expectedUrl: "/api/v1/media/3891044838099909701/info/" },
  { file: "instagram/followers.js", arg: "user_id", validArgs: { user_id: "22326145", count: "10" }, expectedUrl: "/api/v1/friendships/22326145/followers/?count=10" },
  { file: "instagram/following.js", arg: "user_id", validArgs: { user_id: "22326145", count: "10" }, expectedUrl: "/api/v1/friendships/22326145/following/?count=10" },
  { file: "instagram/comments.js", arg: "pk", validArgs: { pk: "3891044838099909701" }, expectedUrl: "/api/v1/media/3891044838099909701/comments/?can_support_threading=true&permalink_enabled=false" },
  { file: "weibo/user_posts.js", arg: "uid", validArgs: { uid: "1654184992", page: "2", feature: "1" }, expectedUrl: "/ajax/statuses/mymblog?uid=1654184992&page=2&feature=1" },
  { file: "weibo/comments.js", arg: "id", validArgs: { id: "5274888946583083", max_id: "999" }, expectedUrl: "/ajax/statuses/buildComments?flow=0&is_reload=1&id=5274888946583083&is_show_bulletin=2&is_mix=0&count=20&max_id=999" },
  { file: "m_weibo/user.js", arg: "uid", validArgs: { uid: "1654184992" }, expectedUrl: "/api/container/getIndex?containerid=1005051654184992" },
  { file: "m_weibo/user_posts.js", arg: "uid", validArgs: { uid: "1654184992", page: "3" }, expectedUrl: "/api/container/getIndex?containerid=1076031654184992&page=3" },
  { file: "m_weibo/comments.js", arg: "id", validArgs: { id: "5274888946583083", max_id: "888" }, expectedUrl: "/comments/hotflow?id=5274888946583083&mid=5274888946583083&max_id_type=0&max_id=888" },
  { file: "v2ex/topic.js", arg: "id", validArgs: { id: "1024" }, expectedUrl: "https://www.v2ex.com/api/topics/show.json?id=1024" },
];

for (const spec of NUMERIC_ADAPTERS) {
  test(`${spec.file}: rejects traversal payloads without network calls and accepts valid numeric ID`, async () => {
    const meta = parseMeta(readFileSync(join(REPO_ROOT, spec.file), "utf8"), spec.file);
    assert.equal(meta.args[spec.arg]?.pattern, "^\\d+$");

    const seen = [];
    const adapter = loadAdapter(spec.file, {
      fetchImpl: async (url) => {
        seen.push(url);
        const body = spec.file === "weibo/comments.js"
          ? { ok: 1, data: [] }
          : { ok: 1, status: "ok", items: [{}], data: { list: [], data: [], userInfo: { id: 1 } } };
        return { ok: true, status: 200, json: async () => body, text: async () => "{}" };
      },
    });

    for (const bad of ["../../../../test-marker#", "123&injected=1", "123/../../x", "../123"]) {
      const res = await adapter({ ...spec.validArgs, [spec.arg]: bad });
      assert.ok(res && typeof res.error === "string", `${spec.file}: expected error for ${bad}`);
      assert.equal(seen.length, 0, `${spec.file}: must not call fetch for ${bad}`);
    }

    await adapter(spec.validArgs);
    assert.equal(seen[0], spec.expectedUrl);
  });
}

test("weibo/comments.js and m_weibo/comments.js reject invalid max_id without network calls", async () => {
  for (const file of ["weibo/comments.js", "m_weibo/comments.js"]) {
    const seen = [];
    const adapter = loadAdapter(file, {
      fetchImpl: async (url) => {
        seen.push(url);
        return { ok: true, status: 200, json: async () => ({ ok: 1, data: [] }) };
      },
    });
    const res = await adapter({ id: "5274888946583083", max_id: "123&injected=1" });
    assert.ok(res && typeof res.error === "string");
    assert.equal(seen.length, 0);
  }
});

const GITHUB_XHR_ADAPTERS = [
  { file: "github/issue-create.js", validArgs: { repo: "ID-VerNe/bb-sites", title: "t" }, expectedMethod: "POST", expectedUrl: "https://api.github.com/repos/ID-VerNe/bb-sites/issues" },
  { file: "github/pr-create.js", validArgs: { repo: "ID-VerNe/bb-sites", title: "t", head: "b" }, expectedMethod: "POST", expectedUrl: "https://api.github.com/repos/ID-VerNe/bb-sites/pulls" },
  { file: "github/fork.js", validArgs: { repo: "ID-VerNe/bb-sites" }, expectedMethod: "POST", expectedUrl: "https://api.github.com/repos/ID-VerNe/bb-sites/forks" },
  { file: "github/issues.js", validArgs: { repo: "ID-VerNe/bb-browser", state: "closed" }, expectedMethod: "GET", expectedUrl: "https://api.github.com/repos/ID-VerNe/bb-browser/issues?state=closed&per_page=30" },
];

for (const spec of GITHUB_XHR_ADAPTERS) {
  test(`${spec.file}: rejects traversal repo slugs without XHR and accepts valid owner/repo`, async () => {
    const meta = parseMeta(readFileSync(join(REPO_ROOT, spec.file), "utf8"), spec.file);
    const re = new RegExp(meta.args.repo.pattern);

    const calls = [];
    class MockXHR {
      open(method, url) {
        calls.push({ method, url });
      }
      setRequestHeader() {}
      send() {
        this.status = 200;
        this.responseText = spec.file === "github/issues.js" ? "[]" : "{}";
        if (this.onload) this.onload();
      }
    }
    const adapter = loadAdapter(spec.file, { xhrImpl: MockXHR });

    for (const bad of ["owner/repo/../../other#", "owner/..", "../repo", "./repo", "owner/.", "owner/repo?x=1", "noslash"]) {
      assert.equal(re.test(bad), false, `${spec.file}: @meta pattern should reject ${bad}`);
      const res = await adapter({ ...spec.validArgs, repo: bad });
      assert.ok(res && typeof res.error === "string", `${spec.file}: expected error for ${bad}`);
      assert.equal(calls.length, 0, `${spec.file}: must not open XHR for ${bad}`);
    }

    assert.equal(re.test(spec.validArgs.repo), true);
    await adapter(spec.validArgs);
    assert.deepEqual(calls, [{ method: spec.expectedMethod, url: spec.expectedUrl }]);
  });
}

test("github/issues.js rejects invalid state without XHR", async () => {
  const calls = [];
  class MockXHR {
    open(method, url) { calls.push({ method, url }); }
    setRequestHeader() {}
    send() { this.status = 200; this.responseText = "[]"; if (this.onload) this.onload(); }
  }
  const adapter = loadAdapter("github/issues.js", { xhrImpl: MockXHR });
  const res = await adapter({ repo: "ID-VerNe/bb-browser", state: "open&per_page=100" });
  assert.ok(res && typeof res.error === "string");
  assert.equal(calls.length, 0);
});

test("github/repo.js rejects traversal repo slugs without fetch and accepts valid owner/repo", async () => {
  const seen = [];
  const adapter = loadAdapter("github/repo.js", {
    fetchImpl: async (url) => {
      seen.push(url);
      return { ok: true, status: 200, text: async () => "<html></html>" };
    },
  });
  for (const bad of ["owner/repo/../../other#", "owner/..", "../repo", "owner/repo?x=1"]) {
    const res = await adapter({ repo: bad });
    assert.ok(res && typeof res.error === "string");
    assert.equal(seen.length, 0);
  }
  await adapter({ repo: "ID-VerNe/bb-browser" });
  assert.deepEqual(seen, ["https://github.com/ID-VerNe/bb-browser"]);
});

test("reddit/search.js validates subreddit/sort/time/after and encodes query via URLSearchParams", async () => {
  const seen = [];
  const adapter = loadAdapter("reddit/search.js", {
    fetchImpl: async (url) => {
      seen.push(url);
      return { ok: true, status: 200, json: async () => ({ data: { children: [], after: null } }) };
    },
  });

  for (const badArgs of [
    { query: "test", subreddit: "../secret#" },
    { query: "test", sort: "top&injected=1" },
    { query: "test", time: "week#frag" },
    { query: "test", after: "t3_abc&evil=1" },
  ]) {
    const res = await adapter(badArgs);
    assert.ok(res && typeof res.error === "string");
    assert.equal(seen.length, 0);
  }

  await adapter({ query: "claude code", subreddit: "programming", sort: "top", time: "week", count: "10", after: "t3_abc123" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0], "/r/programming/search.json?restrict_sr=on&q=claude+code&sort=top&t=week&limit=10&raw_json=1&after=t3_abc123");
});

test("xiaoyuzhoufm/podcast.js and xiaoyuzhoufm/episode.js reject traversal IDs and accept hex IDs", async () => {
  const podcastSeen = [];
  const podcastAdapter = loadAdapter("xiaoyuzhoufm/podcast.js", {
    fetchImpl: async (url) => {
      podcastSeen.push(url);
      return { ok: false, status: 404, text: async () => "" };
    },
  });
  for (const bad of ["../../../../test-marker#", "626b46ea/../../x", "xyz123"]) {
    const res = await podcastAdapter({ pid: bad });
    assert.ok(res && typeof res.error === "string");
    assert.equal(podcastSeen.length, 0);
  }
  await podcastAdapter({ pid: "626b46ea9cbbf0451cf5a962" });
  assert.deepEqual(podcastSeen, ["https://www.xiaoyuzhoufm.com/podcast/626b46ea9cbbf0451cf5a962"]);

  const episodeSeen = [];
  const episodeAdapter = loadAdapter("xiaoyuzhoufm/episode.js", {
    fetchImpl: async (url) => {
      episodeSeen.push(url);
      if (url === "https://www.xiaoyuzhoufm.com/") {
        return { ok: true, status: 200, text: async () => '{"buildId":"build123"}' };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  for (const bad of ["../../../../test-marker#", "69ba2e32&x=1", "not-hex"]) {
    const res = await episodeAdapter({ eid: bad });
    assert.ok(res && typeof res.error === "string");
    assert.equal(episodeSeen.length, 0);
  }
  await episodeAdapter({ eid: "69ba2e32f8b8079bfaef73e5" });
  assert.deepEqual(episodeSeen, [
    "https://www.xiaoyuzhoufm.com/",
    "https://www.xiaoyuzhoufm.com/_next/data/build123/episode/69ba2e32f8b8079bfaef73e5.json?id=69ba2e32f8b8079bfaef73e5",
  ]);
});
