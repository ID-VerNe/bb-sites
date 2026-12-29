import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { loadAdapterSync, plain, jsonResponse } from "../scripts/vm-test-harness.mjs";

// VM mock tests for investing/_helper.js and all seven investing/*.js adapters.
// Run: node --test test/investing-adapters.test.mjs

const ADAPTER_NAMES = [
  "chart",
  "earnings",
  "gainers",
  "history",
  "losers",
  "revenue",
  "search",
];

const CJK_RE = /[\u4e00-\u9fff]/;
const EN_PAREN_RE = /\([^)]*[A-Za-z]{2,}[^)]*\)/;

async function readInvestingFile(filename) {
  return readFile(new URL("../investing/" + filename, import.meta.url), "utf8");
}

function parseMetaAndBody(source, filename) {
  const match = source.match(/^\/\*\s*@meta\s*\n([\s\S]*?)\n\*\/\s*\n([\s\S]*)$/);
  assert.ok(match, `${filename} must start with /* @meta ... */`);
  const meta = JSON.parse(match[1]);
  const body = match[2].trim();
  return { meta, body };
}

function loadInvestingAdapter(name, fetchImpl, extraGlobals = {}) {
  return loadAdapterSync(`investing/${name}.js`, {
    fetch: fetchImpl || (async () => {
      throw new Error("unexpected fetch");
    }),
    globals: { ...extraGlobals },
  });
}

function okJson(body) {
  return jsonResponse(body, { ok: true, status: 200 });
}

function htmlResponse(html, status = 200, ok = true) {
  return jsonResponse(html, { ok, status, contentType: "text/html; charset=utf-8" });
}

function networkError(message = "socket hang up") {
  return async () => {
    throw new Error(message);
  };
}

test("investing adapters pass @meta JSON parsing, bilingual description, readOnly and vm.Script syntax checks", async () => {
  const helperSrc = await readInvestingFile("_helper.js");
  assert.equal(/\/\*\s*@meta/.test(helperSrc), false, "investing/_helper.js must not have an @meta header");
  assert.doesNotThrow(() => new vm.Script(helperSrc, { filename: "investing/_helper.js" }));

  for (const name of ADAPTER_NAMES) {
    const src = await readInvestingFile(name + ".js");
    const { meta, body } = parseMetaAndBody(src, `investing/${name}.js`);

    assert.equal(meta.name, `investing/${name}`);
    assert.equal(typeof meta.description, "string");
    assert.ok(CJK_RE.test(meta.description), `investing/${name}.js description must contain Chinese`);
    assert.ok(EN_PAREN_RE.test(meta.description), `investing/${name}.js description must contain English keywords in parentheses`);
    assert.equal(meta.domain, "www.investing.com");
    assert.equal(typeof meta.args, "object");
    assert.equal(meta.readOnly, true, `investing/${name}.js must stay readOnly`);
    assert.equal(typeof meta.example, "string");

    assert.doesNotThrow(
      () => new Function("return (" + body + ")"),
      `new Function syntax check failed for investing/${name}.js`
    );
    assert.doesNotThrow(
      () => new vm.Script("(" + body + ")", { filename: `investing/${name}.js` }),
      `vm.Script syntax check failed for investing/${name}.js`
    );
  }
});

test("investing/chart: success maps OHLCV rows and encodes request params", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("chart", async (url) => {
    seen.push(url);
    return okJson({
      data: [
        [1735689600000, 10, 12, 9, 11, 5000],
        [1735776000000, 11, 13, 10, 12, 6000],
      ],
    });
  });

  const res = await adapter({ id: "6408", interval: "1h", points: "120" });
  assert.equal(seen.length, 1);
  assert.equal(
    seen[0],
    "https://api.investing.com/api/financialdata/6408/historical/chart/?interval=PT1H&pointscount=120"
  );
  assert.equal(res.instrument_id, 6408);
  assert.equal(res.interval, "PT1H");
  assert.equal(res.count, 2);
  assert.deepEqual(plain(res.data[0]), {
    time: "2025-01-01T00:00:00.000Z",
    open: 10,
    high: 12,
    low: 9,
    close: 11,
    volume: 5000,
  });
});

test("investing/chart: defaults interval to P1D, clamps points, and handles empty data", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("chart", async (url) => {
    seen.push(url);
    return okJson({ data: [] });
  });

  const res = await adapter({ id: "6408", interval: "bogus", points: "999999" });
  assert.equal(res.count, 0);
  assert.deepEqual(plain(res.data), []);
  assert.equal(res.interval, "P1D");
  assert.equal(
    seen[0],
    "https://api.investing.com/api/financialdata/6408/historical/chart/?interval=P1D&pointscount=5000"
  );
});

test("investing/chart: rejects non-numeric id without calling fetch", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("chart", async (url) => {
    seen.push(url);
    return okJson({ data: [] });
  });
  for (const bad of ["../../secret", "123?injected=1", "123/../../x", "abc", "12 34"]) {
    const res = await adapter({ id: bad });
    assert.ok(res && typeof res.error === "string", `expected error for ${bad}`);
  }
  assert.equal(seen.length, 0);
});

test("investing/chart: surfaces @errors and failure modes", async () => {
  const apiErr = loadInvestingAdapter("chart", async () => okJson({ "@errors": ["bad instrument", "retry"] }));
  const r1 = await apiErr({ id: "6408" });
  assert.match(r1.error, /bad instrument; retry/);

  const httpErr = loadInvestingAdapter("chart", async () => jsonResponse({}, { ok: false, status: 429 }));
  const r2 = await httpErr({ id: "6408" });
  assert.equal(r2.error, "HTTP 429");
  assert.match(r2.hint, /rate limited/i);

  const netErr = loadInvestingAdapter("chart", networkError());
  assert.match((await netErr({ id: "6408" })).error, /Network error/);

  const htmlErr = loadInvestingAdapter("chart", async () => htmlResponse("<html><body>Just a moment...</body></html>"));
  assert.match((await htmlErr({ id: "6408" })).error, /HTML/);

  const badJson = loadInvestingAdapter("chart", async () => htmlResponse("{not-json", 200));
  assert.match((await badJson({ id: "6408" })).error, /Invalid JSON/);
});

test("investing/chart: missing id returns an error without fetch", async () => {
  const adapter = loadInvestingAdapter("chart", async () => {
    throw new Error("should not fetch");
  });
  const res = await adapter({});
  assert.match(res.error, /Missing argument: id/);
});

test("investing/gainers and investing/losers: success mapping, empty result and failure modes", async () => {
  for (const [name, domain] of [["gainers", "gainersStocks"], ["losers", "losersStocks"]]) {
    const URL_EXPECTED = `https://api.investing.com/api/financialdata/table/domain/${domain}?fieldmap=stocks.marketMoversUS&filter-domain=www`;
    const seen = [];
    const adapter = loadInvestingAdapter(name, async (url) => {
      seen.push(url);
      return okJson({
        data: [
          {
            pair: "12345",
            symbol: "TEST",
            name: "Test Corp",
            data: [null, "12.34", "5.67"],
            volume: "1000000",
            exchange_symbol: "NASDAQ",
            url: "/equities/test-corp",
          },
        ],
      });
    });

    const res = await adapter({});
    assert.equal(seen[0], URL_EXPECTED);
    assert.equal(res.count, 1);
    assert.deepEqual(plain(res.stocks[0]), {
      id: 12345,
      symbol: "TEST",
      name: "Test Corp",
      price: 12.34,
      change_pct: 5.67,
      volume: 1000000,
      exchange: "NASDAQ",
      url: "https://www.investing.com/equities/test-corp",
    });

    const empty = loadInvestingAdapter(name, async () => okJson({ data: [] }));
    const e = await empty({});
    assert.equal(e.count, 0);
    assert.deepEqual(plain(e.stocks), []);

    const httpErr = loadInvestingAdapter(name, async () => jsonResponse({}, { ok: false, status: 502 }));
    assert.equal((await httpErr({})).error, "HTTP 502");

    const netErr = loadInvestingAdapter(name, networkError());
    assert.match((await netErr({})).error, /Network error/);

    const challenge = loadInvestingAdapter(name, async () => htmlResponse("<html>cf-challenge</html>"));
    assert.match((await challenge({})).error, /HTML/);

    const invalidJson = loadInvestingAdapter(name, async () => htmlResponse("plain garbage", 200));
    assert.match((await invalidJson({})).error, /Invalid JSON/);

    const apiErr = loadInvestingAdapter(name, async () => okJson({ "@errors": ["denied"] }));
    assert.equal((await apiErr({})).error, "denied");
  }
});

test("investing/gainers: non-root url values are not turned into investing.com links", async () => {
  const adapter = loadInvestingAdapter("gainers", async () => okJson({
    data: [{ pair: "1", symbol: "X", name: "X", data: [null, "1", "1"], volume: "1", exchange_symbol: "NYSE", url: "javascript:alert(1)" }],
  }));
  const res = await adapter({});
  assert.equal(res.stocks[0].url, "");
});

test("investing/history: success maps rows, validates dates/timeframe and builds encoded URL", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("history", async (url, options) => {
    seen.push({ url, options });
    return okJson({
      data: [
        {
          rowDate: "2026-01-02",
          last_openRaw: "1.1",
          last_maxRaw: "2.2",
          last_minRaw: "0.9",
          last_closeRaw: "2.0",
          volumeRaw: "123K",
          change_precentRaw: "1.5%",
        },
      ],
    });
  });

  const res = await adapter({ id: "6408", from: "2026-01-01", to: "2026-01-31", timeframe: "weekly" });
  assert.equal(seen.length, 1);
  assert.equal(
    seen[0].url,
    "https://api.investing.com/api/financialdata/historical/6408?start-date=2026-01-01&end-date=2026-01-31&time-frame=Weekly&add-missing-rows=false"
  );
  assert.equal(seen[0].options.headers["domain-id"], "www");
  assert.equal(res.count, 1);
  assert.equal(res.timeframe, "Weekly");
  assert.deepEqual(plain(res.data[0]), {
    date: "2026-01-02",
    open: 1.1,
    high: 2.2,
    low: 0.9,
    close: 2,
    volume: "123K",
    change_pct: "1.5%",
  });

  const empty = loadInvestingAdapter("history", async () => okJson({ data: [] }));
  const e = await empty({ id: "6408", from: "2026-01-01", to: "2026-01-31" });
  assert.equal(e.count, 0);
  assert.deepEqual(plain(e.data), []);
});

test("investing/history: rejects invalid id/date/timeframe without fetch", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("history", async (url) => {
    seen.push(url);
    return okJson({ data: [] });
  });
  const cases = [
    { id: "../6408", from: "2026-01-01", to: "2026-01-31" },
    { id: "6408", from: "2026/01/01", to: "2026-01-31" },
    { id: "6408", from: "2026-01-01", to: "not-a-date" },
    { id: "6408", from: "2026-02-01", to: "2026-01-01" },
    { id: "6408", from: "2026-01-01", to: "2026-01-31", timeframe: "Yearly" },
  ];
  for (const args of cases) {
    const res = await adapter(args);
    assert.ok(res && typeof res.error === "string", `expected error for ${JSON.stringify(args)}`);
  }
  assert.equal(seen.length, 0);
});

test("investing/history: handles network, HTTP, challenge and invalid JSON", async () => {
  const base = { id: "6408", from: "2026-01-01", to: "2026-01-31" };
  assert.match((await loadInvestingAdapter("history", networkError())(base)).error, /Network error/);
  assert.equal((await loadInvestingAdapter("history", async () => jsonResponse({}, { ok: false, status: 500 }))(base)).error, "HTTP 500");
  assert.match((await loadInvestingAdapter("history", async () => htmlResponse("<html>challenge</html>"))(base)).error, /HTML/);
  assert.match((await loadInvestingAdapter("history", async () => htmlResponse("oops", 200))(base)).error, /Invalid JSON/);
});

test("investing/revenue: success maps chart data, clamps points and validates args", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("revenue", async (url) => {
    seen.push(url);
    return okJson({
      chart_data: {
        interval: [1704067200000, 1735689600000],
        datasets: { one: [100, 200], two: [10, 20] },
      },
    });
  });

  const res = await adapter({ id: "6408", period: "quarterly", points: "999" });
  assert.equal(
    seen[0],
    "https://api.investing.com/api/financialdata/revenue/chart/?instrumentid=6408&period=Quarterly&pointscount=40"
  );
  assert.equal(res.instrument_id, 6408);
  assert.equal(res.period, "Quarterly");
  assert.equal(res.count, 2);
  assert.deepEqual(plain(res.data), [
    { date: "2024-01-01", revenue: 100, net_income: 10 },
    { date: "2025-01-01", revenue: 200, net_income: 20 },
  ]);

  const empty = loadInvestingAdapter("revenue", async () => okJson({}));
  const e = await empty({ id: "6408" });
  assert.equal(e.count, 0);
  assert.deepEqual(plain(e.data), []);
  assert.equal(e.period, "Annual");
});

test("investing/revenue: rejects invalid id/period without fetch and handles failures", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("revenue", async (url) => {
    seen.push(url);
    return okJson({});
  });
  assert.ok((await adapter({ id: "abc" })).error);
  assert.ok((await adapter({ id: "6408", period: "Monthly" })).error);
  assert.equal(seen.length, 0);

  assert.match((await loadInvestingAdapter("revenue", networkError())({ id: "6408" })).error, /Network error/);
  assert.equal((await loadInvestingAdapter("revenue", async () => jsonResponse({}, { ok: false, status: 404 }))({ id: "6408" })).error, "HTTP 404");
  assert.match((await loadInvestingAdapter("revenue", async () => htmlResponse("<html>blocked</html>"))({ id: "6408" })).error, /HTML/);
  assert.match((await loadInvestingAdapter("revenue", async () => htmlResponse("{bad", 200))({ id: "6408" })).error, /Invalid JSON/);
});

test("investing/search: success returns quotes/news/articles with canonical query/count", async () => {
  const seen = [];
  const adapter = loadInvestingAdapter("search", async (url) => {
    seen.push(url);
    return okJson({
      quotes: [
        { id: 6408, symbol: "AAPL", description: "Apple Inc", exchange: "NASDAQ", type: "stock", flag: "US", url: "/equities/apple-computer-inc" },
      ],
      news: Array.from({ length: 8 }, (_, i) => ({ id: i, description: "News " + i, url: "/news/" + i })),
      articles: [{ id: "a1", description: "Article", url: "/analysis/a1" }],
    });
  });

  const res = await adapter({ query: "AAPL & Co" });
  assert.equal(
    seen[0],
    "https://api.investing.com/api/search/v2/search?q=AAPL+%26+Co"
  );
  assert.equal(res.query, "AAPL & Co");
  assert.equal(res.count, 1);
  assert.equal(res.quotes[0].name, "Apple Inc");
  assert.equal(res.quotes[0].url, "https://www.investing.com/equities/apple-computer-inc");
  assert.equal(res.news.length, 5);
  assert.equal(res.articles.length, 1);
  assert.equal(res.articles[0].url, "https://www.investing.com/analysis/a1");
});

test("investing/search: count caps quote results and accepts legacy max alias", async () => {
  const adapter = loadInvestingAdapter("search", async () => okJson({
    quotes: Array.from({ length: 5 }, (_, i) => ({ id: i, symbol: "S" + i, description: "Co " + i, url: "/q/" + i })),
  }));
  const r1 = await adapter({ query: "x", count: "2" });
  assert.equal(r1.count, 2);
  assert.equal(r1.quotes.length, 2);
  const r2 = await adapter({ query: "x", max: "3" });
  assert.equal(r2.count, 3);
});

test("investing/search: empty result and failure modes", async () => {
  const empty = loadInvestingAdapter("search", async () => okJson({}));
  const e = await empty({ query: "nothing" });
  assert.equal(e.query, "nothing");
  assert.equal(e.count, 0);
  assert.deepEqual(plain(e.quotes), []);
  assert.deepEqual(plain(e.news), []);
  assert.deepEqual(plain(e.articles), []);

  const missing = loadInvestingAdapter("search", async () => {
    throw new Error("should not fetch");
  });
  assert.match((await missing({})).error, /Missing argument: query/);
  assert.match((await missing({ query: "   " })).error, /Missing argument: query/);

  assert.match((await loadInvestingAdapter("search", networkError())({ query: "AAPL" })).error, /Network error/);
  assert.equal((await loadInvestingAdapter("search", async () => jsonResponse({}, { ok: false, status: 503 }))({ query: "AAPL" })).error, "HTTP 503");
  assert.match((await loadInvestingAdapter("search", async () => htmlResponse("<html>challenge</html>"))({ query: "AAPL" })).error, /HTML/);
  assert.match((await loadInvestingAdapter("search", async () => htmlResponse("not json", 200))({ query: "AAPL" })).error, /Invalid JSON/);
});

test("investing/earnings: parses table HTML via inert DOMParser and groups by date", async () => {
  const tableHtml = [
    '<tr tablesorterdivider><td class="theDay">Jun 01, 2026</td><td>09:00</td></tr>',
    '<tr>' +
      '<td class="ceFlags" title="United States">US</td>' +
      '<td><span class="earnCalCompanyName">Apple Inc</span></td>' +
      '<td>1.50</td>' +
      '<td>/ 1.40</td>' +
      '<td>100.5B</td>' +
      '<td>/ 90.1B</td>' +
      '<td>3.1T</td>' +
      '<td><span data-tooltip="After close"></span></td>' +
      '<td><a class="bold" href="/equities/apple-computer-inc">AAPL</a></td>' +
      '<td _p_pid="6408">link</td>' +
      '</tr>',
    '<tr><td class="ceFlags" title="Japan">JP</td><td><span class="earnCalCompanyName">Sony</span></td>' +
      '<td>--</td><td>/ --</td><td>--</td><td>/ --</td><td>--</td><td></td>' +
      '<td><a class="bold" href="/equities/sony">SONY</a></td></tr>',
  ].join("");

  const calls = [];
  class MockDOMParser {
    parseFromString(html, mime) {
      calls.push({ html, mime });
      const rowMatches = [...html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)];
      const rows = rowMatches.map((m) => {
        const rowAttrs = m[1] || "";
        const rowHtml = m[2] || "";
        const cells = [...rowHtml.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => {
          const attrStr = c[1] || "";
          const inner = c[2] || "";
          const text = () => inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          return {
            textContent: text(),
            querySelector(sel) {
              if (sel === "span") {
                const sm = inner.match(/<span\b([^>]*)>([\s\S]*?)<\/span>/);
                if (!sm) return null;
                return {
                  textContent: sm[2].replace(/<[^>]+>/g, "").trim(),
                  getAttribute(name) {
                    const am = (sm[1] || "").match(new RegExp(name + '="([^"]*)"'));
                    return am ? am[1] : null;
                  },
                };
              }
              return null;
            },
            getAttribute(name) {
              const am = attrStr.match(new RegExp(name + '="([^"]*)"'));
              return am ? am[1] : null;
            },
          };
        });
        const cellText = (cls) => {
          const cm = rowHtml.match(new RegExp('<([a-z0-9]+)[^>]*class="[^"]*\\b' + cls + '\\b[^"]*"[^>]*>([\\s\\S]*?)</\\1>'));
          return cm ? cm[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : null;
        };
        const flagMatch = rowHtml.match(/<td[^>]*class="[^"]*\bceFlags\b[^"]*"[^>]*>/);
        const linkMatch = rowHtml.match(/<a\b([^>]*class="[^"]*\bbold\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/);
        const pidMatch = rowHtml.match(/<[a-z0-9]+\b([^>]*_p_pid="[^"]*"[^>]*)>/);
        const attrFrom = (s, name) => {
          if (!s) return null;
          const am = s.match(new RegExp(name + '="([^"]*)"'));
          return am ? am[1] : null;
        };
        return {
          hasAttribute(name) {
            return name === "tablesorterdivider" && /\btablesorterdivider\b/.test(rowAttrs);
          },
          querySelector(sel) {
            if (sel === ".theDay") {
              const t = cellText("theDay");
              return t === null ? null : { textContent: t };
            }
            if (sel === ".earnCalCompanyName") {
              const t = cellText("earnCalCompanyName");
              return t === null ? null : { textContent: t };
            }
            if (sel === ".ceFlags") {
              return flagMatch ? { getAttribute: (n) => attrFrom(flagMatch[0], n) } : null;
            }
            if (sel === "a.bold") {
              if (!linkMatch) return null;
              return {
                textContent: linkMatch[2].replace(/<[^>]+>/g, "").trim(),
                getAttribute: (n) => attrFrom(linkMatch[1], n),
              };
            }
            if (sel === "[_p_pid]") {
              return pidMatch ? { getAttribute: (n) => attrFrom(pidMatch[1], n) } : null;
            }
            return null;
          },
          querySelectorAll(sel) {
            return sel === "td" ? cells : [];
          },
        };
      });
      return { querySelectorAll: (sel) => (sel === "tr" ? rows : []) };
    }
  }

  const seen = [];
  const adapter = loadInvestingAdapter(
    "earnings",
    async (url, options) => {
      seen.push({ url, options });
      return okJson({ data: tableHtml, bind_scroll_handler: false });
    },
    { DOMParser: MockDOMParser }
  );

  const res = await adapter({ from: "2026-06-01", to: "2026-06-02", country: "us,japan" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://www.investing.com/earnings-calendar/Service/getCalendarFilteredData");
  assert.equal(seen[0].options.method, "POST");
  assert.match(seen[0].options.body, /dateFrom=2026-06-01/);
  assert.match(seen[0].options.body, /dateTo=2026-06-02/);
  assert.match(seen[0].options.body, /limit_from=0/);
  assert.match(seen[0].options.body, /country%5B%5D=5/);
  assert.match(seen[0].options.body, /country%5B%5D=36/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mime, "text/html");

  assert.equal(res.total, 2);
  assert.equal(res.count, 2);
  assert.deepEqual(plain(res.dates), ["Jun 01, 2026"]);
  const apple = plain(res.earnings["Jun 01, 2026"][0]);
  assert.equal(apple.country, "United States");
  assert.equal(apple.name, "Apple Inc");
  assert.equal(apple.symbol, "AAPL");
  assert.equal(apple.pairId, "6408");
  assert.equal(apple.url, "https://www.investing.com/equities/apple-computer-inc");
  assert.equal(apple.eps_actual, "1.50");
  assert.equal(apple.eps_forecast, "1.40");
  assert.equal(apple.revenue_actual, "100.5B");
  assert.equal(apple.revenue_forecast, "90.1B");
  assert.equal(apple.market_cap, "3.1T");
  assert.equal(apple.time, "After close");
  const sony = plain(res.earnings["Jun 01, 2026"][1]);
  assert.equal(sony.eps_actual, null);
  assert.equal(sony.eps_forecast, null);
  assert.equal(sony.time, null);
});

test("investing/earnings: paginates with last_time_scope and stops when no more pages", async () => {
  const calls = [];
  let parseCalls = 0;
  class RowDOMParser {
    parseFromString() {
      parseCalls++;
      const label = parseCalls === 1 ? "PageOne Co" : "PageTwo Co";
      const row = {
        hasAttribute: () => false,
        querySelector(sel) {
          if (sel === ".earnCalCompanyName") return { textContent: label };
          return null;
        },
        querySelectorAll: () => [],
      };
      return { querySelectorAll: (sel) => (sel === "tr" ? [row] : []) };
    }
  }
  const adapter = loadInvestingAdapter(
    "earnings",
    async (url, options) => {
      calls.push(options.body);
      if (calls.length === 1) {
        return okJson({ data: "x", bind_scroll_handler: true, last_time_scope: "scope-1" });
      }
      return okJson({ data: "y", bind_scroll_handler: false, last_time_scope: "scope-2" });
    },
    { DOMParser: RowDOMParser }
  );
  const res = await adapter({ from: "2026-06-01" });
  assert.equal(calls.length, 2);
  assert.match(calls[1], /last_time_scope=scope-1/);
  assert.match(calls[1], /limit_from=1/);
  assert.equal(res.total, 2);
  assert.equal(res.count, 2);
});

test("investing/earnings: rejects invalid dates/country without fetch and handles failures", async () => {
  const seen = [];
  class EmptyDOMParser {
    parseFromString() {
      return { querySelectorAll: () => [] };
    }
  }
  const adapter = loadInvestingAdapter("earnings", async (url) => {
    seen.push(url);
    return okJson({ data: "" });
  }, { DOMParser: EmptyDOMParser });
  assert.ok((await adapter({ from: "2026/06/01" })).error);
  assert.ok((await adapter({ from: "2026-06-02", to: "2026-06-01" })).error);
  assert.ok((await adapter({ from: "2026-06-01", country: "atlantis" })).error);
  assert.equal(seen.length, 0);

  const base = { from: "2026-06-01" };
  assert.match((await loadInvestingAdapter("earnings", networkError(), { DOMParser: EmptyDOMParser })(base)).error, /Network error/);
  assert.equal((await loadInvestingAdapter("earnings", async () => jsonResponse({}, { ok: false, status: 500 }), { DOMParser: EmptyDOMParser })(base)).error, "HTTP 500");
  assert.match((await loadInvestingAdapter("earnings", async () => htmlResponse("<html>challenge</html>"), { DOMParser: EmptyDOMParser })(base)).error, /HTML/);
  assert.match((await loadInvestingAdapter("earnings", async () => htmlResponse("{bad-json", 200), { DOMParser: EmptyDOMParser })(base)).error, /Invalid JSON/);
});

test("investing/earnings: empty table data returns zero totals without error", async () => {
  class EmptyDOMParser {
    parseFromString() {
      return { querySelectorAll: () => [] };
    }
  }
  const adapter = loadInvestingAdapter("earnings", async () => okJson({ data: "", bind_scroll_handler: false }), {
    DOMParser: EmptyDOMParser,
  });
  const res = await adapter({ from: "2026-06-01", to: "2026-06-01" });
  assert.equal(res.error, undefined);
  assert.equal(res.total, 0);
  assert.equal(res.count, 0);
});

test("investing adapters treat HTML challenge pages on 2xx as errors, not success", async () => {
  for (const name of ["chart", "gainers", "losers", "history", "revenue", "search"]) {
    const adapter = loadInvestingAdapter(name, async () => htmlResponse("<html><title>Access Denied</title></html>"));
    const args = name === "chart" || name === "revenue"
      ? { id: "6408" }
      : name === "history"
        ? { id: "6408", from: "2026-01-01", to: "2026-01-31" }
        : name === "search"
          ? { query: "AAPL" }
          : {};
    const res = await adapter(args);
    assert.ok(res && typeof res.error === "string", `${name} should return error for challenge HTML`);
  }
});