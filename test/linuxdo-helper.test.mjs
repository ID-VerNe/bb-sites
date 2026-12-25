import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Run: node --test test/linuxdo-helper.test.mjs

const ADAPTERS = ["linuxdo/hot.js", "linuxdo/topic.js", "linuxdo/latest.js"];

const SAMPLE_TOPICS = [
  {
    id: 101,
    title: "First Topic",
    slug: "first-topic",
    posts_count: 5,
    views: 120,
    like_count: 9,
    created_at: "2026-01-01T00:00:00Z",
    bumped_at: "2026-01-01T01:00:00Z",
    last_posted_at: "2026-01-01T01:00:00Z",
    pinned: true,
    pinned_globally: false,
    visible: true,
    excerpt: "Hello world",
    category_id: 4,
    tags: ["news", "tech"]
  },
  {
    id: 102,
    title: "Second Topic",
    slug: "second-topic",
    posts_count: 1,
    views: 15,
    like_count: 0,
    created_at: "2026-01-02T00:00:00Z",
    bumped_at: "2026-01-02T01:00:00Z",
    last_posted_at: "2026-01-02T01:00:00Z",
    pinned: false,
    pinned_globally: false,
    visible: false,
    category_id: 7
  }
];

const SAMPLE_TOPIC_DETAIL = {
  id: 1812710,
  title: "Sample Topic",
  slug: "sample-topic",
  fancy_title: "Sample Topic",
  posts_count: 2,
  reply_count: 1,
  views: 99,
  like_count: 3,
  created_at: "2026-01-01T00:00:00Z",
  last_posted_at: "2026-01-01T02:00:00Z",
  bumped_at: "2026-01-01T02:00:00Z",
  archetype: "regular",
  pinned: false,
  pinned_globally: false,
  visible: true,
  category_id: 4,
  tags: ["discussion"],
  post_stream: {
    posts: [
      {
        id: 1,
        post_number: 1,
        username: "alice",
        name: "Alice",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        reply_count: 1,
        reads: 50,
        score: 10,
        can_edit: false,
        can_delete: false,
        post_url: "/t/sample-topic/1812710/1",
        cooked: "<p>Hello <b>Linux.do</b>!</p>"
      },
      {
        id: 2,
        post_number: 2,
        username: "bob",
        display_username: "Bob",
        created_at: "2026-01-01T02:00:00Z",
        updated_at: "2026-01-01T02:00:00Z",
        reply_count: 0,
        reads: 20,
        score: 2,
        can_edit: true,
        can_delete: false,
        cooked: "<p>Reply   with\nspaces</p>"
      }
    ]
  }
};

class MockDOMParser {
  parseFromString(html) {
    return { body: { textContent: String(html).replace(/<[^>]+>/g, " ") } };
  }
}

function mockDocument() {
  return {
    createElement() {
      return {
        _html: "",
        set innerHTML(val) {
          this._html = String(val);
        },
        get textContent() {
          return this._html.replace(/<[^>]+>/g, " ");
        }
      };
    }
  };
}

function makeResponse({ ok = true, status = 200, contentType = "application/json; charset=utf-8", body = "" }) {
  return {
    ok,
    status,
    headers: {
      get(name) {
        return name.toLowerCase() === "content-type" ? contentType : null;
      }
    },
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    }
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

async function loadLinuxdoAdapter(adapterPath, fetchImpl) {
  const [helperSource, adapterSource] = await Promise.all([
    readFile(new URL("../linuxdo/_helper.js", import.meta.url), "utf8"),
    readFile(new URL("../" + adapterPath, import.meta.url), "utf8")
  ]);
  const jsBody = adapterSource.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  // Compose identically to bb-browser's site-adapter.ts wrapper
  const wrapped = `(function(){\n${helperSource}\nreturn (${jsBody});\n})()`;
  const context = vm.createContext({
    fetch: fetchImpl,
    document: mockDocument(),
    DOMParser: MockDOMParser,
    console,
    URL
  });
  const fn = vm.runInContext(wrapped, context, { filename: adapterPath });
  assert.equal(typeof fn, "function");
  return fn;
}

test("linuxdo/_helper.js has no @meta block or ES module syntax", async () => {
  const helperSource = await readFile(new URL("../linuxdo/_helper.js", import.meta.url), "utf8");
  assert.doesNotMatch(helperSource, /@meta/);
  assert.doesNotMatch(helperSource, /^\s*(export|import)\b/m);
});

test("all linuxdo adapters have valid @meta JSON and compile with _helper.js", async () => {
  for (const adapterPath of ADAPTERS) {
    const source = await readFile(new URL("../" + adapterPath, import.meta.url), "utf8");
    const match = source.match(/\/\*\s*@meta([\s\S]*?)\*\//);
    assert.ok(match, `${adapterPath} must have @meta block`);
    const meta = JSON.parse(match[1]);
    assert.equal(meta.domain, "linux.do");
    assert.equal(meta.readOnly, true);
    assert.ok(meta.name.startsWith("linuxdo/"));
    await loadLinuxdoAdapter(adapterPath, async () => {
      throw new Error("should not fetch during compile check");
    });
  }
});

// --- linuxdo/hot.js ---

test("linuxdo/hot: success, clamping, and fallback to latest.json", async () => {
  const seen = [];
  const hot = await loadLinuxdoAdapter("linuxdo/hot.js", async (url, init) => {
    seen.push({ url, init });
    if (url.includes("/top.json")) {
      return makeResponse({ ok: false, status: 503, body: "unavailable" });
    }
    return makeResponse({ body: { topic_list: { topics: SAMPLE_TOPICS } } });
  });

  const result = plain(await hot({ count: "1", period: "weekly" }));
  assert.equal(seen[0].url, "https://linux.do/top.json?period=weekly");
  assert.equal(seen[0].init.credentials, "include");
  assert.equal(seen[1].url, "https://linux.do/latest.json");
  assert.equal(result.count, 1);
  assert.equal(result.period, "weekly");
  assert.equal(result.source, "https://linux.do/latest.json");
  assert.deepEqual(result.topics, [
    {
      rank: 1,
      id: 101,
      title: "First Topic",
      slug: "first-topic",
      url: "https://linux.do/t/first-topic/101",
      posts_count: 5,
      reply_count: 4,
      views: 120,
      like_count: 9,
      created_at: "2026-01-01T00:00:00Z",
      bumped_at: "2026-01-01T01:00:00Z",
      last_posted_at: "2026-01-01T01:00:00Z",
      pinned: true,
      pinned_globally: false,
      visible: true,
      excerpt: "Hello world",
      category_id: 4,
      tags: ["news", "tech"]
    }
  ]);
});

test("linuxdo/hot: empty topic list returns count 0 and defaults invalid period to daily", async () => {
  let requestedUrl = "";
  const hot = await loadLinuxdoAdapter("linuxdo/hot.js", async (url) => {
    requestedUrl = url;
    return makeResponse({ body: { topic_list: { topics: [] } } });
  });

  const result = plain(await hot({ period: "invalid" }));
  assert.equal(requestedUrl, "https://linux.do/top.json?period=daily");
  assert.deepEqual(result, {
    count: 0,
    period: "daily",
    source: "https://linux.do/top.json?period=daily",
    topics: []
  });
});

test("linuxdo/hot: Cloudflare challenge short-circuits immediately", async () => {
  const seen = [];
  const hot = await loadLinuxdoAdapter("linuxdo/hot.js", async (url) => {
    seen.push(url);
    return makeResponse({
      ok: false,
      status: 403,
      contentType: "text/html",
      body: "<html><title>Just a moment...</title></html>"
    });
  });

  const result = plain(await hot({}));
  assert.equal(seen.length, 1);
  assert.deepEqual(result, {
    error: "Cloudflare verification required",
    hint: "Open https://linux.do in bb-browser and wait for the Cloudflare check to finish (page title returns to normal), then retry",
    action: "bb-browser open https://linux.do"
  });
});

test("linuxdo/hot: HTTP 404, non-2xx, HTML response, invalid JSON, and network error envelopes", async () => {
  const hot404 = await loadLinuxdoAdapter("linuxdo/hot.js", async () =>
    makeResponse({ ok: false, status: 404, body: "Not Found" })
  );
  const res404 = plain(await hot404({}));
  assert.equal(res404.error, "Request blocked by linux.do");
  assert.match(res404.hint, /top: HTTP 404; latest: HTTP 404/);
  assert.equal(res404.statuses.length, 2);
  assert.deepEqual(res404.statuses[0], {
    endpoint: "top",
    url: "https://linux.do/top.json?period=daily",
    status: 404,
    error: "HTTP 404"
  });

  const hotHtml = await loadLinuxdoAdapter("linuxdo/hot.js", async () =>
    makeResponse({ ok: true, status: 200, contentType: "text/html", body: "<html><body>hi</body></html>" })
  );
  const resHtml = plain(await hotHtml({}));
  assert.equal(resHtml.error, "Request blocked by linux.do");
  assert.match(resHtml.hint, /top: Unexpected HTML response instead of JSON; latest: Unexpected HTML response instead of JSON/);

  const hotInvalidJson = await loadLinuxdoAdapter("linuxdo/hot.js", async () =>
    makeResponse({ ok: true, status: 200, body: "{broken" })
  );
  const resInvalidJson = plain(await hotInvalidJson({}));
  assert.equal(resInvalidJson.error, "Request blocked by linux.do");
  assert.match(resInvalidJson.hint, /top: Invalid JSON response; latest: Invalid JSON response/);

  const hotNetwork = await loadLinuxdoAdapter("linuxdo/hot.js", async () => {
    throw new TypeError("Failed to fetch");
  });
  const resNetwork = plain(await hotNetwork({}));
  assert.equal(resNetwork.error, "Network request to linux.do failed");
  assert.equal(
    resNetwork.hint,
    "Could not reach linux.do (top: Network request failed: Failed to fetch; latest: Network request failed: Failed to fetch). Open https://linux.do in bb-browser, confirm the page loads, then retry."
  );
  assert.deepEqual(resNetwork.statuses, [
    {
      endpoint: "top",
      url: "https://linux.do/top.json?period=daily",
      status: null,
      error: "Network request failed: Failed to fetch"
    },
    {
      endpoint: "latest",
      url: "https://linux.do/latest.json",
      status: null,
      error: "Network request failed: Failed to fetch"
    }
  ]);
});

// --- linuxdo/topic.js ---

test("linuxdo/topic: missing id returns error without fetching", async () => {
  const topic = await loadLinuxdoAdapter("linuxdo/topic.js", async () => {
    throw new Error("should not fetch");
  });
  assert.deepEqual(plain(await topic({})), { error: 'missing required argument "id"' });
});

test("linuxdo/topic: success with fallback to /t/topic/{id}.json and post mapping", async () => {
  const seen = [];
  const topic = await loadLinuxdoAdapter("linuxdo/topic.js", async (url) => {
    seen.push(url);
    if (url === "https://linux.do/t/1812710.json") {
      return makeResponse({ ok: false, status: 500, body: "err" });
    }
    return makeResponse({ body: SAMPLE_TOPIC_DETAIL });
  });

  const result = plain(await topic({ id: "1812710", posts: "1" }));
  assert.deepEqual(seen, [
    "https://linux.do/t/1812710.json",
    "https://linux.do/t/topic/1812710.json"
  ]);
  assert.equal(result.source, "https://linux.do/t/topic/1812710.json");
  assert.equal(result.topic.id, 1812710);
  assert.equal(result.topic.url, "https://linux.do/t/sample-topic/1812710");
  assert.equal(result.post_count, 1);
  assert.equal(result.posts[0].text, "Hello Linux.do !");
  assert.equal(result.posts[0].url, "https://linux.do/t/sample-topic/1812710/1");
});

test("linuxdo/topic: empty post_stream returns post_count 0", async () => {
  const topic = await loadLinuxdoAdapter("linuxdo/topic.js", async () =>
    makeResponse({ body: { ...SAMPLE_TOPIC_DETAIL, post_stream: { posts: [] } } })
  );
  const result = plain(await topic({ id: "1812710" }));
  assert.equal(result.post_count, 0);
  assert.deepEqual(result.posts, []);
});

test("linuxdo/topic: HTTP 404 returns Topic not found envelope", async () => {
  const topic = await loadLinuxdoAdapter("linuxdo/topic.js", async () =>
    makeResponse({ ok: false, status: 404, body: "Not Found" })
  );

  const result = plain(await topic({ id: "999999" }));
  assert.deepEqual(result, {
    error: "Topic not found on linux.do",
    hint: "linux.do returned no topic for id 999999 (topic: HTTP 404; topic-alias: HTTP 404). Verify the topic id, or open https://linux.do in bb-browser, wait for the page to load normally, then retry.",
    statuses: [
      { endpoint: "topic", url: "https://linux.do/t/999999.json", status: 404, error: "HTTP 404" },
      { endpoint: "topic-alias", url: "https://linux.do/t/topic/999999.json", status: 404, error: "HTTP 404" }
    ]
  });
});

test("linuxdo/topic: Cloudflare challenge, non-2xx, HTML, invalid JSON, and network errors", async () => {
  const topicCf = await loadLinuxdoAdapter("linuxdo/topic.js", async () =>
    makeResponse({ ok: true, status: 200, contentType: "text/html", body: "<html>请稍候 __cf_chl</html>" })
  );
  assert.equal(plain(await topicCf({ id: "1" })).error, "Cloudflare verification required");

  const topic503 = await loadLinuxdoAdapter("linuxdo/topic.js", async () =>
    makeResponse({ ok: false, status: 503, body: "busy" })
  );
  const res503 = plain(await topic503({ id: "1" }));
  assert.equal(res503.error, "Request blocked by linux.do");
  assert.match(res503.hint, /topic: HTTP 503; topic-alias: HTTP 503/);

  const topicHtml = await loadLinuxdoAdapter("linuxdo/topic.js", async () =>
    makeResponse({ ok: true, status: 200, contentType: "text/html", body: "<div>nope</div>" })
  );
  const resHtml = plain(await topicHtml({ id: "1" }));
  assert.equal(resHtml.error, "Request blocked by linux.do");
  assert.match(resHtml.hint, /topic: Unexpected HTML response instead of JSON/);

  const topicBadJson = await loadLinuxdoAdapter("linuxdo/topic.js", async () =>
    makeResponse({ ok: true, status: 200, body: "not-json" })
  );
  const resBadJson = plain(await topicBadJson({ id: "1" }));
  assert.equal(resBadJson.error, "Request blocked by linux.do");
  assert.match(resBadJson.hint, /topic: Invalid JSON response/);

  const topicNet = await loadLinuxdoAdapter("linuxdo/topic.js", async () => {
    throw new Error("socket hang up");
  });
  const resNet = plain(await topicNet({ id: "1" }));
  assert.equal(resNet.error, "Network request to linux.do failed");
  assert.match(resNet.hint, /topic: Network request failed: socket hang up; topic-alias: Network request failed: socket hang up/);
});

// --- linuxdo/latest.js ---

test("linuxdo/latest: success and empty list", async () => {
  const latest = await loadLinuxdoAdapter("linuxdo/latest.js", async (url) => {
    assert.equal(url, "https://linux.do/latest.json");
    return makeResponse({ body: { topic_list: { topics: SAMPLE_TOPICS } } });
  });

  const result = plain(await latest({ count: "2" }));
  assert.equal(result.count, 2);
  assert.equal(result.source, "https://linux.do/latest.json");
  assert.equal(result.topics[1].reply_count, 0);
  assert.equal(result.topics[1].visible, false);
  assert.deepEqual(result.topics[1].tags, []);

  const latestEmpty = await loadLinuxdoAdapter("linuxdo/latest.js", async () =>
    makeResponse({ body: { topic_list: { topics: [] } } })
  );
  assert.deepEqual(plain(await latestEmpty({})), {
    count: 0,
    source: "https://linux.do/latest.json",
    topics: []
  });
});

test("linuxdo/latest: Cloudflare challenge, HTTP 404, non-2xx, 2xx HTML, invalid JSON, and network error envelopes", async () => {
  const url = "https://linux.do/latest.json";

  const latestCf = await loadLinuxdoAdapter("linuxdo/latest.js", async () =>
    makeResponse({ ok: false, status: 403, contentType: "text/html", body: "Verify you are human" })
  );
  assert.deepEqual(plain(await latestCf({})), {
    error: "Cloudflare verification required",
    hint: "Open https://linux.do in bb-browser and wait for the Cloudflare check to finish (page title returns to normal), then retry",
    action: "bb-browser open https://linux.do"
  });

  const latest404 = await loadLinuxdoAdapter("linuxdo/latest.js", async () =>
    makeResponse({ ok: false, status: 404, body: "Not found" })
  );
  assert.deepEqual(plain(await latest404({})), {
    error: "Request blocked by linux.do",
    hint: "linux.do returned no usable JSON (latest: HTTP 404). Open https://linux.do in bb-browser, wait for the page to load normally, check your account access if the site restricts it, then retry.",
    statuses: [{ endpoint: "latest", url, status: 404, error: "HTTP 404" }]
  });

  const latest502 = await loadLinuxdoAdapter("linuxdo/latest.js", async () =>
    makeResponse({ ok: false, status: 502, body: "Bad Gateway" })
  );
  assert.deepEqual(plain(await latest502({})), {
    error: "Request blocked by linux.do",
    hint: "linux.do returned no usable JSON (latest: HTTP 502). Open https://linux.do in bb-browser, wait for the page to load normally, check your account access if the site restricts it, then retry.",
    statuses: [{ endpoint: "latest", url, status: 502, error: "HTTP 502" }]
  });

  const latestHtml = await loadLinuxdoAdapter("linuxdo/latest.js", async () =>
    makeResponse({ ok: true, status: 200, contentType: "text/html", body: "<html><body>Login</body></html>" })
  );
  assert.deepEqual(plain(await latestHtml({})), {
    error: "Unexpected response from linux.do",
    hint: "linux.do returned HTML instead of JSON (latest). Open https://linux.do in bb-browser, wait for the page to load normally, then retry.",
    statuses: [{ endpoint: "latest", url, status: 200, error: "Unexpected HTML response instead of JSON" }]
  });

  const latestInvalidJson = await loadLinuxdoAdapter("linuxdo/latest.js", async () =>
    makeResponse({ ok: true, status: 200, body: "not-json" })
  );
  assert.deepEqual(plain(await latestInvalidJson({})), {
    error: "Unexpected response from linux.do",
    hint: "linux.do returned invalid JSON (latest). Open https://linux.do in bb-browser, wait for the page to load normally, then retry.",
    statuses: [{ endpoint: "latest", url, status: 200, error: "Invalid JSON response" }]
  });

  const latestNetwork = await loadLinuxdoAdapter("linuxdo/latest.js", async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.deepEqual(plain(await latestNetwork({})), {
    error: "Network request to linux.do failed",
    hint: "Could not reach linux.do (latest: Failed to fetch). Open https://linux.do in bb-browser, confirm the page loads, then retry.",
    statuses: [{ endpoint: "latest", url, status: null, error: "Network request failed: Failed to fetch" }]
  });
});
