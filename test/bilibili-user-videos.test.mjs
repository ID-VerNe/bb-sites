import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// Shell mock regression tests for bilibili/user-videos.sh.
// Run: node --test test/bilibili-user-videos.test.mjs

const execFileAsync = promisify(execFile);
const SCRIPT_PATH = fileURLToPath(new URL("../bilibili/user-videos.sh", import.meta.url));

const SAMPLE_SNAPSHOT = [
  'rootWebArea "测试UP主投稿视频-测试UP主视频分享-哔哩哔哩视频"',
  '  link "Video One \ue015 1.2万 \ue017 340 05:12" [ref=e1]',
  '    /url: //www.bilibili.com/video/BV1abc123456',
  '  link "Video Two \ue015 500 \ue017 12 03:00" [ref=e2]',
  '    /url: //www.bilibili.com/video/BV1def654321',
].join("\n");

async function runUserVideosWithMock({ args, evalOutputs, snapshotOutput = SAMPLE_SNAPSHOT }) {
  const dir = await mkdtemp(join(tmpdir(), "bb-bili-test-"));
  const logFile = join(dir, "calls.log");
  const counterFile = join(dir, "eval_idx");
  const outputsFile = join(dir, "eval_outputs.json");
  const snapshotFile = join(dir, "snapshot.txt");

  await writeFile(outputsFile, JSON.stringify(evalOutputs), "utf8");
  await writeFile(snapshotFile, snapshotOutput, "utf8");
  await writeFile(counterFile, "0", "utf8");

  const mockBin = join(dir, "bb-browser");
  const mockScript = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + "\\n");
if (args[0] === "open") {
  process.exit(0);
}
if (args[0] === "eval") {
  const outputs = JSON.parse(fs.readFileSync(${JSON.stringify(outputsFile)}, "utf8"));
  const idx = parseInt(fs.readFileSync(${JSON.stringify(counterFile)}, "utf8"), 10);
  fs.writeFileSync(${JSON.stringify(counterFile)}, String(idx + 1));
  const out = idx < outputs.length ? outputs[idx] : (outputs[outputs.length - 1] || "");
  if (out) process.stdout.write(out + "\\n");
  process.exit(0);
}
if (args[0] === "snapshot") {
  process.stdout.write(fs.readFileSync(${JSON.stringify(snapshotFile)}, "utf8"));
  process.exit(0);
}
process.exit(0);
`;
  await writeFile(mockBin, mockScript, "utf8");
  await chmod(mockBin, 0o755);

  try {
    const { stdout, stderr } = await execFileAsync("bash", [SCRIPT_PATH, ...args], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        BB_POLL_INTERVAL: "0.01",
      },
    });
    const logLines = (await readFile(logFile, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    return { json: JSON.parse(stdout), stderr, calls: logLines };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("bilibili/user-videos.sh has no unconditional sleep 3 or sleep 2", async () => {
  const source = await readFile(SCRIPT_PATH, "utf8");
  assert.doesNotMatch(source, /^\s*sleep\s+[23]\s*$/m);
});

test("bilibili/user-videos.sh default pubdate skips sort click and finishes on first ready poll", async () => {
  const { json, calls } = await runUserVideosWithMock({
    args: ["1532165", "--count", "2"],
    evalOutputs: ['"ready:BV1abc123456"'],
  });

  assert.equal(json.mid, "1532165");
  assert.equal(json.order, "pubdate");
  assert.equal(json.count, 2);
  assert.equal(json.videos[0].bvid, "BV1abc123456");

  const evalCalls = calls.filter((c) => c[0] === "eval");
  assert.equal(evalCalls.length, 1, "pubdate must run only the readiness poll and skip sort click");
  assert.ok(!evalCalls[0][1].includes("e.click()"));
});

test("bilibili/user-videos.sh polls until slow page becomes ready and stops immediately on empty state", async () => {
  // Slow page becomes ready on 3rd poll
  const slow = await runUserVideosWithMock({
    args: ["1532165"],
    evalOutputs: ["", "", '"ready:BV1abc123456"'],
  });
  assert.equal(slow.calls.filter((c) => c[0] === "eval").length, 3);
  assert.equal(slow.json.count, 2);

  // Empty state stops on 1st poll and skips sort click even for --order click
  const empty = await runUserVideosWithMock({
    args: ["1532165", "--order", "click"],
    evalOutputs: ['"empty"'],
    snapshotOutput: 'rootWebArea "测试UP主投稿视频"\n  text "还没有投稿"',
  });
  assert.equal(empty.calls.filter((c) => c[0] === "eval").length, 1);
  assert.equal(empty.json.count, 0);
});

test("bilibili/user-videos.sh clicks sort button and polls boundedly for click and stow orders", async () => {
  // --order click: ready -> click 最多播放 -> poll 1 empty -> poll 2 updated
  const clickRun = await runUserVideosWithMock({
    args: ["1532165", "--order", "click"],
    evalOutputs: ['"ready:BV1abc123456"', "", "", '"updated"'],
  });
  const clickEvals = clickRun.calls.filter((c) => c[0] === "eval");
  assert.equal(clickEvals.length, 4);
  assert.ok(clickEvals[1][1].includes("最多播放"));
  assert.ok(clickEvals[1][1].includes("e.click()"));
  assert.equal(clickRun.json.order, "click");

  // --order stow timeout cap: ready (1) + click (1) + 12 sort polls = 14 eval calls
  const stowTimeout = await runUserVideosWithMock({
    args: ["1532165", "--order", "stow"],
    evalOutputs: ['"ready:BV1abc123456"', "", ""],
  });
  const stowEvals = stowTimeout.calls.filter((c) => c[0] === "eval");
  assert.equal(stowEvals.length, 14);
  assert.ok(stowEvals[1][1].includes("最多收藏"));
  assert.equal(stowTimeout.json.order, "stow");
});

async function runUserVideosExpectFailure(args) {
  const dir = await mkdtemp(join(tmpdir(), "bb-bili-sec-"));
  const logFile = join(dir, "calls.log");
  const mockBin = join(dir, "bb-browser");
  const mockScript = `#!/usr/bin/env node
const fs = require("fs");
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(process.argv.slice(2)) + "\\n");
process.exit(0);
`;
  await writeFile(mockBin, mockScript, "utf8");
  await chmod(mockBin, 0o755);

  try {
    let failed = false;
    let stderr = "";
    try {
      await execFileAsync("bash", [SCRIPT_PATH, ...args], {
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          BB_POLL_INTERVAL: "0.01",
        },
      });
    } catch (err) {
      failed = true;
      stderr = String(err.stderr || "");
      assert.notEqual(err.code, 0);
    }
    assert.equal(failed, true, `expected non-zero exit for args: ${JSON.stringify(args)}`);
    let logContent = "";
    try {
      logContent = await readFile(logFile, "utf8");
    } catch {}
    assert.equal(logContent.trim(), "", `must not invoke bb-browser for args: ${JSON.stringify(args)}`);
    assert.ok(stderr.trim().length > 0, `expected error message on stderr for args: ${JSON.stringify(args)}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("bilibili/user-videos.sh rejects non-numeric mid, invalid count, and missing option values before calling bb-browser", async () => {
  for (const badMid of [
    "../canary?injected=1#",
    "1532165/../../x",
    "1532165&a=1",
    "-1532165",
    " 1532165",
    "1532165 ",
    "abc",
  ]) {
    await runUserVideosExpectFailure([badMid]);
  }

  for (const badCount of ["0", "-1", "abc", "05", "5&a=1"]) {
    await runUserVideosExpectFailure(["1532165", "--count", badCount]);
  }

  await runUserVideosExpectFailure(["1532165", "--order"]);
  await runUserVideosExpectFailure(["1532165", "--count"]);
});
