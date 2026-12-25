import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..");
const SKIP_DIRS = new Set([".git", "test", "fixtures", "node_modules"]);

const NON_CANONICAL_LIMIT_ARGS = new Set(["max", "limit"]);
const NON_CANONICAL_SEARCH_QUERY_ARGS = new Set(["keyword", "q"]);

/**
 * Discover all adapter JS files under `<platform>/<command>.js` (excluding `_helper.js`).
 */
export async function discoverAdapters(rootDir = REPO_ROOT) {
  const entries = await readdir(rootDir, { withFileTypes: true });
  const adapters = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const dirPath = join(rootDir, entry.name);
    const files = await readdir(dirPath);
    for (const file of files.sort()) {
      if (!file.endsWith(".js") || file.startsWith("_")) continue;
      const command = file.slice(0, -3);
      adapters.push({
        platform: entry.name,
        command,
        name: `${entry.name}/${command}`,
        relPath: `${entry.name}/${file}`,
        filePath: join(dirPath, file),
      });
    }
  }
  return adapters.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Validate a single adapter's `@meta` contract, argument naming conventions, and JS syntax.
 * Returns an array of error strings (empty array means valid).
 */
export function validateAdapterSource(expectedName, source) {
  const errors = [];
  const metaMatch = source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//);
  if (!metaMatch) {
    return [`${expectedName}: missing /* @meta { ... } */ block`];
  }

  let meta;
  try {
    meta = JSON.parse(metaMatch[1]);
  } catch (err) {
    return [`${expectedName}: invalid @meta JSON (${err.message})`];
  }

  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) {
    return [`${expectedName}: @meta must be a JSON object`];
  }

  if (meta.name !== expectedName) {
    errors.push(`${expectedName}: @meta.name must equal "${expectedName}", got ${JSON.stringify(meta.name)}`);
  }
  if (typeof meta.description !== "string" || meta.description.trim() === "") {
    errors.push(`${expectedName}: @meta.description must be a non-empty string`);
  }
  if (typeof meta.domain !== "string" || meta.domain.trim() === "") {
    errors.push(`${expectedName}: @meta.domain must be a non-empty string`);
  }
  if (typeof meta.args !== "object" || meta.args === null || Array.isArray(meta.args)) {
    errors.push(`${expectedName}: @meta.args must be an object`);
  }
  if (typeof meta.readOnly !== "boolean") {
    errors.push(`${expectedName}: @meta.readOnly must be a boolean`);
  }
  if (typeof meta.example !== "string" || meta.example.trim() === "") {
    errors.push(`${expectedName}: @meta.example is required and must be a non-empty string`);
  }

  const argNames = meta.args && typeof meta.args === "object" && !Array.isArray(meta.args)
    ? Object.keys(meta.args)
    : [];

  for (const argName of argNames) {
    if (NON_CANONICAL_LIMIT_ARGS.has(argName)) {
      errors.push(`${expectedName}: non-canonical limit arg "${argName}" in @meta.args (use "count")`);
    }
  }

  if (expectedName.endsWith("/search")) {
    for (const argName of argNames) {
      if (NON_CANONICAL_SEARCH_QUERY_ARGS.has(argName)) {
        errors.push(`${expectedName}: non-canonical search arg "${argName}" in @meta.args (use "query")`);
      }
    }
    if (!argNames.includes("query")) {
      errors.push(`${expectedName}: search adapter must declare canonical "query" arg in @meta.args`);
    }
    if (!argNames.includes("count")) {
      errors.push(`${expectedName}: search adapter must declare canonical "count" arg in @meta.args`);
    }
  }

  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  if (!body) {
    errors.push(`${expectedName}: adapter body is empty`);
  } else {
    try {
      const fn = new Function(`return (${body});`)();
      if (typeof fn !== "function") {
        errors.push(`${expectedName}: adapter body must evaluate to a function`);
      }
    } catch (err) {
      errors.push(`${expectedName}: syntax error in adapter body (${err.message})`);
    }
  }

  return errors;
}

async function loadAdapterInVm(relPath, globals = {}) {
  const source = await readFile(join(REPO_ROOT, relPath), "utf8");
  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  const context = vm.createContext({
    console,
    URL,
    URLSearchParams,
    globalThis: {},
    ...globals,
  });
  const fn = vm.runInContext(`(${body})`, context, { filename: relPath });
  assert.equal(typeof fn, "function");
  return fn;
}

test("all catalog adapters satisfy @meta, canonical arg naming, and syntax contracts", async () => {
  const adapters = await discoverAdapters();
  assert.ok(adapters.length >= 144, `expected at least 144 adapters, found ${adapters.length}`);

  const allErrors = [];
  for (const adapter of adapters) {
    const source = await readFile(adapter.filePath, "utf8");
    const errors = validateAdapterSource(adapter.name, source);
    allErrors.push(...errors);
  }

  assert.deepEqual(allErrors, []);
});

test("all 34 */search adapters declare canonical query and count arguments", async () => {
  const adapters = await discoverAdapters();
  const searchAdapters = adapters.filter((a) => a.command === "search");
  assert.equal(searchAdapters.length, 34);

  for (const adapter of searchAdapters) {
    const source = await readFile(adapter.filePath, "utf8");
    const meta = JSON.parse(source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//)[1]);
    const argNames = Object.keys(meta.args);
    assert.ok(argNames.includes("query"), `${adapter.name} missing canonical query arg`);
    assert.ok(argNames.includes("count"), `${adapter.name} missing canonical count arg`);
    assert.equal(argNames.includes("keyword"), false, `${adapter.name} must not declare keyword`);
    assert.equal(argNames.includes("q"), false, `${adapter.name} must not declare q`);
    assert.equal(argNames.includes("max"), false, `${adapter.name} must not declare max`);
    assert.equal(argNames.includes("limit"), false, `${adapter.name} must not declare limit`);
  }
});

test("validator rejects missing @meta.example and non-canonical search/limit arguments", () => {
  const missingExample = `/* @meta
{
  "name": "demo/me",
  "description": "Demo",
  "domain": "example.com",
  "args": {},
  "readOnly": true
}
*/
async function() { return {}; }`;
  const missingExampleErrors = validateAdapterSource("demo/me", missingExample);
  assert.ok(missingExampleErrors.some((e) => e.includes("@meta.example")));

  const badSearch = `/* @meta
{
  "name": "demo/search",
  "description": "Demo search",
  "domain": "example.com",
  "args": {
    "keyword": {"required": true},
    "max": {"required": false}
  },
  "readOnly": true,
  "example": "bb-browser site demo/search foo"
}
*/
async function(args) { return { count: 0, results: [] }; }`;
  const badSearchErrors = validateAdapterSource("demo/search", badSearch);
  assert.ok(badSearchErrors.some((e) => e.includes('non-canonical search arg "keyword"')));
  assert.ok(badSearchErrors.some((e) => e.includes('non-canonical limit arg "max"')));
  assert.ok(badSearchErrors.some((e) => e.includes('canonical "query"')));
  assert.ok(badSearchErrors.some((e) => e.includes('canonical "count"')));
});

test("migrated search adapters accept both canonical (query/count) and legacy (keyword/q/max/limit) args", async () => {
  // bilibili/search: query + keyword alias
  let capturedBiliUrl = "";
  const biliSearch = await loadAdapterInVm("bilibili/search.js", {
    fetch: async (url) => {
      capturedBiliUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: 0, data: { numResults: 1, result: [{ bvid: "BV1", title: "<b>Test</b>", author: "a" }] } }),
      };
    },
  });
  const biliCanonical = await biliSearch({ query: "rust", count: "5" });
  assert.equal(biliCanonical.query, "rust");
  assert.equal(biliCanonical.count, 1);
  assert.match(capturedBiliUrl, /keyword=rust/);
  assert.match(capturedBiliUrl, /page_size=5/);

  const biliLegacy = await biliSearch({ keyword: "go", max: "7" });
  assert.equal(biliLegacy.query, "go");
  assert.equal(biliLegacy.keyword, "go");
  assert.match(capturedBiliUrl, /keyword=go/);
  assert.match(capturedBiliUrl, /page_size=7/);

  // m_weibo/search: query + q alias + count slicing
  const weiboSearch = await loadAdapterInVm("m_weibo/search.js", {
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: 1,
        data: {
          cards: [
            { mblog: { id: "1", mblogid: "m1", text: "first", user: { screen_name: "u1", id: 1 } } },
            { mblog: { id: "2", mblogid: "m2", text: "second", user: { screen_name: "u2", id: 2 } } },
          ],
        },
      }),
    }),
  });
  const weiboCanonical = await weiboSearch({ query: "apple", count: "1" });
  assert.equal(weiboCanonical.query, "apple");
  assert.equal(weiboCanonical.count, 1);
  assert.equal(weiboCanonical.posts.length, 1);

  const weiboLegacy = await weiboSearch({ q: "orange", limit: "1" });
  assert.equal(weiboLegacy.q, "orange");
  assert.equal(weiboLegacy.query, "orange");
  assert.equal(weiboLegacy.count, 1);

  // youtube/search: query + count/max alias + both count and resultCount output keys
  const ytSearch = await loadAdapterInVm("youtube/search.js", {
    window: { ytcfg: { data_: { INNERTUBE_API_KEY: "k", INNERTUBE_CONTEXT: {} } } },
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        contents: {
          twoColumnSearchResultsRenderer: {
            primaryContents: {
              sectionListRenderer: {
                contents: [
                  {
                    itemSectionRenderer: {
                      contents: [
                        { videoRenderer: { videoId: "v1", title: { runs: [{ text: "Vid 1" }] } } },
                        { videoRenderer: { videoId: "v2", title: { runs: [{ text: "Vid 2" }] } } },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      }),
    }),
  });
  const ytCanonical = await ytSearch({ query: "ts", count: "1" });
  assert.equal(ytCanonical.count, 1);
  assert.equal(ytCanonical.resultCount, 1);
  assert.equal(ytCanonical.videos.length, 1);

  const ytLegacy = await ytSearch({ query: "ts", max: "2" });
  assert.equal(ytLegacy.count, 2);
  assert.equal(ytLegacy.resultCount, 2);

  // jike/search: query + count/limit alias
  let capturedJikeBody = null;
  const jikeSearch = await loadAdapterInVm("jike/search.js", {
    localStorage: { getItem: () => "tok" },
    fetch: async (_url, opts) => {
      capturedJikeBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ data: {} }) };
    },
  });
  await jikeSearch({ query: "ai", count: "3" });
  assert.equal(capturedJikeBody.limit, 3);
  await jikeSearch({ query: "ai", limit: "6" });
  assert.equal(capturedJikeBody.limit, 6);
});

test("Pinix pilot adapters preserve __pinix_site_result carrier for pinix-edge", async () => {
  const hnTopFixture = JSON.parse(await readFile(join(REPO_ROOT, "fixtures/hackernews/top.json"), "utf8"));
  const hnTop = await loadAdapterInVm("hackernews/top.js", {
    fetch: async (url) => {
      if (url.endsWith("/topstories.json")) {
        return { ok: true, status: 200, json: async () => hnTopFixture.normal.ids };
      }
      const id = url.match(/item\/(\d+)\.json/)?.[1];
      return { ok: true, status: 200, json: async () => hnTopFixture.normal.items[id] || null };
    },
  });
  const result = await hnTop({ count: "2" });
  assert.equal(result.__pinix_site_result.version, "pinix.site-adapter-result.v1");
  assert.equal(result.data.count, 2);
  assert.equal(result.data.posts[0].title, "First HN story");
});
