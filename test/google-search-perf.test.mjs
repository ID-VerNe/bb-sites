import test from "node:test";
import assert from "node:assert/strict";
import { loadAdapter, plain } from "../scripts/vm-test-harness.mjs";

function makeTextNode(val) {
  return { nodeType: 3, nodeValue: val, textContent: val };
}

function makeElement(tagName, { attrs = {}, children = [], onClone = null } = {}) {
  const el = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    parentElement: null,
    childNodes: [],
    getAttribute(name) {
      return name in attrs ? attrs[name] : null;
    },
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (selector === "a" && cur.tagName === "A") return cur;
        if (selector === "[data-ved]" && cur.getAttribute("data-ved") !== null) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const out = [];
      function walk(node) {
        for (const c of node.childNodes) {
          if (c.nodeType !== 1) continue;
          if (
            (selector === "h3" && c.tagName === "H3") ||
            (selector === "span" && c.tagName === "SPAN") ||
            (selector === "a[href]" && c.tagName === "A" && c.getAttribute("href") !== null)
          ) {
            out.push(c);
          }
          walk(c);
        }
      }
      walk(this);
      return out;
    },
    cloneNode() {
      if (onClone) onClone();
      throw new Error("cloneNode must not be called during snippet extraction");
    },
  };
  for (const child of children) {
    if (child.nodeType === 1) child.parentElement = el;
    el.childNodes.push(child);
  }
  return el;
}

function buildSearchDocument(entries, onClone) {
  const containers = entries.map((entry) => {
    const h3 = makeElement("h3", { children: [makeTextNode(entry.title)], onClone });
    const a = makeElement("a", { attrs: { href: entry.href }, children: [h3], onClone });
    const cite = makeElement("cite", { children: [makeTextNode("https://cite.example.com")], onClone });
    const snippetEl = entry.useSpanFallback
      ? makeElement("span", { children: [makeTextNode(entry.snippet)], onClone })
      : makeElement("div", { children: [makeTextNode(entry.snippet)], onClone });
    const children = entry.useSpanFallback ? [a, cite, snippetEl] : [a, cite, snippetEl];
    return makeElement("div", {
      attrs: { "data-ved": "ved-1" },
      children: entry.useSpanFallback ? [a, snippetEl] : children,
      onClone,
    });
  });

  const body = makeElement("body", { children: containers, onClone });
  return {
    title: "Google Search",
    body,
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };
}

test("google/search extracts snippets without cloneNode, skips H3/CITE, deduplicates inline, and caps at count", async () => {
  let cloneCalls = 0;
  const entries = [];
  for (let i = 0; i < 100; i++) {
    entries.push({
      title: `Result Title ${i}`,
      // Include a duplicate URL for i === 1 matching i === 0
      href: i === 1 ? "/url?q=https%3A%2F%2Fexample.com%2F0&sa=U" : `/url?q=https%3A%2F%2Fexample.com%2F${i}&sa=U`,
      snippet: `Detailed search snippet text for item number ${i} with plenty of characters to pass the threshold.`,
    });
  }

  const doc = buildSearchDocument(entries, () => {
    cloneCalls += 1;
  });

  const adapter = await loadAdapter("google/search.js", {
    fetch: async () => ({
      ok: true,
      status: 200,
      url: "https://www.google.com/search?q=test&num=10",
      text: async () => "<html></html>",
    }),
    globals: {
      location: { hostname: "www.google.com" },
      DOMParser: class {
        parseFromString() {
          return doc;
        }
      },
    },
  });

  const result = plain(await adapter({ query: "test", count: "10" }));
  assert.equal(cloneCalls, 0, "cloneNode must never be called");
  assert.equal(result.count, 10);
  assert.equal(result.results.length, 10);
  assert.equal(result.results[0].url, "https://example.com/0");
  // Duplicate i=1 was skipped inline, so index 1 should be item 2
  assert.equal(result.results[1].url, "https://example.com/2");
  assert.ok(!result.results[0].snippet.includes("Result Title 0"), "H3 text must be excluded from snippet");
  assert.ok(!result.results[0].snippet.includes("cite.example.com"), "CITE text must be excluded from snippet");
  assert.match(result.results[0].snippet, /Detailed search snippet text for item number 0/);
});
