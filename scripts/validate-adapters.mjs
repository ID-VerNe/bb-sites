#!/usr/bin/env node
/**
 * Validate all bb-sites adapters and sibling `_helper.js` scripts against the AGENTS.md contract:
 *   - Valid JSON inside `/* @meta ... *\/`
 *   - All six required `@meta` fields: name, description, domain, args, readOnly, example
 *   - `name` matches `<platform>/<command>`
 *   - Stripped adapter body compiles as an expression via `vm.Script`
 *   - `_helper.js` files are validated for non-empty content, no `@meta`, no ES module syntax,
 *     standalone `vm.Script` compilation, and runtime IIFE wrapper compilation with sibling adapters
 *
 * Uses only Node.js built-ins and works identically on Windows, macOS, and Linux.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverSiteFiles,
  validateAdapterSource,
  validateHelperSource,
} from "./adapter-validation.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

function main() {
  const { adapters, helpers, adaptersByPlatform } = discoverSiteFiles(REPO_ROOT);
  const allErrors = [];

  for (const adapter of adapters) {
    const source = readFileSync(adapter.filePath, "utf8");
    const errors = validateAdapterSource(adapter.name, source, { label: adapter.relPath });
    allErrors.push(...errors);
  }

  for (const helper of helpers) {
    const source = readFileSync(helper.filePath, "utf8");
    const siblings = adaptersByPlatform.get(helper.platform) || [];
    const errors = validateHelperSource(helper.relPath, source, siblings);
    allErrors.push(...errors);
  }

  if (allErrors.length > 0) {
    console.error(
      `Validation failed (${allErrors.length} error(s) across ${adapters.length} adapters and ${helpers.length} _helper.js file(s)):`,
    );
    for (const error of allErrors) {
      console.error(`  - ${error}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Validated ${adapters.length} adapters and ${helpers.length} _helper.js file(s) successfully (0 errors).`,
  );
}

main();
