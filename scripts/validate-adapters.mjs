import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const SKIP_DIRS = new Set([
  "test",
  "fixtures",
  "scripts",
  ".git",
  ".github",
  "node_modules",
]);

const REQUIRED_META_KEYS = [
  "name",
  "description",
  "domain",
  "args",
  "readOnly",
  "example",
];

const META_BLOCK_RE = /\/\*\s*@meta\s*([\s\S]*?)\*\//;

function validateMeta(meta, expectedName, relPath, errors) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    errors.push(`${relPath}: @meta must be a JSON object`);
    return;
  }

  for (const key of REQUIRED_META_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(meta, key)) {
      errors.push(`${relPath}: missing required @meta key "${key}"`);
    }
  }

  for (const strKey of ["name", "description", "domain", "example"]) {
    if (
      Object.prototype.hasOwnProperty.call(meta, strKey) &&
      (typeof meta[strKey] !== "string" || meta[strKey].trim() === "")
    ) {
      errors.push(`${relPath}: @meta.${strKey} must be a non-empty string`);
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(meta, "args") &&
    (meta.args === null || typeof meta.args !== "object" || Array.isArray(meta.args))
  ) {
    errors.push(`${relPath}: @meta.args must be a JSON object`);
  }

  if (
    Object.prototype.hasOwnProperty.call(meta, "readOnly") &&
    typeof meta.readOnly !== "boolean"
  ) {
    errors.push(`${relPath}: @meta.readOnly must be a boolean`);
  }

  if (typeof meta.name === "string" && meta.name !== expectedName) {
    errors.push(
      `${relPath}: @meta.name "${meta.name}" does not match expected "${expectedName}"`
    );
  }
}

function validateAdapter(filePath, platform, fileName, errors) {
  const relPath = `${platform}/${fileName}`;
  const command = fileName.slice(0, -3);
  const expectedName = `${platform}/${command}`;
  const rawSource = fs.readFileSync(filePath, "utf8");
  const source = rawSource.replace(/^\uFEFF/, "");

  const metaMatch = source.match(META_BLOCK_RE);
  if (!metaMatch) {
    errors.push(`${relPath}: missing /* @meta { ... } */ header`);
  } else {
    try {
      const meta = JSON.parse(metaMatch[1]);
      validateMeta(meta, expectedName, relPath, errors);
    } catch (err) {
      errors.push(`${relPath}: invalid @meta JSON: ${err.message}`);
    }
  }

  const body = source.replace(META_BLOCK_RE, "").trim();
  if (!body) {
    errors.push(`${relPath}: empty adapter body after stripping @meta header`);
    return;
  }

  try {
    new vm.Script(`(\n${body}\n)`, { filename: relPath });
  } catch (err) {
    errors.push(`${relPath}: JavaScript syntax error: ${err.message}`);
  }
}

function validateHelper(filePath, platform, fileName, errors) {
  const relPath = `${platform}/${fileName}`;
  const rawSource = fs.readFileSync(filePath, "utf8");
  const source = rawSource.replace(/^\uFEFF/, "");

  try {
    new vm.Script(source, { filename: relPath });
  } catch (err) {
    errors.push(`${relPath}: helper JavaScript syntax error: ${err.message}`);
  }
}

function main() {
  const rootDir = process.argv[2]
    ? path.resolve(process.argv[2])
    : import.meta.dirname
      ? path.resolve(import.meta.dirname, "..")
      : process.cwd();

  const entries = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  const errors = [];
  let adapterCount = 0;
  let helperCount = 0;

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;

    const platform = entry.name;
    const platformDir = path.join(rootDir, platform);
    const files = fs
      .readdirSync(platformDir, { withFileTypes: true })
      .filter((f) => f.isFile() && f.name.endsWith(".js"))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const file of files) {
      const fullPath = path.join(platformDir, file.name);
      if (file.name === "_helper.js") {
        helperCount += 1;
        validateHelper(fullPath, platform, file.name, errors);
      } else {
        adapterCount += 1;
        validateAdapter(fullPath, platform, file.name, errors);
      }
    }
  }

  if (errors.length > 0) {
    console.error(
      `Adapter validation failed with ${errors.length} error(s) across ${adapterCount} adapters and ${helperCount} helper files:`
    );
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Validated ${adapterCount} adapters and ${helperCount} helper files: OK`
  );
}

main();
