import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadAdapter, plain } from "../scripts/vm-test-harness.mjs";

// Unit tests for github/_helper.js and the 5 repo-targeted GitHub adapters.
// Run: node --test test/github-helper.test.mjs

function createMockXhr(handler) {
  const calls = [];
  class MockXHR {
    constructor() {
      this.headers = {};
    }
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader(name, value) {
      this.headers[name] = value;
    }
    send(body) {
      calls.push({
        method: this.method,
        url: this.url,
        headers: { ...this.headers },
        body
      });
      const result = handler({ method: this.method, url: this.url, headers: this.headers, body });
      if (result && result.networkError) {
        if (this.onerror) this.onerror();
        return;
      }
      this.status = result.status ?? 200;
      this.responseText = typeof result.body === "string" ? result.body : JSON.stringify(result.body ?? {});
      if (this.onload) this.onload();
    }
  }
  return { MockXHR, calls };
}

test("github/_helper.js has no @meta block or ES module syntax", async () => {
  const helperSrc = await readFile(new URL("../github/_helper.js", import.meta.url), "utf8");
  assert.doesNotMatch(helperSrc, /\/\*\s*@meta/);
  assert.doesNotMatch(helperSrc, /^\s*(?:import|export)\b/m);
});

test("parseGitHubRepo validates slugs, rejects traversal, and preserves adapter-specific error wording", async () => {
  const { MockXHR, calls } = createMockXhr(() => ({ status: 200, body: {} }));

  const fork = await loadAdapter("github/fork.js", { globals: { XMLHttpRequest: MockXHR } });
  assert.deepEqual(plain(await fork({})), { error: "Missing argument: repo" });
  assert.deepEqual(plain(await fork({ repo: "../evil" })), {
    error: "Invalid argument: repo",
    hint: "Use owner/repo format (e.g. ID-VerNe/bb-sites)"
  });
  assert.deepEqual(plain(await fork({ repo: "owner/.." })), {
    error: "Invalid argument: repo",
    hint: "Use owner/repo format (e.g. ID-VerNe/bb-sites)"
  });
  assert.deepEqual(plain(await fork({ repo: "./repo" })), {
    error: "Invalid argument: repo",
    hint: "Use owner/repo format (e.g. ID-VerNe/bb-sites)"
  });

  const issues = await loadAdapter("github/issues.js", { globals: { XMLHttpRequest: MockXHR } });
  assert.deepEqual(plain(await issues({ repo: "bad" })), {
    error: "Invalid argument: repo",
    hint: "Use owner/repo format (e.g. ID-VerNe/bb-browser)"
  });

  const repo = await loadAdapter("github/repo.js", {
    fetch: async () => { throw new Error("unexpected fetch"); }
  });
  assert.deepEqual(plain(await repo({})), {
    error: "Missing argument: repo",
    hint: "Use owner/repo format"
  });
  assert.deepEqual(plain(await repo({ repo: "owner/.." })), {
    error: "Invalid repo format",
    hint: "Use owner/repo format (e.g. ID-VerNe/bb-browser)"
  });
  assert.equal(calls.length, 0);
});

test("githubApiRequest sets Accept and Content-Type headers accurately and rejects on network error", async () => {
  const { MockXHR: PostXHR, calls: postCalls } = createMockXhr(() => ({
    status: 201,
    body: { number: 7, title: "Bug", html_url: "https://github.com/a/b/issues/7", state: "open" }
  }));
  const issueCreate = await loadAdapter("github/issue-create.js", { globals: { XMLHttpRequest: PostXHR } });
  const created = plain(await issueCreate({ repo: "ID-VerNe/bb-sites", title: "Bug", body: "Details" }));
  assert.deepEqual(created, {
    number: 7,
    title: "Bug",
    url: "https://github.com/a/b/issues/7",
    state: "open"
  });
  assert.equal(postCalls.length, 1);
  assert.equal(postCalls[0].method, "POST");
  assert.equal(postCalls[0].url, "https://api.github.com/repos/ID-VerNe/bb-sites/issues");
  assert.deepEqual(postCalls[0].headers, {
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json"
  });
  assert.deepEqual(JSON.parse(postCalls[0].body), { title: "Bug", body: "Details" });

  // GET request omits Content-Type header
  const { MockXHR: GetXHR, calls: getCalls } = createMockXhr(() => ({
    status: 200,
    body: []
  }));
  const issues = await loadAdapter("github/issues.js", { globals: { XMLHttpRequest: GetXHR } });
  const listRes = plain(await issues({ repo: "ID-VerNe/bb-browser", state: "open" }));
  assert.equal(listRes.count, 0);
  assert.deepEqual(getCalls[0].headers, { Accept: "application/vnd.github+json" });
  assert.equal(getCalls[0].body, undefined);

  // Network error rejects with Error('Failed to fetch')
  const { MockXHR: ErrXHR } = createMockXhr(() => ({ networkError: true }));
  const fork = await loadAdapter("github/fork.js", { globals: { XMLHttpRequest: ErrXHR } });
  await assert.rejects(() => fork({ repo: "ID-VerNe/bb-sites" }), /Failed to fetch/);
});

test("mapGitHubApiError handles 401, 403, 404, 422, minimal mode, and fallback statuses", async () => {
  for (const status of [401, 403]) {
    const { MockXHR } = createMockXhr(() => ({ status, body: {} }));
    const fork = await loadAdapter("github/fork.js", { globals: { XMLHttpRequest: MockXHR } });
    assert.deepEqual(plain(await fork({ repo: "ID-VerNe/bb-sites" })), {
      error: `HTTP ${status}`,
      hint: "Not logged in to GitHub"
    });
  }

  // 404
  {
    const { MockXHR } = createMockXhr(() => ({ status: 404, body: {} }));
    const issueCreate = await loadAdapter("github/issue-create.js", { globals: { XMLHttpRequest: MockXHR } });
    assert.deepEqual(plain(await issueCreate({ repo: "ID-VerNe/missing", title: "T" })), {
      error: "Repo not found: ID-VerNe/missing"
    });
  }

  // 422 in pr-create.js (errors[0].message, top-level message, and empty fallback)
  {
    const { MockXHR } = createMockXhr(() => ({
      status: 422,
      body: { message: "Validation Failed", errors: [{ message: "No commits between main and feat" }] }
    }));
    const prCreate = await loadAdapter("github/pr-create.js", { globals: { XMLHttpRequest: MockXHR } });
    assert.deepEqual(plain(await prCreate({ repo: "ID-VerNe/bb-sites", title: "PR", head: "feat" })), {
      error: "No commits between main and feat",
      hint: "Check that the head branch exists and has commits ahead of base"
    });
  }
  {
    const { MockXHR } = createMockXhr(() => ({ status: 422, body: "" }));
    const prCreate = await loadAdapter("github/pr-create.js", { globals: { XMLHttpRequest: MockXHR } });
    assert.deepEqual(plain(await prCreate({ repo: "ID-VerNe/bb-sites", title: "PR", head: "feat" })), {
      error: "Validation failed",
      hint: "Check that the head branch exists and has commits ahead of base"
    });
  }

  // Fallback 500
  {
    const { MockXHR } = createMockXhr(() => ({ status: 500, body: {} }));
    const fork = await loadAdapter("github/fork.js", { globals: { XMLHttpRequest: MockXHR } });
    assert.deepEqual(plain(await fork({ repo: "ID-VerNe/bb-sites" })), { error: "HTTP 500" });
  }

  // Minimal error mode in github/issues.js (no hint on 403/404)
  {
    const { MockXHR } = createMockXhr(() => ({ status: 403, body: {} }));
    const issues = await loadAdapter("github/issues.js", { globals: { XMLHttpRequest: MockXHR } });
    assert.deepEqual(plain(await issues({ repo: "ID-VerNe/bb-browser" })), { error: "HTTP 403" });
  }
});

test("github/issue-create.js and github/pr-create.js trim required text fields and issue-create example targets bb-browser", async () => {
  const issueCreateSrc = await readFile(new URL("../github/issue-create.js", import.meta.url), "utf8");
  const issueCreateMeta = JSON.parse(issueCreateSrc.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//)[1]);
  assert.match(issueCreateMeta.example, /\bID-VerNe\/bb-browser\b/);
  assert.doesNotMatch(issueCreateMeta.example, /\bID-VerNe\/bb-sites\b/);

  const { MockXHR, calls } = createMockXhr(() => ({ status: 201, body: {} }));
  const issueCreate = await loadAdapter("github/issue-create.js", { globals: { XMLHttpRequest: MockXHR } });
  assert.deepEqual(plain(await issueCreate({ repo: "ID-VerNe/bb-browser", title: "   \t\n " })), {
    error: "Missing argument: title"
  });

  const prCreate = await loadAdapter("github/pr-create.js", { globals: { XMLHttpRequest: MockXHR } });
  assert.deepEqual(plain(await prCreate({ repo: "ID-VerNe/bb-sites", title: "   ", head: "feat" })), {
    error: "Missing argument: title"
  });
  assert.deepEqual(plain(await prCreate({ repo: "ID-VerNe/bb-sites", title: "PR title", head: "  \n " })), {
    error: "Missing argument: head",
    hint: 'Provide source branch as "user:branch" or "branch"'
  });
  assert.equal(calls.length, 0);
});
