import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// VM regression tests for sohu/user_posts.js incremental parsing, reflow avoidance, and bounded scrolling.
// Run: node --test test/sohu-user-posts.test.mjs

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeCard({ id, suffix = "12345", title, dateText, reads = "100", comments = "5", cover = "//img.sohu.com/a.jpg", onQuery }) {
  const imgEl = cover ? { src: cover, dataset: {} } : null;
  const anchorEl = {
    href: `https://www.sohu.com/a/${id}_${suffix}`,
    querySelector(sel) {
      if (sel === "img") return imgEl;
      return null;
    },
  };
  const extraItems = [
    { textContent: dateText },
    { textContent: String(reads) },
    { textContent: String(comments) },
  ];
  const extraListEl = {
    querySelectorAll(sel) {
      if (sel === ".extra-info-item") return extraItems;
      return [];
    },
  };
  const titleEl = { textContent: title };
  return {
    nextElementSibling: null,
    parentElement: null,
    querySelector(sel) {
      if (onQuery) onQuery(id, sel);
      if (sel === 'a[href*="sohu.com/a/"]') return anchorEl;
      if (sel === ".extra-info-list") return extraListEl;
      if (sel === ".item-text-content-title") return titleEl;
      return null;
    },
  };
}

async function loadSohuAdapter({ cardsRef, footersRef = [], onScroll, xptInUrl = "test-xpt" }) {
  const source = await readFile(new URL("../sohu/user_posts.js", import.meta.url), "utf8");
  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();

  let innerTextReads = 0;
  const docBody = {};
  Object.defineProperty(docBody, "innerText", {
    get() {
      innerTextReads++;
      throw new Error("document.body.innerText must not be read");
    },
  });

  const doc = {
    body: docBody,
    querySelectorAll(sel) {
      if (sel === ".TPLImageTextFeedItem") return cardsRef();
      if (sel.includes(".feed-footer")) return typeof footersRef === "function" ? footersRef() : footersRef;
      return [];
    },
  };

  let scrollCount = 0;
  const win = {
    scrollBy(x, y) {
      scrollCount++;
      if (onScroll) onScroll(scrollCount, x, y);
    },
    getComputedStyle() {
      throw new Error("getComputedStyle must not be called");
    },
  };

  const context = vm.createContext({
    document: doc,
    window: win,
    location: { search: xptInUrl ? `?xpt=${encodeURIComponent(xptInUrl)}` : "" },
    URLSearchParams,
    Date,
    Set,
    console,
    setTimeout: (fn) => {
      fn();
      return 0;
    },
  });

  const fn = vm.runInContext("(" + body + ")", context, { filename: "sohu/user_posts.js" });
  return {
    adapter: fn,
    getScrollCount: () => scrollCount,
    getInnerTextReads: () => innerTextReads,
  };
}

test("sohu/user_posts.js has valid @meta, compiles cleanly, and does not use innerText or getComputedStyle", async () => {
  const source = await readFile(new URL("../sohu/user_posts.js", import.meta.url), "utf8");
  const metaMatch = source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//);
  assert.ok(metaMatch, "Expected @meta block");
  const meta = JSON.parse(metaMatch[1]);
  assert.equal(meta.name, "sohu/user_posts");
  assert.equal(meta.domain, "mp.sohu.com");
  assert.equal(meta.readOnly, true);

  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  const fn = new Function("return (" + body + ")")();
  assert.equal(typeof fn, "function");

  assert.doesNotMatch(source, /\.innerText\b/);
  assert.doesNotMatch(source, /\bgetComputedStyle\b/);
});

test("sohu/user_posts.js scans 500 cards in O(N) without innerText reflows", async () => {
  const BATCH_SIZE = 10;
  const TOTAL_CARDS = 500;
  let anchorQueries = 0;
  const cards = [];

  const appendBatch = (startIdx) => {
    for (let i = startIdx; i < Math.min(startIdx + BATCH_SIZE, TOTAL_CARDS); i++) {
      cards.push(
        makeCard({
          id: String(100000 + i),
          title: `Article ${i}`,
          dateText: "刚刚",
          reads: i * 10,
          comments: i,
          onQuery(_id, sel) {
            if (sel === 'a[href*="sohu.com/a/"]') anchorQueries++;
          },
        })
      );
    }
  };
  appendBatch(0);

  let endMarkerVisible = false;
  const footerEl = {
    style: { display: "none" },
    textContent: "暂无更多内容",
  };

  const { adapter, getInnerTextReads } = await loadSohuAdapter({
    cardsRef: () => cards,
    footersRef: () => [footerEl],
    onScroll() {
      if (cards.length < TOTAL_CARDS) {
        appendBatch(cards.length);
      } else if (!endMarkerVisible) {
        endMarkerVisible = true;
        footerEl.style.display = "block";
      }
    },
  });

  const res = plain(await adapter({ xpt: "abc", days: "90" }));
  assert.equal(getInnerTextReads(), 0);
  assert.equal(res.reached_end, true);
  assert.equal(res.count, TOTAL_CARDS);
  assert.equal(res.articles.length, TOTAL_CARDS);
  assert.equal(anchorQueries, TOTAL_CARDS, `Expected O(N) = ${TOTAL_CARDS} card scans, got ${anchorQueries}`);
  assert.equal(res.articles[0].cover, "https://img.sohu.com/a.jpg");
  assert.equal(res.articles[0].url, "https://www.sohu.com/a/100000_12345");
});

test("sohu/user_posts.js stops immediately on date cutoff and ignores hidden end-of-feed markers", async () => {
  const cards = [
    makeCard({ id: "1", title: "Recent 1", dateText: "今天 刚刚" }),
    makeCard({ id: "2", title: "Recent 2", dateText: "昨天" }),
  ];
  const hiddenSibling = { hidden: true, textContent: "暂无更多内容" };
  cards[1].nextElementSibling = hiddenSibling;

  const { adapter, getScrollCount } = await loadSohuAdapter({
    cardsRef: () => cards,
    onScroll() {
      cards[1].nextElementSibling = null;
      cards.push(
        makeCard({ id: "3", title: "Recent 3", dateText: "2天前" }),
        makeCard({ id: "4", title: "Too Old", dateText: "2020.01.01" }),
        makeCard({ id: "5", title: "After Cutoff", dateText: "刚刚" })
      );
    },
  });

  const res = plain(await adapter({ xpt: "abc", days: "30" }));
  assert.equal(getScrollCount(), 1, "Hidden marker must not stop scrolling early");
  assert.equal(res.reached_end, false);
  assert.deepEqual(
    res.articles.map((a) => a.id),
    ["1", "2", "3"]
  );
});

test("sohu/user_posts.js handles DOM list shrinking via processedIndex clamping and stall fallback", async () => {
  let cards = [
    makeCard({ id: "10", title: "A", dateText: "刚刚" }),
    makeCard({ id: "11", title: "B", dateText: "刚刚" }),
    makeCard({ id: "12", title: "C", dateText: "刚刚" }),
  ];

  const { adapter } = await loadSohuAdapter({
    cardsRef: () => cards,
    onScroll(step) {
      if (step === 1) {
        // Simulate virtualized list trimming earlier nodes so length shrinks from 3 -> 2
        cards = [
          makeCard({ id: "12", title: "C", dateText: "刚刚" }),
          makeCard({ id: "13", title: "D", dateText: "刚刚" }),
        ];
      }
      // Subsequent scrolls add no new cards -> triggers noNewCount >= 2 stall fallback
    },
  });

  const res = plain(await adapter({ xpt: "abc", days: "90" }));
  assert.equal(res.reached_end, true);
  assert.deepEqual(
    res.articles.map((a) => a.id),
    ["10", "11", "12", "13"]
  );
});

test("sohu/user_posts.js caps unbounded scrolling at MAX_SCROLL_STEPS and returns reached_end: false", async () => {
  let nextId = 1;
  const cards = [makeCard({ id: String(nextId++), title: "Post 1", dateText: "刚刚" })];

  const { adapter, getScrollCount } = await loadSohuAdapter({
    cardsRef: () => cards,
    onScroll() {
      cards.push(makeCard({ id: String(nextId++), title: `Post ${nextId}`, dateText: "刚刚" }));
    },
  });

  const res = plain(await adapter({ xpt: "abc", days: "90" }));
  assert.equal(res.reached_end, false);
  assert.equal(res.count, 200);
  assert.equal(getScrollCount(), 199);
});

test("sohu/user_posts.js eliminates fixed 1500ms sleeps and settles 20 scroll appends under 3s with observer cleanup", async () => {
  const source = await readFile(new URL("../sohu/user_posts.js", import.meta.url), "utf8");
  assert.doesNotMatch(
    source,
    /await\s+new\s+Promise\s*\(\s*r\s*=>\s*setTimeout\s*\(\s*r\s*,\s*1500\s*\)\s*\)/,
    "sohu/user_posts.js must not contain unconditional 1500ms setTimeout sleeps"
  );

  const body = source.replace(/\/\*\s*@meta[\s\S]*?\*\//, "").trim();
  const cards = [makeCard({ id: "1", title: "Initial Post", dateText: "刚刚" })];
  const footerEl = { style: { display: "none" }, textContent: "暂无更多内容" };
  let totalScrolls = 0;
  const SCROLL_BATCHES = 20;

  let activeObservers = 0;
  let totalObserversCreated = 0;
  const observerInstances = new Set();

  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._connected = false;
      totalObserversCreated++;
    }
    observe() {
      if (!this._connected) {
        this._connected = true;
        activeObservers++;
        observerInstances.add(this);
      }
    }
    disconnect() {
      if (this._connected) {
        this._connected = false;
        activeObservers--;
        observerInstances.delete(this);
      }
    }
  }

  function triggerMutation() {
    for (const obs of Array.from(observerInstances)) {
      obs._cb([{ type: "childList" }], obs);
    }
  }

  const doc = {
    body: {},
    querySelectorAll(sel) {
      if (sel === ".TPLImageTextFeedItem") return cards;
      if (sel.includes(".feed-footer")) return [footerEl];
      return [];
    },
  };

  const win = {
    scrollBy() {
      totalScrolls++;
      const batchIndex = totalScrolls;
      setTimeout(() => {
        if (batchIndex <= SCROLL_BATCHES) {
          cards.push(makeCard({ id: String(batchIndex + 1), title: `Post ${batchIndex + 1}`, dateText: "刚刚" }));
          if (batchIndex === SCROLL_BATCHES) {
            footerEl.style.display = "block";
          }
          triggerMutation();
        }
      }, 10);
    },
  };

  const context = vm.createContext({
    document: doc,
    window: win,
    location: { search: "?xpt=bench-xpt" },
    MutationObserver: MockMutationObserver,
    URLSearchParams,
    Date,
    Set,
    console,
    setTimeout,
    clearTimeout,
  });

  const adapter = vm.runInContext("(" + body + ")", context, { filename: "sohu/user_posts.js" });
  const t0 = Date.now();
  const res = plain(await adapter({ xpt: "bench-xpt", days: "90" }));
  const elapsed = Date.now() - t0;

  assert.equal(res.reached_end, true);
  assert.equal(res.count, SCROLL_BATCHES + 1);
  assert.equal(totalScrolls, SCROLL_BATCHES);
  assert.ok(totalObserversCreated >= SCROLL_BATCHES, "Expected MutationObserver to be used for scroll waits");
  assert.equal(activeObservers, 0, "All MutationObservers must be disconnected in finally");
  assert.ok(elapsed < 3000, `Expected 20 scroll appends to settle under 3000ms (was 31500ms), got ${elapsed}ms`);
});
