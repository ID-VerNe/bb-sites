/* @meta
{
  "name": "bing/search",
  "description": "Bing 搜索 (Bing search: title, url, snippet)",
  "domain": "www.bing.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Number of results (default 10)", "pattern": "^\\d+$"}
  },
  "readOnly": true,
  "example": "bb-browser site bing/search \"Claude Code\""
}
*/

async function(args) {
  const query = args.query;
  if (!query) return {error: 'query is required'};
  const rawCount = args.count !== undefined && args.count !== null && args.count !== ''
    ? String(args.count).trim()
    : '';
  if (rawCount && !/^\d+$/.test(rawCount)) return {error: 'Invalid argument: count must be numeric'};
  const parsedCount = parseInt(rawCount, 10);
  const count = Math.min(Math.max(Number.isFinite(parsedCount) ? parsedCount : 10, 1), 50);

  const openAction = 'bb-browser open https://www.bing.com';
  const currentHost = typeof location !== 'undefined' && location && location.hostname ? location.hostname.toLowerCase() : '';
  if (currentHost && (/(^|\.)(login\.live\.com|login\.microsoftonline\.com)$/i.test(currentHost) || !/(^|\.)bing\.com$/i.test(currentHost))) {
    return {
      error: 'Unexpected Bing tab origin: ' + currentHost,
      hint: 'Open Bing in the browser and complete any sign-in or verification prompt, then retry: ' + openAction,
      action: openAction
    };
  }

  const params = new URLSearchParams({q: String(query), count: String(count)});
  const url = '/search?' + params.toString();
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'Bing blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'Bing returned HTTP ' + resp.status + ' (verification or login required). Open Bing in the browser: ' + openAction
        : 'Make sure a bing.com tab is open: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (/(^|\.)(login\.live\.com|login\.microsoftonline\.com)$/i.test(host) || path.includes('/login') || path.includes('/signin')) {
        return {
          error: 'Redirected to Bing login (' + host + ')',
          hint: 'Open Bing in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (path.includes('/turing/captcha') || path.includes('/challenge') || path.includes('/captcha')) {
        return {
          error: 'Bing CAPTCHA / anti-bot verification required',
          hint: 'Open Bing in the browser and complete the verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!/(^|\.)bing\.com$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open Bing in the browser and retry: ' + openAction,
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

  const items = doc.querySelectorAll('li.b_algo');
  const results = [];
  items.forEach(li => {
    const anchor = li.querySelector('h2 > a');
    if (!anchor) return;
    const title = anchor.textContent.trim();
    const href = anchor.getAttribute('href') || '';
    const snippet = (li.querySelector('p') || {}).textContent || '';
    results.push({title, url: href, snippet: snippet.trim()});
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
    const hasCaptchaEl = Boolean(doc.querySelector && doc.querySelector('#b_captcha, .b_captcha, #captcha-form, .g-recaptcha, #cf-challenge-running, #challenge-form, .cf-turnstile, iframe[src*="captcha"]'));
    if (hasCaptchaEl || /solve the puzzle|one last step|unusual traffic|verify you are human|are you a robot|just a moment\.\.\.|attention required! \| cloudflare|请完成人机验证|安全验证/i.test(titleText + ' ' + bodyText)) {
      return {
        error: 'Bing anti-bot / CAPTCHA verification page detected',
        hint: 'Open Bing in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
    if (/sign in to your microsoft account/i.test(titleText + ' ' + bodyText)) {
      return {
        error: 'Bing login wall detected',
        hint: 'Open Bing in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  return {query, count: results.length, results};
}
