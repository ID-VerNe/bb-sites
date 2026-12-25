#!/usr/bin/env node
/**
 * Validate all bb-sites adapters against the AGENTS.md contract:
 *   - Valid JSON inside `/* @meta ... *\/`
 *   - All six required `@meta` fields: name, description, domain, args, readOnly, example
 *   - `name` matches `<platform>/<command>`
 *   - Stripped adapter body compiles as an expression via `vm.Script`
 *   - `_helper.js` files are ignored (not standalone adapters)
 *
 * Uses only Node.js built-ins and works identically on Windows, macOS, and Linux.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

const NON_SITE_DIRS = new Set([
  "fixtures",
  "node_modules",
  "scripts",
  "test",
]);

const META_REGEX = /\/\*\s*@meta\s*([\s\S]*?)\*\//;

function validateAdapter(filePath, platform, fileName) {
  const relPath = `${platform}/${fileName}`;
  const expectedName = `${platform}/${fileName.slice(0, -3)}`;
  const errors = [];

  const source = readFileSync(filePath, "utf8");
  const match = source.match(META_REGEX);
  if (!match) {
    errors.push(`${relPath}: missing /* @meta ... */ header`);
    return errors;
  }

  let meta;
  try {
    meta = JSON.parse(match[1]);
  } catch (err) {
    errors.push(`${relPath}: invalid @meta JSON (${err.message})`);
    return errors;
  }

  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    errors.push(`${relPath}: @meta must be a JSON object`);
    return errors;
  }

  if (typeof meta.name !== "string" || !meta.name.trim()) {
    errors.push(`${relPath}: missing required @meta.name`);
  } else if (meta.name !== expectedName) {
    errors.push(`${relPath}: @meta.name "${meta.name}" does not match "${expectedName}"`);
  }

  if (typeof meta.description !== "string" || !meta.description.trim()) {
    errors.push(`${relPath}: missing required @meta.description`);
  }

  if (typeof meta.domain !== "string" || !meta.domain.trim()) {
    errors.push(`${relPath}: missing required @meta.domain`);
  }

  if (typeof meta.args !== "object" || meta.args === null || Array.isArray(meta.args)) {
    errors.push(`${relPath}: missing or invalid required @meta.args (must be an object)`);
  }

  if (typeof meta.readOnly !== "boolean") {
    errors.push(`${relPath}: missing or invalid required @meta.readOnly (must be a boolean)`);
  }

  if (typeof meta.example !== "string" || !meta.example.trim()) {
    errors.push(`${relPath}: missing required @meta.example`);
  }

  const body = source.replace(META_REGEX, "").trim();
  if (!body) {
    errors.push(`${relPath}: adapter body is empty`);
  } else {
    try {
      new vm.Script(`(${body})`, { filename: relPath });
    } catch (err) {
      errors.push(`${relPath}: syntax error in adapter body (${err.message})`);
    }
  }

  return errors;
}

function main() {
  const topEntries = readdirSync(REPO_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !NON_SITE_DIRS.has(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  let adapterCount = 0;
  let helperCount = 0;
  const allErrors = [];

  for (const dirEntry of topEntries) {
    const dirPath = join(REPO_ROOT, dirEntry.name);
    const files = readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const fileEntry of files) {
      if (fileEntry.name === "_helper.js") {
        helperCount += 1;
        continue;
      }
      adapterCount += 1;
      const errors = validateAdapter(join(dirPath, fileEntry.name), dirEntry.name, fileEntry.name);
      allErrors.push(...errors);
    }
  }

  if (allErrors.length > 0) {
    console.error(`Adapter validation failed (${allErrors.length} error(s) across ${adapterCount} adapters):`);
    for (const error of allErrors) {
      console.error(`  - ${error}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`Validated ${adapterCount} adapters successfully (0 errors, ignored ${helperCount} _helper.js file(s)).`);
}

main();
