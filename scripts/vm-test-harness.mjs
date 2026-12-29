/**
 * Shared zero-dependency VM test harness for bb-sites adapter tests.
 *
 * Reuses `HELPER_FILENAME`, `stripMeta`, and `buildRuntimeWrapperScript` from
 * `scripts/adapter-validation.mjs` so every VM test suite automatically loads
 * sibling `_helper.js` scripts in the same way as the bb-browser runtime.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  HELPER_FILENAME,
  stripMeta,
  buildRuntimeWrapperScript,
} from "./adapter-validation.mjs";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Normalize a cross-realm VM value into plain host-realm objects/arrays
 * for `assert.deepEqual`.
 */
export function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Build a mock `fetch` Response object supporting both positional
 * `jsonResponse(body, ok, status)` and options-object
 * `jsonResponse(body, { ok, status, headers, contentType })` call styles.
 */
export function jsonResponse(body, optionsOrOk = true, statusArg = 200) {
  let ok = true;
  let status = 200;
  let headersObj = null;
  let contentType = "application/json; charset=utf-8";

  if (optionsOrOk && typeof optionsOrOk === "object") {
    ok = optionsOrOk.ok ?? true;
    status = optionsOrOk.status ?? 200;
    headersObj = optionsOrOk.headers ?? null;
    if ("contentType" in optionsOrOk) {
      contentType = optionsOrOk.contentType;
    }
  } else {
    ok = optionsOrOk;
    status = statusArg;
  }

  const headers = {
    get(name) {
      const key = String(name).toLowerCase();
      if (headersObj) {
        for (const [k, v] of Object.entries(headersObj)) {
          if (k.toLowerCase() === key) return String(v);
        }
      }
      if (key === "content-type" && contentType != null) {
        return contentType;
      }
      return null;
    },
  };

  return {
    ok,
    status,
    headers,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

function buildVmContext(options = {}) {
  if (options.context) {
    return options.context;
  }
  const globals = {
    console,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    encodeURIComponent,
    decodeURIComponent,
    ...(options.globals || {}),
  };
  if (options.fetch !== undefined) {
    globals.fetch = options.fetch;
  }
  return vm.createContext(globals);
}

function evaluateAdapterInContext({ relPath, body, helperRelPath, helperSource, options = {} }) {
  const context = buildVmContext(options);
  if (helperSource) {
    vm.runInContext(helperSource, context, { filename: helperRelPath });
  }
  if (typeof options.onContextReady === "function") {
    options.onContextReady(context);
  }
  const adapter = vm.runInContext(`(${body})`, context, { filename: relPath });
  assert.equal(typeof adapter, "function", `${relPath}: adapter must evaluate to a function`);
  if (options.returnContext) {
    return { adapter, context };
  }
  return adapter;
}

/**
 * Asynchronously load an adapter (and its sibling `_helper.js` when present)
 * into a Node VM context.
 */
export async function loadAdapter(relPath, options = {}) {
  const fullPath = join(REPO_ROOT, relPath);
  const helperPath = join(dirname(fullPath), HELPER_FILENAME);
  const helperRelPath = join(dirname(relPath), HELPER_FILENAME);

  const [source, helperSource] = await Promise.all([
    readFile(fullPath, "utf8"),
    readFile(helperPath, "utf8").catch((err) => {
      if (err && err.code === "ENOENT") return "";
      throw err;
    }),
  ]);

  const body = stripMeta(source);
  return evaluateAdapterInContext({ relPath, body, helperRelPath, helperSource, options });
}

/**
 * Synchronously load an adapter (and its sibling `_helper.js` when present)
 * into a Node VM context.
 */
export function loadAdapterSync(relPath, options = {}) {
  const fullPath = join(REPO_ROOT, relPath);
  const helperPath = join(dirname(fullPath), HELPER_FILENAME);
  const helperRelPath = join(dirname(relPath), HELPER_FILENAME);

  const source = readFileSync(fullPath, "utf8");
  const helperSource = existsSync(helperPath) ? readFileSync(helperPath, "utf8") : "";
  const body = stripMeta(source);
  return evaluateAdapterInContext({ relPath, body, helperRelPath, helperSource, options });
}

/**
 * Execute an adapter with its sibling `_helper.js` using the runtime async IIFE
 * wrapper (`buildRuntimeWrapperScript`) inside a fresh or reusable VM context.
 */
export async function runAdapter(relPath, args = {}, options = {}) {
  const fullPath = join(REPO_ROOT, relPath);
  const helperPath = join(dirname(fullPath), HELPER_FILENAME);

  const [source, helperSource] = await Promise.all([
    readFile(fullPath, "utf8"),
    readFile(helperPath, "utf8").catch((err) => {
      if (err && err.code === "ENOENT") return "";
      throw err;
    }),
  ]);

  const body = stripMeta(source);
  const context = buildVmContext(options);
  const script = buildRuntimeWrapperScript(body, helperSource, JSON.stringify(args ?? {}));
  return await vm.runInContext(script, context, { filename: relPath });
}
