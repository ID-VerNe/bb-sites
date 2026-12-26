import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  discoverSiteFiles,
  validateAdapterSource as sharedValidateAdapterSource,
  validateHelperSource,
} from "../scripts/adapter-validation.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..");

/**
 * Discover all adapter JS files under `<platform>/<command>.js` (excluding `_helper.js`).
 */
export async function discoverAdapters(rootDir = REPO_ROOT) {
  return discoverSiteFiles(rootDir).adapters;
}

/**
 * Validate a single adapter's `@meta` contract, argument naming conventions, and JS syntax.
 * Returns an array of error strings (empty array means valid).
 */
export function validateAdapterSource(expectedName, source) {
  return sharedValidateAdapterSource(expectedName, source, {
    checkCanonicalArgs: true,
    label: expectedName,
  });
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

test("all platform _helper.js scripts satisfy non-empty, non-meta, non-ESM, and runtime wrapper contracts", async () => {
  const { helpers, adaptersByPlatform } = discoverSiteFiles(REPO_ROOT);
  assert.ok(helpers.length >= 5, `expected at least 5 _helper.js files, found ${helpers.length}`);
  assert.ok(
    helpers.some((h) => h.relPath === "xueqiu/_helper.js"),
    "expected xueqiu/_helper.js to be discovered and validated",
  );

  const allErrors = [];
  for (const helper of helpers) {
    const source = await readFile(helper.filePath, "utf8");
    const siblings = adaptersByPlatform.get(helper.platform) || [];
    assert.ok(siblings.length > 0, `expected sibling adapters for ${helper.relPath}`);
    allErrors.push(...validateHelperSource(helper.relPath, source, siblings));
  }

  assert.deepEqual(allErrors, []);
});

test("helper validator rejects empty files, invalid syntax, @meta headers, ES module syntax, and wrapper parse failures", () => {
  const validSibling = [
    {
      relPath: "demo/feed.js",
      source: `/* @meta
{
  "name": "demo/feed",
  "description": "Demo feed",
  "domain": "example.com",
  "args": {},
  "readOnly": true,
  "example": "bb-browser site demo/feed"
}
*/
async function() { return helperFn(); }`,
    },
  ];

  const emptyErrors = validateHelperSource("demo/_helper.js", "   \n  ", validSibling);
  assert.ok(emptyErrors.some((e) => e.includes("empty")), `expected empty error, got ${emptyErrors}`);

  const syntaxErrors = validateHelperSource("demo/_helper.js", "function broken( { return 1; }", validSibling);
  assert.ok(syntaxErrors.some((e) => e.includes("syntax error")), `expected syntax error, got ${syntaxErrors}`);

  const metaErrors = validateHelperSource(
    "demo/_helper.js",
    `/* @meta\n{"name":"demo/_helper"}\n*/\nfunction helperFn() { return 1; }`,
    validSibling,
  );
  assert.ok(metaErrors.some((e) => e.includes("@meta")), `expected @meta error, got ${metaErrors}`);

  const importErrors = validateHelperSource(
    "demo/_helper.js",
    `import fs from "node:fs";\nfunction helperFn() { return fs; }`,
    validSibling,
  );
  assert.ok(
    importErrors.some((e) => e.includes("ES module")),
    `expected ES module import error, got ${importErrors}`,
  );

  const exportErrors = validateHelperSource(
    "demo/_helper.js",
    `export function helperFn() { return 1; }`,
    validSibling,
  );
  assert.ok(
    exportErrors.some((e) => e.includes("ES module")),
    `expected ES module export error, got ${exportErrors}`,
  );

  const unclosedCommentErrors = validateHelperSource(
    "demo/_helper.js",
    `function helperFn() { return 1; }\n/* unclosed comment`,
    validSibling,
  );
  assert.ok(unclosedCommentErrors.length > 0, "expected unclosed block comment to fail validation");

  // Valid standalone script, but fails when concatenated inside the runtime try { ... } wrapper
  // because `const __err` or a stray block-scoped collision / top-level `await` or invalid wrapper interaction fails.
  const wrapperCollisionErrors = validateHelperSource(
    "demo/_helper.js",
    `function helperFn() { return 1; }\nconst dup = 1;`,
    [
      {
        relPath: "demo/broken-sibling.js",
        source: `/* @meta\n{"name":"demo/broken-sibling"}\n*/\nasync function() { return dup;`,
      },
    ],
  );
  assert.ok(
    wrapperCollisionErrors.some((e) => e.includes("runtime wrapper compilation failed")),
    `expected wrapper compilation error, got ${wrapperCollisionErrors}`,
  );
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
