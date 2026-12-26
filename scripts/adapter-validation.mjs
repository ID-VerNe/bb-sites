/**
 * Shared zero-dependency discovery and validation module for bb-sites adapters
 * and sibling `_helper.js` scripts.
 *
 * Uses only Node.js built-in modules so it runs identically on Windows, macOS,
 * and Linux without any package installation or build step.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

export const NON_SITE_DIRS = new Set([
  "fixtures",
  "node_modules",
  "scripts",
  "test",
]);

export const HELPER_FILENAME = "_helper.js";
export const META_REGEX = /\/\*\s*@meta\s*([\s\S]*?)\*\//;

const NON_CANONICAL_LIMIT_ARGS = new Set(["max", "limit"]);
const NON_CANONICAL_SEARCH_QUERY_ARGS = new Set(["keyword", "q"]);

// Matches top-level or statement-leading ES module `import` (excluding dynamic `import(...)`)
// and `export` statements after comments have been stripped.
const ESM_STATEMENT_RE = /^\s*(?:import\b(?!\s*\()|export\b)/m;

/**
 * Returns true if a top-level directory name represents a site platform directory.
 */
export function isSiteDir(dirName) {
  return !dirName.startsWith(".") && !NON_SITE_DIRS.has(dirName);
}

/**
 * Strip the leading `/* @meta ... *\/` block from an adapter source file.
 */
export function stripMeta(source) {
  return source.replace(META_REGEX, "").trim();
}

/**
 * Strip JS comments (line and block) for lightweight static checks such as
 * detecting ES module `import`/`export` statements without false positives in comments.
 */
function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\r\n]*/g, "");
}

/**
 * Build the runtime async IIFE wrapper shape used by bb-browser
 * (`packages/shared/src/site-wrapper.ts:buildSiteAdapterScript`).
 */
export function buildRuntimeWrapperScript(jsBody, helperScript = "", argsJson = "{}") {
  const helperPrefix = helperScript ? `${helperScript}\n` : "";
  return `(async function(){try{${helperPrefix}\nreturn await (${jsBody})(${argsJson});}catch(__err){return {error: String(__err)};}})()`;
}

/**
 * Discover all standalone site adapters (`<platform>/<command>.js`) and
 * shared platform helper scripts (`<platform>/_helper.js`) under `repoRoot`.
 */
export function discoverSiteFiles(repoRoot) {
  const topEntries = readdirSync(repoRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isSiteDir(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  const adapters = [];
  const helpers = [];
  const adaptersByPlatform = new Map();

  for (const dirEntry of topEntries) {
    const platform = dirEntry.name;
    const dirPath = join(repoRoot, platform);
    const files = readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const fileEntry of files) {
      const fileName = fileEntry.name;
      const filePath = join(dirPath, fileName);
      const relPath = `${platform}/${fileName}`;

      if (fileName === HELPER_FILENAME) {
        helpers.push({
          platform,
          fileName,
          relPath,
          filePath,
        });
        continue;
      }

      if (fileName.startsWith("_")) {
        continue;
      }

      const command = fileName.slice(0, -3);
      const adapter = {
        platform,
        command,
        fileName,
        name: `${platform}/${command}`,
        relPath,
        filePath,
      };
      adapters.push(adapter);
      if (!adaptersByPlatform.has(platform)) {
        adaptersByPlatform.set(platform, []);
      }
      adaptersByPlatform.get(platform).push(adapter);
    }
  }

  adapters.sort((a, b) => a.name.localeCompare(b.name));
  helpers.sort((a, b) => a.relPath.localeCompare(b.relPath));

  return { adapters, helpers, adaptersByPlatform };
}

/**
 * Validate a single standalone adapter's `@meta` contract and JS syntax.
 *
 * Options:
 *   - `checkCanonicalArgs` (boolean, default false): enforce canonical `query`/`count`
 *     naming conventions and verify body evaluates to a function.
 *   - `label` (string): display prefix for error messages (defaults to `expectedName`).
 */
export function validateAdapterSource(expectedName, source, options = {}) {
  const { checkCanonicalArgs = false, label = expectedName } = options;
  const errors = [];

  const metaMatch = source.match(META_REGEX);
  if (!metaMatch) {
    return [`${label}: missing /* @meta ... */ header`];
  }

  let meta;
  try {
    meta = JSON.parse(metaMatch[1]);
  } catch (err) {
    return [`${label}: invalid @meta JSON (${err.message})`];
  }

  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    return [`${label}: @meta must be a JSON object`];
  }

  if (typeof meta.name !== "string" || !meta.name.trim()) {
    errors.push(`${label}: missing required @meta.name`);
  } else if (meta.name !== expectedName) {
    errors.push(`${label}: @meta.name "${meta.name}" does not match "${expectedName}"`);
  }

  if (typeof meta.description !== "string" || !meta.description.trim()) {
    errors.push(`${label}: missing required @meta.description`);
  }

  if (typeof meta.domain !== "string" || !meta.domain.trim()) {
    errors.push(`${label}: missing required @meta.domain`);
  }

  if (typeof meta.args !== "object" || meta.args === null || Array.isArray(meta.args)) {
    errors.push(`${label}: missing or invalid required @meta.args (must be an object)`);
  }

  if (typeof meta.readOnly !== "boolean") {
    errors.push(`${label}: missing or invalid required @meta.readOnly (must be a boolean)`);
  }

  if (typeof meta.example !== "string" || !meta.example.trim()) {
    errors.push(`${label}: missing required @meta.example`);
  }

  if (checkCanonicalArgs) {
    const argNames =
      meta.args && typeof meta.args === "object" && !Array.isArray(meta.args)
        ? Object.keys(meta.args)
        : [];

    for (const argName of argNames) {
      if (NON_CANONICAL_LIMIT_ARGS.has(argName)) {
        errors.push(`${label}: non-canonical limit arg "${argName}" in @meta.args (use "count")`);
      }
    }

    if (expectedName.endsWith("/search")) {
      for (const argName of argNames) {
        if (NON_CANONICAL_SEARCH_QUERY_ARGS.has(argName)) {
          errors.push(`${label}: non-canonical search arg "${argName}" in @meta.args (use "query")`);
        }
      }
      if (!argNames.includes("query")) {
        errors.push(`${label}: search adapter must declare canonical "query" arg in @meta.args`);
      }
      if (!argNames.includes("count")) {
        errors.push(`${label}: search adapter must declare canonical "count" arg in @meta.args`);
      }
    }
  }

  const body = stripMeta(source);
  if (!body) {
    errors.push(`${label}: adapter body is empty`);
  } else {
    try {
      new vm.Script(`(${body})`, { filename: label });
      if (checkCanonicalArgs) {
        const fn = new Function(`return (${body});`)();
        if (typeof fn !== "function") {
          errors.push(`${label}: adapter body must evaluate to a function`);
        }
      }
    } catch (err) {
      errors.push(`${label}: syntax error in adapter body (${err.message})`);
    }
  }

  return errors;
}

/**
 * Validate a `<platform>/_helper.js` script:
 *   1. Non-empty content
 *   2. No `/* @meta ... *\/` header
 *   3. No top-level ES module `import`/`export` statements
 *   4. Standalone compilation via `vm.Script`
 *   5. Runtime async IIFE wrapper compilation concatenated with every sibling adapter
 *      (or with a placeholder adapter body when `siblingAdapters` is empty)
 *
 * `siblingAdapters` entries may supply `{ relPath, source }` or `{ relPath, filePath }`.
 */
export function validateHelperSource(relPath, source, siblingAdapters = []) {
  const errors = [];

  if (typeof source !== "string" || !source.trim()) {
    return [`${relPath}: helper file is empty`];
  }

  if (META_REGEX.test(source)) {
    errors.push(`${relPath}: _helper.js must not contain a /* @meta ... */ header`);
  }

  const commentStripped = stripJsComments(source);
  const hasEsmSyntax = ESM_STATEMENT_RE.test(commentStripped);
  if (hasEsmSyntax) {
    errors.push(`${relPath}: _helper.js must not contain ES module import/export statements`);
  }

  let standaloneOk = false;
  try {
    new vm.Script(source, { filename: relPath });
    standaloneOk = true;
  } catch (err) {
    if (!hasEsmSyntax) {
      if (/Cannot use import statement outside a module|Unexpected token 'export'/i.test(err.message)) {
        errors.push(`${relPath}: _helper.js must not contain ES module import/export statements (${err.message})`);
      } else {
        errors.push(`${relPath}: syntax error in helper (${err.message})`);
      }
    }
  }

  if (!standaloneOk) {
    return errors;
  }

  if (siblingAdapters.length === 0) {
    const wrapped = buildRuntimeWrapperScript("async function(){}", source);
    try {
      new vm.Script(wrapped, { filename: `${relPath} (wrapper)` });
    } catch (err) {
      errors.push(`${relPath}: runtime wrapper compilation failed (${err.message})`);
    }
    return errors;
  }

  for (const sibling of siblingAdapters) {
    const siblingSource =
      typeof sibling.source === "string"
        ? sibling.source
        : readFileSync(sibling.filePath, "utf8");
    const adapterBody = stripMeta(siblingSource);
    if (!adapterBody) continue;
    const wrapped = buildRuntimeWrapperScript(adapterBody, source);
    try {
      new vm.Script(wrapped, { filename: `${relPath} + ${sibling.relPath}` });
    } catch (err) {
      errors.push(`${relPath} + ${sibling.relPath}: runtime wrapper compilation failed (${err.message})`);
    }
  }

  return errors;
}
