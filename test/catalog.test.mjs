import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isBilingualDescription,
  runCatalog,
  scanCatalog,
} from "../scripts/catalog.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tempDirs = [];

function makeTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), "bb-sites-catalog-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop(), { recursive: true, force: true });
});

describe("bb-sites catalog validation", () => {
  it("validates bilingual description format", () => {
    assert.equal(
      isBilingualDescription("搜索 B站视频 (Search Bilibili videos: title, bvid)"),
      true,
    );
    assert.equal(isBilingualDescription("Fork GitHub 仓库 (Fork a GitHub repository)"), true);
    assert.equal(isBilingualDescription("Search Bilibili videos"), false);
    assert.equal(isBilingualDescription("搜索B站视频"), false);
    assert.equal(isBilingualDescription("获取 GitHub 仓库信息"), false);
    assert.equal(isBilingualDescription(""), false);
  });

  it("passes --check on the repository with all adapters and READMEs in sync", () => {
    const result = runCatalog({ repoRoot: REPO_ROOT, check: true });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.changedFiles, []);
    assert.ok(result.adapterCount >= 144, `Expected >= 144 adapters, got ${result.adapterCount}`);
    assert.ok(result.platformCount >= 50, `Expected >= 50 platforms, got ${result.platformCount}`);

    const enReadme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    const zhReadme = readFileSync(join(REPO_ROOT, "README.zh-CN.md"), "utf8");
    assert.match(enReadme, new RegExp(`\\*\\*${result.adapterCount} adapters\\*\\* across \\*\\*${result.platformCount} platforms\\*\\*`));
    assert.match(zhReadme, new RegExp(`\\*\\*${result.adapterCount} 个适配器\\*\\*，覆盖 \\*\\*${result.platformCount} 个平台\\*\\*`));
  });

  it("detects monolingual descriptions and README drift", () => {
    const root = makeTempRepo();
    mkdirSync(join(root, "demo"), { recursive: true });
    writeFileSync(
      join(root, "demo", "search.js"),
      `/* @meta\n{"name":"demo/search","description":"Search demo items","domain":"demo.example","args":{}}\n*/\nasync function() { return { ok: true }; }\n`,
      "utf8",
    );

    const scan = scanCatalog(root);
    assert.equal(scan.adapters.length, 1);
    assert.ok(
      scan.errors.some((e) => e.includes("must be bilingual")),
      `Expected bilingual validation error, got: ${scan.errors.join("; ")}`,
    );

    // Fix description and verify drift detection in --check mode
    writeFileSync(
      join(root, "demo", "search.js"),
      `/* @meta\n{"name":"demo/search","description":"搜索示例内容 (Search demo items: title, url)","domain":"demo.example","args":{}}\n*/\nasync function() { return { ok: true }; }\n`,
      "utf8",
    );
    const staleReadme = [
      "# Demo",
      "<!-- BEGIN:CATALOG_SUMMARY -->",
      "> **0 adapters** across **0 platforms** — and growing.",
      "<!-- END:CATALOG_SUMMARY -->",
      "<!-- BEGIN:CATALOG_TABLES -->",
      "<!-- END:CATALOG_TABLES -->",
    ].join("\n");
    writeFileSync(join(root, "README.md"), staleReadme, "utf8");
    writeFileSync(join(root, "README.zh-CN.md"), staleReadme, "utf8");

    const staleCheck = runCatalog({ repoRoot: root, check: true });
    assert.equal(staleCheck.changedFiles.length, 2);
    assert.ok(staleCheck.errors.some((e) => e.includes("README.md is out of date")));
    assert.ok(staleCheck.errors.some((e) => e.includes("README.zh-CN.md is out of date")));

    // Regenerate and verify --check passes
    const updated = runCatalog({ repoRoot: root, check: false });
    assert.deepEqual(updated.errors, []);
    const cleanCheck = runCatalog({ repoRoot: root, check: true });
    assert.deepEqual(cleanCheck.errors, []);
    assert.deepEqual(cleanCheck.changedFiles, []);
  });

  it("explicitly excludes fixtures directory and _helper.js files from catalog indexing", () => {
    const root = makeTempRepo();
    mkdirSync(join(root, "fixtures", "demo"), { recursive: true });
    writeFileSync(
      join(root, "fixtures", "demo", "sample.js"),
      `/* @meta\n{"name":"fixtures/sample","description":"示例 (Sample fixture)","domain":"demo.example","args":{}}\n*/\nasync function() { return {}; }\n`,
      "utf8",
    );
    mkdirSync(join(root, "demo"), { recursive: true });
    writeFileSync(
      join(root, "demo", "_helper.js"),
      `/* @meta\n{"name":"demo/_helper","description":"示例 (Accidental meta in helper)","domain":"demo.example","args":{}}\n*/\nfunction helperFn() { return 1; }\n`,
      "utf8",
    );
    writeFileSync(
      join(root, "demo", "search.js"),
      `/* @meta\n{"name":"demo/search","description":"搜索示例内容 (Search demo items: title, url)","domain":"demo.example","args":{}}\n*/\nasync function() { return { ok: true }; }\n`,
      "utf8",
    );

    const scan = scanCatalog(root);
    assert.deepEqual(scan.errors, []);
    assert.equal(scan.adapters.length, 1);
    assert.equal(scan.adapters[0].name, "demo/search");
  });
});
