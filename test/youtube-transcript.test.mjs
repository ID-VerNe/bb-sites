import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// VM regression tests for youtube/transcript.js bounded DOM condition waits.
// Run: node --test test/youtube-transcript.test.mjs

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeSegment(timeText, text) {
  return {
    textContent: `${timeText} ${text}`,
    querySelector(sel) {
      if (sel === ".segment-timestamp") return { textContent: timeText };
      if (sel === ".segment-text") return { textContent: text };
      return null;
    },
  };
}

async function loadYouTubeTranscript({
  href = "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  tracks = [{ languageCode: "en", name: { simpleText: "English" }, kind: "manual" }],
  panel,
  useFakeClock = true,
}) {
  const source = await readFile(new URL("../youtube/transcript.js", import.meta.url), "utf8");
  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();

  let now = 1000;
  const sleeps = [];
  const fakeDate = { now: () => now };
  const fakeSetTimeout = (fn, ms) => {
    sleeps.push(ms);
    now += ms;
    fn();
    return 0;
  };

  const context = vm.createContext({
    location: { href },
    window: {
      ytInitialPlayerResponse: {
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: tracks,
          },
        },
      },
    },
    document: {
      querySelector(sel) {
        if (sel.includes("engagement-panel-searchable-transcript")) return panel;
        return null;
      },
    },
    Date: useFakeClock ? fakeDate : Date,
    setTimeout: useFakeClock ? fakeSetTimeout : setTimeout,
    console,
  });

  const fn = vm.runInContext("(" + body + ")", context, { filename: "youtube/transcript.js" });
  return { adapter: fn, sleeps };
}

test("youtube/transcript.js has valid @meta, compiles cleanly, and avoids fixed 2000ms/500ms sleeps", async () => {
  const source = await readFile(new URL("../youtube/transcript.js", import.meta.url), "utf8");
  const metaMatch = source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//);
  assert.ok(metaMatch);
  const meta = JSON.parse(metaMatch[1]);
  assert.equal(meta.name, "youtube/transcript");
  assert.equal(meta.domain, "www.youtube.com");
  assert.equal(meta.readOnly, true);

  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  assert.equal(typeof new Function("return (" + body + ")")(), "function");
  assert.doesNotMatch(source, /setTimeout\s*\(\s*r\s*,\s*(2000|500)\s*\)/);
});

test("youtube/transcript.js returns immediately with 0 sleeps when panel is already expanded", async () => {
  const panel = {
    visibility: "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED",
    getAttribute(k) {
      return k === "visibility" ? this.visibility : null;
    },
    setAttribute(k, v) {
      if (k === "visibility") this.visibility = v;
    },
    querySelectorAll(sel) {
      if (sel === "ytd-transcript-segment-renderer") {
        return [makeSegment("0:05", "Hello world"), makeSegment("1:02", "Second line")];
      }
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const { adapter, sleeps } = await loadYouTubeTranscript({ panel });
  const res = plain(await adapter({}));
  assert.deepEqual(sleeps, []);
  assert.equal(res.videoId, "dQw4w9WgXcQ");
  assert.equal(res.segmentCount, 2);
  assert.equal(res.segments[1].start, 62);
  assert.equal(panel.visibility, "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED");
});

test("youtube/transcript.js expands hidden panel and polls at 50ms until segments appear, then restores hidden state", async () => {
  let segmentChecks = 0;
  const panel = {
    visibility: "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN",
    getAttribute(k) {
      return k === "visibility" ? this.visibility : null;
    },
    setAttribute(k, v) {
      if (k === "visibility") this.visibility = v;
    },
    querySelectorAll(sel) {
      if (sel === "ytd-transcript-segment-renderer") {
        segmentChecks++;
        return segmentChecks >= 3 ? [makeSegment("0:10", "Loaded after 2 ticks")] : [];
      }
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const { adapter, sleeps } = await loadYouTubeTranscript({ panel });
  const res = plain(await adapter({}));
  assert.deepEqual(sleeps, [50, 50]);
  assert.equal(res.segmentCount, 1);
  assert.equal(res.segments[0].text, "Loaded after 2 ticks");
  assert.equal(panel.visibility, "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN");
});

test("youtube/transcript.js caps empty panel wait at 2000ms and restores visibility", async () => {
  const panel = {
    visibility: "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN",
    getAttribute(k) {
      return k === "visibility" ? this.visibility : null;
    },
    setAttribute(k, v) {
      if (k === "visibility") this.visibility = v;
    },
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const { adapter, sleeps } = await loadYouTubeTranscript({ panel });
  const res = plain(await adapter({}));
  assert.equal(res.error, "No transcript segments loaded");
  assert.equal(panel.visibility, "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN");
  const totalWait = sleeps.reduce((a, b) => a + b, 0);
  assert.equal(totalWait, 2000);
  assert.ok(sleeps.every((ms) => ms <= 50));
});

test("youtube/transcript.js switches language using bounded 50ms polls for menu and segment update", async () => {
  let menuOpenTicks = 0;
  let menuOpened = false;
  let langClicked = false;
  let langTicks = 0;

  const tracks = [
    { languageCode: "en", name: { simpleText: "English" }, kind: "manual" },
    { languageCode: "ja", name: { simpleText: "Japanese" }, kind: "manual" },
  ];

  const jaItem = {
    textContent: "Japanese",
    getAttribute: () => "false",
    click() {
      langClicked = true;
    },
  };
  const menuBtn = {
    click() {
      menuOpened = true;
    },
  };

  const panel = {
    visibility: "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED",
    getAttribute(k) {
      return k === "visibility" ? this.visibility : null;
    },
    setAttribute(k, v) {
      if (k === "visibility") this.visibility = v;
    },
    querySelector(sel) {
      if (sel.includes("#menu button")) return menuBtn;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes("tp-yt-paper-item")) {
        if (!menuOpened) return [];
        menuOpenTicks++;
        return menuOpenTicks >= 2 ? [{ textContent: "English", getAttribute: () => "true", click() {} }, jaItem] : [];
      }
      if (sel === "ytd-transcript-segment-renderer") {
        if (langClicked) {
          langTicks++;
          if (langTicks >= 2) {
            return [makeSegment("0:01", "こんにちは")];
          }
        }
        return [makeSegment("0:01", "Hello")];
      }
      return [];
    },
  };

  const { adapter, sleeps } = await loadYouTubeTranscript({ panel, tracks });
  const res = plain(await adapter({ lang: "ja" }));
  assert.equal(res.language, "ja");
  assert.equal(res.languageName, "Japanese");
  assert.equal(res.segments[0].text, "こんにちは");
  // 1 poll tick for menu items + 1 poll tick for segment update = 100ms total instead of 2500ms
  assert.deepEqual(sleeps, [50, 50]);
});
