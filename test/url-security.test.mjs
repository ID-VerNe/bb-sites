import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { HELPER_FILENAME } from "../scripts/adapter-validation.mjs";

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
  const helperPath = join(dirname(fullPath), HELPER_FILENAME);
  const helperSource = existsSync(helperPath) ? readFileSync(helperPath, "utf8") + "\n" : "";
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
    document: { cookie, querySelector: () => null },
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
  if (helperSource) {
    vm.runInContext(helperSource, context, { filename: join(dirname(relPath), HELPER_FILENAME) });
  }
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

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSanitizedRhs(rhs) {
  const trimmed = rhs.trim();
  if (/^(?:encodeURIComponent|parseInt|parseFloat|Number|Boolean)\s*\(/.test(trimmed)) return true;
  if (/^Math\.(?:min|max|floor|ceil|round)\s*\(/.test(trimmed)) return true;
  if (/^new\s+URLSearchParams\s*\(/.test(trimmed)) return true;
  if (/^!!/.test(trimmed)) return true;
  // Boolean regex tests (e.g. `const isUid = /^\d+$/.test(args.id)`)
  if (/\.test\s*\(/.test(trimmed)) return true;
  // Numeric clamping or parsing expressions like `Number.isFinite(...) ? ... : 10`
  if (/\b(?:parseInt|parseFloat|Number\.isFinite)\s*\(/.test(trimmed)) return true;
  // Constant map lookup (e.g. `genreMap[genre]` or `MAP[args.foo] || 'default'`)
  if (/^[A-Za-z_$][A-Za-z0-9_$]*\s*\[[^\]]+\]\s*(?:(?:\|\||\?\?)\s*['"`0-9].*)?$/.test(trimmed)) return true;
  // Explicit allowlist check (e.g. `["daily", "weekly"].includes(args.period) ? args.period : "daily"`)
  if (/\[[^\]]+\]\.includes\s*\(/.test(trimmed)) return true;
  // Ternary returning only string/number literals
  if (/\?\s*['"`][^'"`]*['"`]\s*:\s*['"`][^'"`]*['"`]/.test(trimmed)) return true;
  return false;
}

/**
 * Scan an adapter source for raw, unencoded interpolation of `args.*` or local
 * variables derived from `args` into request URLs.
 */
export function findUnsafeUrlInterpolations(source, relPath = "adapter.js") {
  const violations = [];
  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "");
  const lines = body.split("\n");

  const taintedVars = new Set();

  // Non-request metadata return properties like `profileUrl: 'https://...' + args.username`
  const metadataPropRe = /^\s*(?:profileUrl|profile_url|channelUrl|url|permalink|hn_url)\s*:/;
  // Non-request error/hint messages, substring checks, and JSON request bodies
  const nonRequestUrlRe = /\b(?:location\.pathname\s*===|currentUrl\.includes\s*\(|result\.hint\s*=|body\s*:\s*JSON\.stringify\s*\()/;
  // Already-guarded ternary where numeric branch is checked with /^\d+$/ (e.g. weibo/user.js)
  const guardedNumericQueryRe = /isUid\s*\?\s*'uid='\s*\+\s*args\.id\s*:\s*'screen_name='\s*\+\s*encodeURIComponent\(args\.id\)/;

  const makeUrlInterpRegex = (exprPattern) =>
    new RegExp(
      `(['"\`][^'"\`]*(?:https?:\\/\\/|\\/[a-zA-Z0-9_.-]+\\/|[?&][a-zA-Z0-9_.-]+=)[^'"\`]*['"\`]\\s*\\+\\s*${exprPattern})` +
        `|(\\+\\s*${exprPattern}\\s*\\+\\s*['"\`](?:\\/|\\?|&|\\.))` +
        `|(\`[^\`]*(?:https?:\\/\\/|\\/[a-zA-Z0-9_.-]+\\/|[?&][a-zA-Z0-9_.-]+=)[^\`]*\\$\\{\\s*${exprPattern}\\s*\\})`,
    );

  const rawArgsUrlRe = makeUrlInterpRegex("args\\.[A-Za-z0-9_]+");

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.replace(/(^|\s)\/\/.*$/, "");
    if (!line.trim()) continue;

    // 1. Track destructuring from `args`: `const { id, count: c = 10 } = args`
    const destructMatch = line.match(/\b(?:const|let|var)\s*\{([^}]+)\}\s*=\s*args\b/);
    if (destructMatch) {
      for (const part of destructMatch[1].split(",")) {
        const cleaned = part.split("=")[0].trim();
        const aliasParts = cleaned.split(":");
        const varName = (aliasParts[1] || aliasParts[0] || "").trim();
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(varName)) {
          taintedVars.add(varName);
        }
      }
    }

    // 2. Track direct declarations/assignments from `args.*` or existing tainted variables
    const assignMatch = line.match(
      /^\s*(?:(?:const|let|var)\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*=(?!=)\s*(.+?);?\s*$/,
    );
    if (assignMatch) {
      const lhs = assignMatch[1];
      let rhs = assignMatch[2];
      // Peek ahead for multiline ternary assignments (e.g. `const path = args.sub\n ? ... : ...`)
      if (!line.trim().endsWith(";") && i + 1 < lines.length && /^\s*\?/.test(lines[i + 1])) {
        rhs = `${rhs} ${lines[i + 1].trim()}`;
        if (i + 2 < lines.length && /^\s*:/.test(lines[i + 2])) {
          rhs = `${rhs} ${lines[i + 2].trim()}`;
        }
      }
      // For ternary expressions `cond ? a : b`, only the result branches (`a : b`) carry value taint.
      const ternaryIdx = rhs.indexOf("?");
      const valueRhs = ternaryIdx !== -1 && rhs.includes(":") ? rhs.slice(ternaryIdx + 1) : rhs;
      // Ignore network responses (`await fetch(...)`) and remove `encodeURIComponent(...)` calls
      // before checking whether raw `args` or tainted variables flow into `lhs`.
      const rhsUnencoded = valueRhs.replace(/\bencodeURIComponent\s*\([^)]*\)/g, "");
      const isFetchCall = /\bawait\s+fetch\s*\(/.test(rhs);
      const referencesArgs = !isFetchCall && /\bargs(?:\.[A-Za-z0-9_]+|\b)/.test(rhsUnencoded);
      let referencesTainted = false;
      if (!isFetchCall) {
        for (const v of taintedVars) {
          if (new RegExp(`\\b${escapeRegex(v)}\\b`).test(rhsUnencoded)) {
            referencesTainted = true;
            break;
          }
        }
      }
      if (referencesArgs || referencesTainted) {
        if (isSanitizedRhs(rhs)) {
          taintedVars.delete(lhs);
        } else {
          taintedVars.add(lhs);
        }
      }
    }

    // 3. Recognize explicit anchored regex or allowlist guards that return early on mismatch
    for (const v of [...taintedVars]) {
      const escaped = escapeRegex(v);
      const anchoredGuardRe = new RegExp(
        `if\\s*\\([^)]*!\\/\\^[^/]+\\$\\/(?:i)?\\.test\\(\\s*${escaped}\\s*\\)[^)]*\\)\\s*(?:\\{[^}]*)?return\\b`,
      );
      const allowlistGuardRe = new RegExp(
        `if\\s*\\(\\s*${escaped}\\s*!==\\s*['"][^'"]+['"]\\s*&&\\s*${escaped}\\s*!==\\s*['"][^'"]+['"]\\s*\\)`,
      );
      if (anchoredGuardRe.test(line) || allowlistGuardRe.test(line)) {
        taintedVars.delete(v);
      }
    }

    if (metadataPropRe.test(line)) continue;
    if (guardedNumericQueryRe.test(line)) continue;
    if (nonRequestUrlRe.test(line)) continue;

    // Remove `encodeURIComponent(...)` calls before checking for raw URL interpolation
    // so expressions like `encodeURIComponent('100103type=1&q=' + query)` are allowed.
    const lineWithoutEncoded = line.replace(/\bencodeURIComponent\s*\([^)]*\)/g, "''");

    // 4. Check direct `args.*` interpolation
    if (rawArgsUrlRe.test(lineWithoutEncoded)) {
      violations.push(`${relPath}:${i + 1}: ${rawLine.trim()}`);
      continue;
    }

    // 5. Check tainted local variable interpolation
    if (taintedVars.size > 0) {
      const varAlts = [...taintedVars].map(escapeRegex).join("|");
      const taintedUrlRe = makeUrlInterpRegex(`(?:${varAlts})\\b`);
      if (taintedUrlRe.test(lineWithoutEncoded)) {
        violations.push(`${relPath}:${i + 1}: ${rawLine.trim()}`);
      }
    }
  }

  return violations;
}

test("lint: no adapter interpolates raw unencoded args.* or args-derived local variables into request URLs", () => {
  const adapters = collectAdapters(REPO_ROOT);
  const violations = [];

  for (const fullPath of adapters) {
    const relPath = relative(REPO_ROOT, fullPath);
    const source = readFileSync(fullPath, "utf8");
    violations.push(...findUnsafeUrlInterpolations(source, relPath));
  }

  assert.deepEqual(
    violations,
    [],
    `Found unencoded args.* or local-variable URL interpolation:\n${violations.join("\n")}`,
  );
});

test("lint detector catches unencoded local variables copied or destructured from args", () => {
  const rawCopy = `async function(args) {
    const id = args.id;
    const resp = await fetch('https://example.com/api/' + id + '/details');
    return resp.json();
  }`;
  assert.ok(
    findUnsafeUrlInterpolations(rawCopy, "demo/raw-copy.js").length > 0,
    "expected raw local variable concatenation to fail lint",
  );

  const rawTemplate = `async function(args) {
    const q = String(args.query).trim();
    const resp = await fetch(\`https://example.com/search?q=\${q}\`);
    return resp.json();
  }`;
  assert.ok(
    findUnsafeUrlInterpolations(rawTemplate, "demo/raw-template.js").length > 0,
    "expected raw local variable template interpolation to fail lint",
  );

  const rawDestructure = `async function(args) {
    const { uid } = args;
    const resp = await fetch('/api/user?uid=' + uid);
    return resp.json();
  }`;
  assert.ok(
    findUnsafeUrlInterpolations(rawDestructure, "demo/raw-destructure.js").length > 0,
    "expected destructured local variable interpolation to fail lint",
  );

  const safeEncoded = `async function(args) {
    const id = String(args.id).trim();
    const params = new URLSearchParams({ q: args.query });
    const resp = await fetch('https://example.com/api/' + encodeURIComponent(id) + '?' + params.toString());
    return resp.json();
  }`;
  assert.deepEqual(findUnsafeUrlInterpolations(safeEncoded, "demo/safe.js"), []);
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

test("reddit/thread.js rejects protocol-relative, non-Reddit, and traversal URLs without fetch and accepts valid post URLs", async () => {
  const seen = [];
  const adapter = loadAdapter("reddit/thread.js", {
    fetchImpl: async (url) => {
      seen.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => [
          { data: { children: [{ data: { name: "t3_1rrisqn", title: "T", author: "a", subreddit_name_prefixed: "r/LocalLLaMA", score: 1, num_comments: 0, selftext: "", url: "", created_utc: 1 } }] } },
          { data: { children: [] } },
        ],
      };
    },
  });

  for (const bad of [
    "//example.invalid/canary-marker",
    "/api/v1/canary",
    "https://example.invalid/r/LocalLLaMA/comments/1rrisqn/slug/",
    "https://evilreddit.com/r/LocalLLaMA/comments/1rrisqn/slug/",
    "https://www.reddit.com/r/../comments/1rrisqn/",
    "https://www.reddit.com/r/LocalLLaMA/comments/../../canary/",
    "javascript:alert(1)",
  ]) {
    const res = await adapter({ url: bad });
    assert.ok(res && typeof res.error === "string", `reddit/thread.js: expected error for ${bad}`);
    assert.equal(seen.length, 0, `reddit/thread.js: must not call fetch for ${bad}`);
  }

  await adapter({ url: "https://www.reddit.com/r/LocalLLaMA/comments/1rrisqn/some-slug/?utm_source=x#frag", count: "10", depth: "2" });
  assert.equal(seen[0], "/r/LocalLLaMA/comments/1rrisqn/.json?limit=10&depth=2&raw_json=1");

  await adapter({ url: "/r/LocalLLaMA/comments/1rrisqn/slug/" });
  assert.equal(seen[1], "/r/LocalLLaMA/comments/1rrisqn/.json?limit=500&depth=10&raw_json=1");
});

test("reddit/context.js rejects protocol-relative, non-Reddit, and traversal URLs without fetch and accepts valid comment URLs and fullnames", async () => {
  const seen = [];
  const adapter = loadAdapter("reddit/context.js", {
    fetchImpl: async (url) => {
      seen.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => [
          { data: { children: [{ data: { name: "t3_1rso48p", title: "T", author: "a", permalink: "/r/LocalLLaMA/comments/1rso48p/slug/" } }] } },
          { data: { children: [{ kind: "t1", data: { name: "t1_oa8domi", parent_id: "t3_1rso48p", author: "b", score: 1, body: "hi" } }] } },
        ],
      };
    },
  });

  for (const badArgs of [
    { url: "//example.invalid/r/LocalLLaMA/comments/1rso48p/comment/oa8domi/" },
    { url: "https://example.invalid/r/LocalLLaMA/comments/1rso48p/comment/oa8domi/" },
    { url: "/r/../comments/1rso48p/comment/oa8domi/" },
    { url: "/r/LocalLLaMA/comments/../comment/oa8domi/" },
    { url: "t1_oa8domi", post: "//example.invalid/r/LocalLLaMA/comments/1rso48p/" },
    { url: "t1_oa8domi", post: "https://example.invalid/r/LocalLLaMA/comments/1rso48p/" },
    { url: "t1_oa8domi", post: "/r/../comments/1rso48p/" },
  ]) {
    const res = await adapter(badArgs);
    assert.ok(res && typeof res.error === "string", `reddit/context.js: expected error for ${JSON.stringify(badArgs)}`);
    assert.equal(seen.length, 0, `reddit/context.js: must not call fetch for ${JSON.stringify(badArgs)}`);
  }

  await adapter({ url: "https://www.reddit.com/r/LocalLLaMA/comments/1rso48p/comment/oa8domi/?context=3" });
  assert.equal(seen[0], "/r/LocalLLaMA/comments/1rso48p/_/oa8domi/.json?context=10&raw_json=1");

  await adapter({ url: "https://old.reddit.com/r/LocalLLaMA/comments/1rso48p/some_slug/oa8domi/" });
  assert.equal(seen[1], "/r/LocalLLaMA/comments/1rso48p/_/oa8domi/.json?context=10&raw_json=1");

  await adapter({ url: "t1_oa8domi", post: "t3_1rso48p" });
  assert.equal(seen[2], "/comments/1rso48p/_/oa8domi/.json?context=10&raw_json=1");
});

test("reddit/hot.js and reddit/posts.js enforce slug patterns and reject traversal without fetch", async () => {
  const hotMeta = parseMeta(readFileSync(join(REPO_ROOT, "reddit/hot.js"), "utf8"), "reddit/hot.js");
  const hotRe = new RegExp(hotMeta.args.subreddit.pattern);
  const hotSeen = [];
  const hotAdapter = loadAdapter("reddit/hot.js", {
    fetchImpl: async (url) => {
      hotSeen.push(url);
      return { ok: false, status: 404, text: async () => "" };
    },
  });

  for (const bad of ["../secret#", "sub/../../x", "sub?a=1", "r/bad/sub"]) {
    assert.equal(hotRe.test(bad), false, `reddit/hot.js: @meta pattern should reject ${bad}`);
    const res = await hotAdapter({ subreddit: bad });
    assert.ok(res && typeof res.error === "string");
    assert.equal(hotSeen.length, 0);
  }

  assert.equal(hotRe.test("selfhosted"), true);
  assert.equal(hotRe.test("r/selfhosted"), true);
  await hotAdapter({ subreddit: "r/selfhosted" });
  assert.equal(hotSeen[0], "/r/selfhosted/hot");

  const postsMeta = parseMeta(readFileSync(join(REPO_ROOT, "reddit/posts.js"), "utf8"), "reddit/posts.js");
  const postsRe = new RegExp(postsMeta.args.username.pattern);
  const postsSeen = [];
  const postsAdapter = loadAdapter("reddit/posts.js", {
    fetchImpl: async (url) => {
      postsSeen.push(url);
      return { ok: true, status: 200, json: async () => ({ data: { children: [], after: null } }) };
    },
  });

  for (const bad of ["../secret#", "user/../../x", "user?a=1", "user&b=2"]) {
    assert.equal(postsRe.test(bad), false, `reddit/posts.js: @meta pattern should reject ${bad}`);
    const res = await postsAdapter({ username: bad });
    assert.ok(res && typeof res.error === "string");
    assert.equal(postsSeen.length, 0);
  }

  assert.equal(postsRe.test("MorroHsu"), true);
  assert.equal(postsRe.test("user_name-1"), true);
  await postsAdapter({ username: "MorroHsu", count: "5" });
  assert.equal(postsSeen[0], "/user/MorroHsu/submitted/.json?limit=5&raw_json=1");
});

const EXTRA_NUMERIC_ADAPTERS = [
  {
    file: "linuxdo/topic.js",
    arg: "id",
    validArgs: { id: "1812710" },
    badValues: ["../canary-endpoint?", "123/../../x", "123&a=1"],
    expectedUrl: "https://linux.do/t/1812710.json",
    responseBody: { id: 1812710, title: "T", slug: "s", post_stream: { posts: [] } },
  },
  {
    file: "douban/comments.js",
    arg: "id",
    validArgs: { id: "1292052" },
    badValues: ["../../canary-endpoint#", "1292052&x=1", "../1292052"],
    expectedUrl: "https://movie.douban.com/j/subject/1292052/comments?start=0&limit=20&status=P&sort=new_score",
    responseBody: { retcode: 1, result: { total_num: 0, normal: [] } },
  },
  {
    file: "douban/movie.js",
    arg: "id",
    validArgs: { id: "1292052" },
    badValues: ["../../canary-endpoint#", "1292052&x=1", "../1292052"],
    expectedUrl: "https://movie.douban.com/j/subject_abstract?subject_id=1292052",
    responseBody: { r: 1, subject: null },
  },
  {
    file: "zhihu/question.js",
    arg: "id",
    validArgs: { id: "34816524", count: "5" },
    badValues: ["../../canary#", "34816524?x=1", "../34816524"],
    expectedUrl: "https://www.zhihu.com/api/v4/questions/34816524?include=data[*].detail,excerpt,answer_count,follower_count,visit_count,comment_count,topics",
    responseBody: { id: 34816524, title: "Q", data: [] },
  },
  {
    file: "weibo/likes.js",
    arg: "uid",
    validArgs: { uid: "1654184992", page: "2" },
    badValues: ["1654184992&injected=1", "../canary#", "123/../../x"],
    expectedUrl: "/ajax/statuses/likelist?uid=1654184992&page=2",
    responseBody: { ok: 1, data: { list: [] } },
  },
];

for (const spec of EXTRA_NUMERIC_ADAPTERS) {
  test(`${spec.file}: rejects traversal/injection without fetch and accepts valid numeric ${spec.arg}`, async () => {
    const meta = parseMeta(readFileSync(join(REPO_ROOT, spec.file), "utf8"), spec.file);
    assert.equal(meta.args[spec.arg]?.pattern, "^\\d+$");

    const seen = [];
    const adapter = loadAdapter(spec.file, {
      fetchImpl: async (url) => {
        seen.push(url);
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          json: async () => spec.responseBody,
          text: async () => JSON.stringify(spec.responseBody),
        };
      },
    });

    for (const bad of spec.badValues) {
      const res = await adapter({ ...spec.validArgs, [spec.arg]: bad });
      assert.ok(res && typeof res.error === "string", `${spec.file}: expected error for ${bad}`);
      assert.equal(seen.length, 0, `${spec.file}: must not call fetch for ${bad}`);
    }

    await adapter(spec.validArgs);
    assert.equal(seen[0], spec.expectedUrl);
  });
}

test("hackernews/thread.js rejects non-numeric and non-HN URLs without fetch and accepts numeric IDs and HN URLs", async () => {
  const seen = [];
  const adapter = loadAdapter("hackernews/thread.js", {
    fetchImpl: async (url) => {
      seen.push(url);
      return { ok: true, status: 200, json: async () => null };
    },
  });

  for (const bad of [
    "../../canary#",
    "12345&injected=1",
    "https://example.invalid/item?id=200",
    "not-a-number",
  ]) {
    const res = await adapter({ id: bad });
    assert.ok(res && typeof res.error === "string", `hackernews/thread.js: expected error for ${bad}`);
    assert.equal(seen.length, 0, `hackernews/thread.js: must not call fetch for ${bad}`);
  }

  await adapter({ id: "12345678" });
  assert.equal(seen[0], "https://hacker-news.firebaseio.com/v0/item/12345678.json");

  await adapter({ id: "https://news.ycombinator.com/item?id=200&token=fake#frag" });
  assert.equal(seen[1], "https://hacker-news.firebaseio.com/v0/item/200.json");
});

test("xueqiu/hot-stock.js allowlists type (10|12) and rejects injection without fetch", async () => {
  const meta = parseMeta(readFileSync(join(REPO_ROOT, "xueqiu/hot-stock.js"), "utf8"), "xueqiu/hot-stock.js");
  assert.equal(meta.args.type?.pattern, "^(10|12)$");

  const seen = [];
  const adapter = loadAdapter("xueqiu/hot-stock.js", {
    fetchImpl: async (url) => {
      seen.push(url);
      return { ok: true, status: 200, json: async () => ({ data: { items: [] } }) };
    },
  });

  for (const badArgs of [
    { type: "10&canary=1" },
    { type: "99" },
    { type: "../10" },
    { count: "10&canary=1" },
  ]) {
    const res = await adapter(badArgs);
    assert.ok(res && typeof res.error === "string", `xueqiu/hot-stock.js: expected error for ${JSON.stringify(badArgs)}`);
    assert.equal(seen.length, 0);
  }

  await adapter({ count: "15", type: "12" });
  assert.equal(seen[0], "https://stock.xueqiu.com/v5/stock/hot_stock/list.json?size=15&type=12");
});

const SEARCH_COUNT_ADAPTERS = [
  {
    file: "baidu/search.js",
    base: "https://www.baidu.com",
    expectedParamKey: "rn",
    expectedValue: "15",
    responseMode: "text",
  },
  {
    file: "bing/search.js",
    base: "https://www.bing.com",
    expectedParamKey: "count",
    expectedValue: "15",
    responseMode: "text",
  },
  {
    file: "google/search.js",
    base: "https://www.google.com",
    expectedParamKey: "num",
    expectedValue: "15",
    responseMode: "text",
  },
  {
    file: "openlibrary/search.js",
    base: "https://openlibrary.org",
    expectedParamKey: "limit",
    expectedValue: "15",
    responseMode: "json",
    jsonBody: { numFound: 0, docs: [] },
  },
  {
    file: "wikipedia/search.js",
    base: "https://en.wikipedia.org",
    expectedParamKey: "srlimit",
    expectedValue: "15",
    responseMode: "json",
    jsonBody: { query: { search: [] } },
  },
];

for (const spec of SEARCH_COUNT_ADAPTERS) {
  test(`${spec.file}: rejects query-injected count without fetch and builds URL with URLSearchParams`, async () => {
    const meta = parseMeta(readFileSync(join(REPO_ROOT, spec.file), "utf8"), spec.file);
    assert.equal(meta.args.count?.pattern, "^\\d+$");

    const seen = [];
    const adapter = loadAdapter(spec.file, {
      fetchImpl: async (url) => {
        seen.push(url);
        return {
          ok: true,
          status: 200,
          text: async () => "<html></html>",
          json: async () => spec.jsonBody || {},
        };
      },
    });

    for (const badCount of ["10&canary=1", "10#frag", "../10", "abc"]) {
      const res = await adapter({ query: "test query", count: badCount });
      assert.ok(res && typeof res.error === "string", `${spec.file}: expected error for count=${badCount}`);
      assert.equal(seen.length, 0, `${spec.file}: must not call fetch for count=${badCount}`);
    }

    await adapter({ query: "claude code", count: "15" });
    assert.equal(seen.length, 1);
    const resolved = new URL(seen[0], spec.base);
    assert.equal(resolved.searchParams.get("canary"), null);
    assert.equal(resolved.searchParams.get(spec.expectedParamKey), spec.expectedValue);
  });
}

test("xiaohongshu/note.js and xiaohongshu/comments.js reject path traversal, selector injection, and non-Xiaohongshu URLs", async () => {
  const helperSource = readFileSync(join(REPO_ROOT, "xiaohongshu/_helper.js"), "utf8");
  const badInputs = [
    "../../canary?xsec_token=test#",
    '"], a[href*="',
    "https://evil.invalid/explore/69aa7160000000001b01634d?xsec_token=tok",
    "//www.xiaohongshu.com/explore/69aa7160000000001b01634d?xsec_token=tok",
  ];

  for (const relPath of ["xiaohongshu/note.js", "xiaohongshu/comments.js"]) {
    const source = readFileSync(join(REPO_ROOT, relPath), "utf8");
    const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();

    for (const bad of badInputs) {
      const pushedRoutes = [];
      const detailCalls = [];
      const selectorCalls = [];
      const stores = new Map([
        ["user", { loggedIn: true }],
        [
          "note",
          {
            noteDetailMap: {},
            setCurrentNoteId() {},
            async getNoteDetailByNoteId(id) {
              detailCalls.push(id);
            },
          },
        ],
      ]);
      const router = {
        currentRoute: { value: { path: "/explore", query: {} } },
        push(loc) {
          pushedRoutes.push(loc);
          return Promise.resolve();
        },
      };
      const sandbox = {
        URL,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        setTimeout: (fn) => {
          queueMicrotask(fn);
          return 0;
        },
        clearTimeout: () => {},
        location: { origin: "https://www.xiaohongshu.com", href: "https://www.xiaohongshu.com/explore" },
        document: {
          querySelector(sel) {
            if (sel === "#app") {
              return { __vue_app__: { config: { globalProperties: { $pinia: { _s: stores }, $router: router } } } };
            }
            return null;
          },
          querySelectorAll(sel) {
            selectorCalls.push(sel);
            return [];
          },
        },
        console,
      };
      sandbox.globalThis = sandbox;
      const context = vm.createContext(sandbox);
      const res = await vm.runInContext(
        `(async function(){${helperSource}\nreturn (${body})(${JSON.stringify({ note_id: bad })});})()`,
        context,
        { filename: relPath },
      );

      assert.equal(res.error, "Invalid note_id", `${relPath}: expected Invalid note_id for ${bad}`);
      assert.equal(pushedRoutes.length, 0, `${relPath}: must not call router.push for ${bad}`);
      assert.equal(detailCalls.length, 0, `${relPath}: must not call getNoteDetailByNoteId for ${bad}`);
      assert.equal(
        selectorCalls.some((s) => s.includes(bad)),
        false,
        `${relPath}: must not interpolate ${bad} into querySelectorAll`,
      );
    }
  }
});
