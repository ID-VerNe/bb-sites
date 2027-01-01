import test from "node:test";
import assert from "node:assert/strict";
import { loadAdapter, plain, jsonResponse } from "../scripts/vm-test-harness.mjs";

function createProfileFetch(expectedUserId, username = "alice") {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith("/api/user_data_by_account_ids.json?ids=")) {
      return jsonResponse({ [expectedUserId]: { name: username } });
    }
    if (url === `/user/${username}/about.json`) {
      return jsonResponse({
        data: {
          name: username,
          id: expectedUserId.replace(/^t2_/, ""),
          comment_karma: 120,
          link_karma: 45,
          total_karma: 165,
          created_utc: 1700000000,
        },
      });
    }
    throw new Error("Unexpected URL: " + url);
  };
  return { fetchImpl, calls };
}

test("reddit/me resolves current-user-id via querySelector without touching outerHTML", async () => {
  let outerHtmlReads = 0;
  const document = {
    querySelector(sel) {
      if (sel === "[current-user-id]") {
        return { getAttribute: (attr) => (attr === "current-user-id" ? "t2_abc123" : null) };
      }
      return null;
    },
    documentElement: {
      get outerHTML() {
        outerHtmlReads += 1;
        return '<html current-user-id="t2_abc123"></html>';
      },
    },
  };

  const { fetchImpl } = createProfileFetch("t2_abc123", "alice");
  const adapter = await loadAdapter("reddit/me.js", { fetch: fetchImpl, globals: { document } });
  const result = plain(await adapter({}));

  assert.equal(outerHtmlReads, 0, "should not touch documentElement.outerHTML on fast path");
  assert.equal(result.name, "alice");
  assert.equal(result.total_karma, 165);
  assert.equal(result.url, "https://www.reddit.com/user/alice");
});

test("reddit/me falls back to [user-id] when [current-user-id] is missing or malformed without touching outerHTML", async () => {
  let outerHtmlReads = 0;
  const document = {
    querySelector(sel) {
      if (sel === "[current-user-id]") {
        return { getAttribute: () => "" };
      }
      if (sel === "[user-id]") {
        return { getAttribute: (attr) => (attr === "user-id" ? "t2_xyz789" : null) };
      }
      return null;
    },
    documentElement: {
      get outerHTML() {
        outerHtmlReads += 1;
        return '<html user-id="t2_xyz789"></html>';
      },
    },
  };

  const { fetchImpl } = createProfileFetch("t2_xyz789", "bob");
  const adapter = await loadAdapter("reddit/me.js", { fetch: fetchImpl, globals: { document } });
  const result = plain(await adapter({}));

  assert.equal(outerHtmlReads, 0, "should not touch outerHTML when [user-id] matches");
  assert.equal(result.name, "bob");
});

test("reddit/me falls back to outerHTML when querySelector returns null or invalid values", async () => {
  let outerHtmlReads = 0;
  const document = {
    querySelector(sel) {
      if (sel === "[current-user-id]") {
        return { getAttribute: () => "invalid_id" };
      }
      return null;
    },
    documentElement: {
      get outerHTML() {
        outerHtmlReads += 1;
        return '<script>window.__data = { "current-user-id":"t2_fallback1", current-user-id="t2_fallback1" };</script>';
      },
    },
  };

  const { fetchImpl } = createProfileFetch("t2_fallback1", "charlie");
  const adapter = await loadAdapter("reddit/me.js", { fetch: fetchImpl, globals: { document } });
  const result = plain(await adapter({}));

  assert.equal(outerHtmlReads, 1, "should fall back to outerHTML once");
  assert.equal(result.name, "charlie");
});

test("reddit/me returns Not logged in error when neither attributes nor outerHTML match", async () => {
  let fetchCalled = false;
  const document = {
    querySelector: () => null,
    documentElement: {
      outerHTML: "<html><body>logged out</body></html>",
    },
  };

  const adapter = await loadAdapter("reddit/me.js", {
    fetch: async () => {
      fetchCalled = true;
      return jsonResponse({});
    },
    globals: { document },
  });
  const result = plain(await adapter({}));

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    error: "Not logged in",
    hint: "Not logged in? Open reddit.com and log in.",
  });
});
