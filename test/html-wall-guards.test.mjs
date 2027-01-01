import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadAdapterSync, REPO_ROOT } from "../scripts/vm-test-harness.mjs";

function createMockDomParser(docOverrides = {}) {
  function extractBodyHtml(html) {
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    return bodyMatch ? bodyMatch[1] : html;
  }

  function htmlToTextContent(rawHtml) {
    return rawHtml
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function createBodyNode(initialHtml, { allowClone = true } = {}) {
    let currentHtml = initialHtml;
    const node = {
      get textContent() {
        return docOverrides.bodyText ?? htmlToTextContent(currentHtml);
      },
      querySelectorAll(selector) {
        const tags = selector
          .split(",")
          .map((part) => part.trim().toLowerCase())
          .filter(Boolean);
        const matches = [];
        for (const tag of tags) {
          const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
          if (re.test(currentHtml)) {
            matches.push({
              tagName: tag.toUpperCase(),
              remove() {
                currentHtml = currentHtml.replace(
                  new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi"),
                  " ",
                );
              },
            });
          }
        }
        return matches;
      },
    };
    if (allowClone) {
      node.cloneNode = (deep) => {
        if (!deep) return createBodyNode("", { allowClone: true });
        return createBodyNode(currentHtml, { allowClone: true });
      };
    }
    return node;
  }

  return class MockDOMParser {
    parseFromString(html) {
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = docOverrides.title ?? (titleMatch ? titleMatch[1].trim() : "");
      const body = createBodyNode(extractBodyHtml(html), {
        allowClone: !docOverrides.disableCloneNode,
      });
      const selectors = new Set(docOverrides.matchedSelectors || []);
      const doc = {
        title,
        body,
        querySelector(sel) {
          for (const part of sel.split(",").map((s) => s.trim())) {
            if (selectors.has(part)) return { textContent: "" };
          }
          return null;
        },
        querySelectorAll() {
          return [];
        },
      };
      if (typeof docOverrides.onDocCreated === "function") {
        docOverrides.onDocCreated(doc);
      }
      return doc;
    }
  };
}

function loadAdapter(relPath, { fetchImpl, docOverrides, location, checkHtmlResponse } = {}) {
  const globals = {
    fetch: fetchImpl || (async () => {
      throw new Error("unexpected fetch");
    }),
    DOMParser: createMockDomParser(docOverrides),
  };
  if (location !== undefined) {
    globals.location = location;
  }
  if (checkHtmlResponse !== undefined) {
    globals.__bbCheckHtmlResponse = checkHtmlResponse;
  }
  return loadAdapterSync(relPath, { globals });
}

function assertStructuredError(res, expectedActionPrefix, label) {
  assert.ok(res && typeof res === "object", `${label}: expected object result`);
  assert.equal(typeof res.error, "string", `${label}: expected string error`);
  assert.ok(res.error.length > 0, `${label}: expected non-empty error`);
  assert.equal(typeof res.hint, "string", `${label}: expected string hint`);
  assert.ok(res.hint.includes(expectedActionPrefix), `${label}: hint should include ${expectedActionPrefix}, got: ${res.hint}`);
  assert.equal(typeof res.action, "string", `${label}: expected string action`);
  assert.ok(res.action.startsWith(expectedActionPrefix), `${label}: action should start with ${expectedActionPrefix}, got: ${res.action}`);
}

const ADAPTER_SPECS = [
  {
    file: "google/search.js",
    args: { query: "xyzzy_nonexistent_term_999" },
    actionPrefix: "bb-browser open https://www.google.com",
    normalUrl: "https://www.google.com/search?q=xyzzy_nonexistent_term_999&num=10",
    redirectUrls: [
      "https://www.google.com/sorry/index?continue=https://www.google.com/search",
      "https://consent.google.com/m?continue=https://www.google.com/search",
      "https://accounts.google.com/ServiceLogin?continue=https://www.google.com/search",
    ],
    wallFixtures: [
      {
        name: "CAPTCHA sorry page",
        html: "<html><head><title>Sorry...</title></head><body>Our systems have detected unusual traffic from your computer network.</body></html>",
        docOverrides: { matchedSelectors: ["#captcha-form"] },
      },
      {
        name: "consent wall",
        html: "<html><head><title>Before you continue to Google Search</title></head><body>Before you continue to Google</body></html>",
        docOverrides: { matchedSelectors: ['form[action*="consent.google"]'] },
      },
    ],
    emptyHtml: "<html><head><title>xyzzy_nonexistent_term_999 - Google Search</title></head><body>Your search - xyzzy_nonexistent_term_999 - did not match any documents.</body></html>",
    emptyCollectionKey: "results",
  },
  {
    file: "baidu/search.js",
    args: { query: "xyzzy_nonexistent_term_999" },
    actionPrefix: "bb-browser open https://www.baidu.com",
    normalUrl: "https://www.baidu.com/s?wd=xyzzy_nonexistent_term_999&rn=10",
    redirectUrls: [
      "https://wappass.baidu.com/static/captcha/tuxing.html",
      "https://passport.baidu.com/v2/?login",
    ],
    wallFixtures: [
      {
        name: "Baidu security verification",
        html: "<html><head><title>百度安全验证</title></head><body>请完成安全验证</body></html>",
        docOverrides: { matchedSelectors: ["#vcode-body"] },
      },
    ],
    emptyHtml: "<html><head><title>xyzzy_nonexistent_term_999_百度搜索</title></head><body>很抱歉，没有找到与“xyzzy_nonexistent_term_999”相关的网页。</body></html>",
    emptyCollectionKey: "results",
  },
  {
    file: "bing/search.js",
    args: { query: "xyzzy_nonexistent_term_999" },
    actionPrefix: "bb-browser open https://www.bing.com",
    normalUrl: "https://www.bing.com/search?q=xyzzy_nonexistent_term_999&count=10",
    redirectUrls: [
      "https://login.live.com/login.srf",
      "https://www.bing.com/turing/captcha/challenge",
    ],
    wallFixtures: [
      {
        name: "Bing CAPTCHA",
        html: "<html><head><title>One last step</title></head><body>Solve the puzzle to verify you are human</body></html>",
        docOverrides: { matchedSelectors: ["#b_captcha"] },
      },
    ],
    emptyHtml: "<html><head><title>xyzzy_nonexistent_term_999 - Search</title></head><body>There are no results for xyzzy_nonexistent_term_999</body></html>",
    emptyCollectionKey: "results",
  },
  {
    file: "duckduckgo/search.js",
    args: { query: "xyzzy_nonexistent_term_999" },
    actionPrefix: "bb-browser open https://duckduckgo.com",
    normalUrl: "https://html.duckduckgo.com/html/?q=xyzzy_nonexistent_term_999",
    redirectUrls: [
      "https://duckduckgo.com/anomaly.js",
      "https://example.invalid/login",
    ],
    wallFixtures: [
      {
        name: "DDG anomaly challenge (HTTP 202)",
        status: 202,
        html: "<html><head><title>DuckDuckGo</title></head><body>Unfortunately, bots use DuckDuckGo too. Please complete the following challenge.</body></html>",
        docOverrides: { matchedSelectors: [".anomaly-modal"] },
      },
    ],
    emptyHtml: "<html><head><title>xyzzy_nonexistent_term_999 at DuckDuckGo</title></head><body>No results.</body></html>",
    emptyCollectionKey: "results",
  },
  {
    file: "douban/top250.js",
    args: { start: "0" },
    actionPrefix: "bb-browser open https://movie.douban.com/top250",
    normalUrl: "https://movie.douban.com/top250?start=0",
    redirectUrls: [
      "https://sec.douban.com/a?c=123",
      "https://accounts.douban.com/passport/login",
    ],
    wallFixtures: [
      {
        name: "Douban anti-bot page",
        html: "<html><head><title>禁止访问</title></head><body>检测到有异常请求从你的 IP 发出，请输入验证码</body></html>",
        docOverrides: { matchedSelectors: ["#captcha_image"] },
      },
      {
        name: "Douban login wall",
        html: "<html><head><title>登录豆瓣</title></head><body>请登录豆瓣帐号</body></html>",
        docOverrides: { matchedSelectors: [".account-form"] },
      },
    ],
    emptyHtml: "<html><head><title>豆瓣电影 Top 250</title></head><body><ol class='grid_view'></ol></body></html>",
    emptyCollectionKey: "items",
  },
  {
    file: "hupu/hot.js",
    args: {},
    actionPrefix: "bb-browser open https://bbs.hupu.com/all-gambia",
    normalUrl: "https://bbs.hupu.com/all-gambia",
    redirectUrls: [
      "https://passport.hupu.com/pc/login",
      "https://bbs.hupu.com/verify",
    ],
    wallFixtures: [
      {
        name: "Hupu slider verification",
        html: "<html><head><title>安全验证</title></head><body>请完成滑动验证</body></html>",
        docOverrides: { matchedSelectors: [".nc-container"] },
      },
    ],
    emptyHtml: "<html><head><title>虎扑社区 - 步行街主干道</title></head><body><div class='bbs-sl-web-post'></div></body></html>",
    emptyCollectionKey: "items",
  },
  {
    file: "npm/search.js",
    args: { query: "xyzzy_nonexistent_pkg_999" },
    actionPrefix: "bb-browser open https://www.npmjs.com",
    normalUrl: "https://www.npmjs.com/search?q=xyzzy_nonexistent_pkg_999",
    redirectUrls: [
      "https://www.npmjs.com/login",
      "https://www.npmjs.com/cdn-cgi/challenge-platform/h/b",
    ],
    wallFixtures: [
      {
        name: "Cloudflare challenge",
        html: "<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing npmjs.com.</body></html>",
        docOverrides: { matchedSelectors: ["#cf-challenge-running"] },
      },
    ],
    emptyHtml: "<html><head><title>xyzzy_nonexistent_pkg_999 - npm search</title></head><body>0 packages found</body></html>",
    emptyCollectionKey: "packages",
  },
  {
    file: "pypi/search.js",
    args: { query: "xyzzy_nonexistent_pkg_999" },
    actionPrefix: "bb-browser open https://pypi.org",
    normalUrl: "https://pypi.org/search/?q=xyzzy_nonexistent_pkg_999&page=1",
    redirectUrls: [
      "https://pypi.org/account/login/",
      "https://example.invalid/challenge",
    ],
    wallFixtures: [
      {
        name: "Fastly Client Challenge",
        html: "<html><head><title>Client Challenge</title></head><body>JavaScript is required to continue.</body></html>",
        docOverrides: {},
      },
    ],
    emptyHtml: "<html><head><title>Search results · PyPI</title></head><body>There were no results for 'xyzzy_nonexistent_pkg_999'</body></html>",
    emptyCollectionKey: "packages",
  },
  {
    file: "bbc/news.js",
    args: { query: "xyzzy_nonexistent_news_999" },
    actionPrefix: "bb-browser open https://www.bbc.com/news",
    normalUrl: "https://www.bbc.com/search?q=xyzzy_nonexistent_news_999",
    redirectUrls: [
      "https://account.bbc.com/signin",
      "https://session.bbc.com/session",
    ],
    wallFixtures: [
      {
        name: "BBC login wall",
        html: "<html><head><title>BBC – Sign in</title></head><body>Sign in to your BBC account</body></html>",
        docOverrides: { matchedSelectors: ["#signin-page"] },
      },
      {
        name: "Cloudflare wall",
        html: "<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>",
        docOverrides: { matchedSelectors: ["#cf-challenge-running"] },
      },
    ],
    emptyHtml: "<html><head><title>Search - BBC</title></head><body>Sorry, there are no results for xyzzy_nonexistent_news_999.</body></html>",
    emptyCollectionKey: "results",
  },
  {
    file: "arxiv/search.js",
    args: { query: "xyzzy_nonexistent_paper_999" },
    actionPrefix: "bb-browser open https://arxiv.org",
    normalUrl: "https://arxiv.org/search/?query=xyzzy_nonexistent_paper_999&searchtype=all&start=0",
    redirectUrls: [
      "https://arxiv.org/user/login",
      "https://example.invalid/captcha",
    ],
    wallFixtures: [
      {
        name: "arXiv reCAPTCHA wall",
        html: "<html><head><title>Human Verification</title></head><body>Please complete the reCAPTCHA to continue.</body></html>",
        docOverrides: { matchedSelectors: [".g-recaptcha"] },
      },
    ],
    emptyHtml: "<html><head><title>Search | arXiv e-print repository</title></head><body>Sorry, your query returned no results.</body></html>",
    emptyCollectionKey: "papers",
  },
];

for (const spec of ADAPTER_SPECS) {
  test(`${spec.file}: returns structured {error, hint, action} on HTTP 401 and 403`, async () => {
    for (const status of [401, 403]) {
      const fn = loadAdapter(spec.file, {
        fetchImpl: async () => ({
          ok: false,
          status,
          url: spec.normalUrl,
          text: async () => "Forbidden",
        }),
      });
      const res = await fn(spec.args);
      assertStructuredError(res, spec.actionPrefix, `${spec.file} HTTP ${status}`);
      assert.match(res.error, new RegExp(String(status)));
    }
  });

  test(`${spec.file}: returns structured {error, hint, action} on login/anti-bot resp.url redirects`, async () => {
    for (const redirectUrl of spec.redirectUrls) {
      const fn = loadAdapter(spec.file, {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          url: redirectUrl,
          text: async () => "<html><body>Redirected</body></html>",
        }),
      });
      const res = await fn(spec.args);
      assertStructuredError(res, spec.actionPrefix, `${spec.file} redirect ${redirectUrl}`);
    }
  });

  test(`${spec.file}: returns structured {error, hint, action} on HTTP 200 CAPTCHA/consent/login wall HTML`, async () => {
    for (const fixture of spec.wallFixtures) {
      const fn = loadAdapter(spec.file, {
        fetchImpl: async () => ({
          ok: true,
          status: fixture.status ?? 200,
          url: spec.normalUrl,
          text: async () => fixture.html,
        }),
        docOverrides: fixture.docOverrides,
      });
      const res = await fn(spec.args);
      assertStructuredError(res, spec.actionPrefix, `${spec.file} ${fixture.name}`);
    }
  });

  test(`${spec.file}: returns normal empty collection with zero false positives on legitimate zero-result HTML`, async () => {
    const fn = loadAdapter(spec.file, {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: spec.normalUrl,
        text: async () => spec.emptyHtml,
      }),
    });
    const res = await fn(spec.args);
    assert.equal(res.error, undefined, `${spec.file}: legitimate empty page must not return error`);
    assert.equal(res.count, 0, `${spec.file}: expected count 0`);
    assert.deepEqual([...res[spec.emptyCollectionKey]], [], `${spec.file}: expected empty ${spec.emptyCollectionKey}`);
  });

  test(`${spec.file}: ignores wall strings inside script/style/noscript without mutating doc.body`, async () => {
    const injectedNonVisible = [
      "<script>const msg = 'Just a moment... verify you are human Before you continue to Google 百度安全验证 bots use duckduckgo too anomaly-modal 禁止访问 安全验证 Client Challenge Sign in to your BBC account reCAPTCHA solve the puzzle';</script>",
      "<style>/* Attention Required! | Cloudflare 请先登录 登录豆瓣 */ .anomaly-modal { display: none; }</style>",
      "<noscript>JavaScript is required to continue. Verify you are human. Access Denied.</noscript>",
    ].join("");
    const htmlWithNonVisibleWall = spec.emptyHtml.replace(/<\/body>/i, `${injectedNonVisible}</body>`);

    let capturedDoc = null;
    let bodyTextBefore = "";
    const fn = loadAdapter(spec.file, {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: spec.normalUrl,
        text: async () => htmlWithNonVisibleWall,
      }),
      docOverrides: {
        onDocCreated(doc) {
          capturedDoc = doc;
          bodyTextBefore = doc.body.textContent;
        },
      },
    });
    const res = await fn(spec.args);
    assert.equal(res.error, undefined, `${spec.file}: non-visible script/style/noscript text must not trigger false-positive wall`);
    assert.equal(res.count, 0, `${spec.file}: expected count 0`);
    assert.deepEqual([...res[spec.emptyCollectionKey]], [], `${spec.file}: expected empty ${spec.emptyCollectionKey}`);
    assert.ok(capturedDoc, `${spec.file}: expected DOMParser to create a document`);
    assert.equal(
      capturedDoc.body.textContent,
      bodyTextBefore,
      `${spec.file}: wall guard must not mutate doc.body in place`,
    );
    assert.match(capturedDoc.body.textContent, /Just a moment\.\.\./, "original doc.body must retain its raw script text");
  });

  test(`${spec.file}: falls back safely when doc.body.cloneNode is absent`, async () => {
    const fn = loadAdapter(spec.file, {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: spec.normalUrl,
        text: async () => spec.emptyHtml,
      }),
      docOverrides: { disableCloneNode: true },
    });
    const res = await fn(spec.args);
    assert.equal(res.error, undefined, `${spec.file}: fallback without cloneNode must not error on empty page`);
    assert.equal(res.count, 0);
  });

  test(`${spec.file}: respects optional __bbCheckHtmlResponse hook when injected`, async () => {
    const injectedError = {
      error: "Injected runtime wall",
      hint: `Run ${spec.actionPrefix}`,
      action: spec.actionPrefix,
    };
    const fn = loadAdapter(spec.file, {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: spec.normalUrl,
        text: async () => spec.emptyHtml,
      }),
      checkHtmlResponse: () => injectedError,
    });
    const res = await fn(spec.args);
    assert.deepEqual(res, injectedError);
  });
}

test("relative-fetch HTML adapters reject wrong-origin tabs without calling fetch and allow regional domains", async () => {
  const cases = [
    {
      file: "google/search.js",
      args: { query: "test" },
      badHosts: [
        "accounts.google.com",
        "consent.google.com",
        "sorry.google.com",
        "google.evil.com",
        "sub.google.attacker.org",
        "www.google.com.evil.com",
        "evilgoogle.com",
        "evil.example",
      ],
      goodHosts: [
        "www.google.com",
        "google.com",
        "www.google.co.jp",
        "www.google.com.hk",
        "www.google.co.uk",
        "www.google.de",
        "www.google.cat",
      ],
      actionPrefix: "bb-browser open https://www.google.com",
    },
    {
      file: "bing/search.js",
      args: { query: "test" },
      badHosts: ["login.live.com", "login.microsoftonline.com", "evil.example"],
      goodHosts: ["www.bing.com", "cn.bing.com"],
      actionPrefix: "bb-browser open https://www.bing.com",
    },
    {
      file: "bbc/news.js",
      args: {},
      badHosts: ["account.bbc.com", "session.bbc.com", "evil.example"],
      goodHosts: ["www.bbc.com", "www.bbc.co.uk"],
      actionPrefix: "bb-browser open https://www.bbc.com/news",
    },
  ];

  for (const c of cases) {
    for (const badHost of c.badHosts) {
      let fetchCalled = false;
      const fn = loadAdapter(c.file, {
        location: { hostname: badHost },
        fetchImpl: async () => {
          fetchCalled = true;
          return { ok: true, status: 200, text: async () => "<html></html>" };
        },
      });
      const res = await fn(c.args);
      assert.equal(fetchCalled, false, `${c.file} must not fetch when on ${badHost}`);
      assertStructuredError(res, c.actionPrefix, `${c.file} wrong origin ${badHost}`);
    }

    for (const goodHost of c.goodHosts) {
      let fetchCalled = false;
      const fn = loadAdapter(c.file, {
        location: { hostname: goodHost },
        fetchImpl: async () => {
          fetchCalled = true;
          return {
            ok: true,
            status: 200,
            url: `https://${goodHost}/search?q=test`,
            text: async () => "<html><head><title>Normal</title></head><body>No results</body></html>",
          };
        },
      });
      const res = await fn(c.args);
      assert.equal(fetchCalled, true, `${c.file} should fetch on regional host ${goodHost}`);
      assert.equal(res.error, undefined, `${c.file} should not error on regional host ${goodHost}`);
    }
  }
});

test("pypi/search.js and arxiv/search.js use explicit origins and declare strictDomain: true", async () => {
  for (const [file, expectedPrefix] of [
    ["pypi/search.js", "https://pypi.org/search/?"],
    ["arxiv/search.js", "https://arxiv.org/search/?"],
  ]) {
    const source = readFileSync(join(REPO_ROOT, file), "utf8");
    const meta = JSON.parse(source.match(/\/\*\s*@meta\s*([\s\S]*?)\*\//)[1]);
    assert.equal(meta.strictDomain, true, `${file}: expected strictDomain: true`);

    let capturedUrl = "";
    const fn = loadAdapter(file, {
      fetchImpl: async (url) => {
        capturedUrl = url;
        return {
          ok: true,
          status: 200,
          url,
          text: async () => "<html><head><title>Search</title></head><body>No results</body></html>",
        };
      },
    });
    const res = await fn({ query: "test" });
    assert.equal(res.error, undefined);
    assert.ok(capturedUrl.startsWith(expectedPrefix), `${file}: expected URL starting with ${expectedPrefix}, got ${capturedUrl}`);
  }
});

test("bbc/news.js headlines path detects HTTP 200 login wall and returns empty cleanly on normal page", async () => {
  const blocked = loadAdapter("bbc/news.js", {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: "https://www.bbc.com/news",
      text: async () => "<html><head><title>Sign in</title></head><body>Sign in to your BBC account</body></html>",
    }),
  });
  const blockedRes = await blocked({});
  assertStructuredError(blockedRes, "bb-browser open https://www.bbc.com/news", "bbc/news headlines wall");

  const normal = loadAdapter("bbc/news.js", {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: "https://www.bbc.com/news",
      text: async () => "<html><head><title>Home - BBC News</title></head><body>Breaking news</body></html>",
    }),
  });
  const normalRes = await normal({});
  assert.equal(normalRes.error, undefined);
  assert.equal(normalRes.count, 0);
  assert.deepEqual([...normalRes.headlines], []);
});

test("google/search.js rejects spoofed Google hosts on redirect while allowing regional Google TLDs", async () => {
  for (const spoofedHost of ["google.evil.com", "sub.google.attacker.org", "www.google.com.evil.com", "sorry.google.com"]) {
    const fn = loadAdapter("google/search.js", {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: `https://${spoofedHost}/search?q=test`,
        text: async () => "<html><head><title>Normal</title></head><body>No results</body></html>",
      }),
    });
    const res = await fn({ query: "test" });
    assertStructuredError(res, "bb-browser open https://www.google.com", `google/search redirect ${spoofedHost}`);
  }

  for (const regionalHost of ["www.google.com", "www.google.co.jp", "www.google.com.hk", "www.google.cat", "www.google.de"]) {
    const fn = loadAdapter("google/search.js", {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: `https://${regionalHost}/search?q=test`,
        text: async () => "<html><head><title>Normal</title></head><body>No results</body></html>",
      }),
    });
    const res = await fn({ query: "test" });
    assert.equal(res.error, undefined, `google/search should allow regional redirect host ${regionalHost}`);
    assert.equal(res.count, 0);
  }
});
