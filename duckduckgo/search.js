/* @meta
{
  "name": "duckduckgo/search",
  "description": "搜索 DuckDuckGo 网页结果 (Search DuckDuckGo HTML lite web results: title, url, snippet)",
  "domain": "duckduckgo.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Max results to return"}
  },
  "readOnly": true,
  "example": "bb-browser site duckduckgo/search \"bb-browser CLI\""
}
*/

async function(args) {
  if (!args.query) return {error: 'Missing argument: query', hint: 'Provide a search query string'};
  const rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;

  const openAction = 'bb-browser open https://duckduckgo.com';
  const url = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(args.query);
  const resp = await fetch(url);
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'DuckDuckGo blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'DuckDuckGo returned HTTP ' + resp.status + ' (anti-bot verification required). Open DuckDuckGo in the browser: ' + openAction
        : 'Open DuckDuckGo in the browser and retry: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (path.includes('/anomaly') || path.includes('/captcha') || path.includes('/challenge')) {
        return {
          error: 'DuckDuckGo anti-bot verification required',
          hint: 'Open DuckDuckGo in the browser and complete the challenge, then retry: ' + openAction,
          action: openAction
        };
      }
      if (path.includes('/login') || path.includes('/signin') || !/(^|\.)duckduckgo\.com$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open DuckDuckGo in the browser and retry: ' + openAction,
          action: openAction
        };
      }
    } catch (e) {}
  }

  const html = await resp.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  if (typeof __bbCheckHtmlResponse === 'function') {
    const runtimeBlock = __bbCheckHtmlResponse(resp, html, doc);
    if (runtimeBlock) return runtimeBlock;
  }

  const items = doc.querySelectorAll('.result');
  const results = [];
  items.forEach(el => {
    const anchor = el.querySelector('.result__a');
    if (!anchor) return;
    const title = anchor.textContent.trim();
    let href = anchor.getAttribute('href') || '';
    // DuckDuckGo lite wraps URLs in a redirect; extract the actual URL if present
    const udMatch = href.match(/[?&]uddg=([^&]+)/);
    if (udMatch) href = decodeURIComponent(udMatch[1]);
    const snippetEl = el.querySelector('.result__snippet');
    const snippet = snippetEl ? snippetEl.textContent.trim() : '';
    results.push({title, url: href, snippet});
  });

  function getVisibleBodyText(doc) {
    const body = doc && doc.body;
    if (!body) return '';
    if (typeof body.cloneNode === 'function') {
      const clone = body.cloneNode(true);
      if (clone && typeof clone.querySelectorAll === 'function') {
        clone.querySelectorAll('script, style, noscript').forEach(el => {
          if (typeof el.remove === 'function') el.remove();
        });
      }
      return String(clone?.textContent || '').replace(/\s+/g, ' ').trim();
    }
    return String(body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  if (results.length === 0) {
    const titleText = (doc.title || '').trim();
    const bodyText = getVisibleBodyText(doc);
    const hasChallengeEl = Boolean(doc.querySelector && doc.querySelector('#challenge-form, .anomaly-modal, form[action*="anomaly"], #captcha-form, .g-recaptcha, #cf-challenge-running, .cf-turnstile, iframe[src*="captcha"]'));
    if (resp.status === 202 || hasChallengeEl || /bots use duckduckgo too|unfortunately, bots use duckduckgo|select all squares containing|complete the following challenge|verify you are human|just a moment\.\.\.|attention required! \| cloudflare|anomaly-modal/i.test(titleText + ' ' + bodyText)) {
      return {
        error: 'DuckDuckGo anti-bot / CAPTCHA challenge detected',
        hint: 'Open DuckDuckGo in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  const finalResults = limit !== null ? results.slice(0, limit) : results;
  return {query: args.query, count: finalResults.length, results: finalResults};
}
