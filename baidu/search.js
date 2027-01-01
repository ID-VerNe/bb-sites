/* @meta
{
  "name": "baidu/search",
  "description": "百度搜索 (Baidu search: title, url, snippet)",
  "domain": "www.baidu.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Number of results (default 10)", "pattern": "^\\d+$"}
  },
  "readOnly": true,
  "example": "bb-browser site baidu/search \"Claude Code\""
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

  const openAction = 'bb-browser open https://www.baidu.com';
  const params = new URLSearchParams({wd: String(query), rn: String(count)});
  const url = 'https://www.baidu.com/s?' + params.toString();
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'Baidu blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'Baidu returned HTTP ' + resp.status + ' (verification or login required). Open Baidu in the browser: ' + openAction
        : 'Make sure a baidu.com tab is open: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (host.includes('wappass.baidu.com') || path.includes('/captcha') || path.includes('/v2/sapi/')) {
        return {
          error: 'Baidu security verification (CAPTCHA) required',
          hint: 'Open Baidu in the browser and complete the security verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (host.includes('passport.baidu.com') || path.includes('/login')) {
        return {
          error: 'Redirected to Baidu login (' + host + ')',
          hint: 'Open Baidu in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!/(^|\.)baidu\.com$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open Baidu in the browser and retry: ' + openAction,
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

  const containers = doc.querySelectorAll('div.result, div.c-container');
  const results = [];

  containers.forEach(el => {
    const titleEl = el.querySelector('h3 a') || el.querySelector('a[href]');
    if (!titleEl) return;

    const title = (titleEl.textContent || '').trim();
    if (!title) return;

    const href = titleEl.getAttribute('href') || '';

    let snippet = '';
    const snippetCandidates = [
      'span.content-right_8Zs40',
      '.c-abstract',
      '.c-span-last',
      'span[class*="content-right"]',
      'div[class*="abstract"]',
      'span[class*="content"]',
      '.c-row .c-span9',
      'p'
    ];
    for (const sel of snippetCandidates) {
      const snippetEl = el.querySelector(sel);
      if (snippetEl) {
        const text = (snippetEl.textContent || '').trim();
        if (text && text.length > 10) { snippet = text; break; }
      }
    }
    if (!snippet) {
      const textContent = el.textContent || '';
      const titleText = title;
      const remaining = textContent.replace(titleText, '').trim();
      if (remaining.length > 20) snippet = remaining.substring(0, 300);
    }

    results.push({
      title: title,
      url: href,
      snippet: snippet.substring(0, 300)
    });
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
    const combined = titleText + ' ' + bodyText;
    const hasCaptchaEl = Boolean(doc.querySelector && doc.querySelector('#vcode-body, .pass-vcode, .vcode-spin-img, #captcha-form, .g-recaptcha, #cf-challenge-running, #challenge-form, .cf-turnstile, iframe[src*="captcha"]'));
    if (hasCaptchaEl || /百度安全验证|安全验证|请完成安全验证|请输入验证码|wappass\.baidu\.com|verify you are human|just a moment\.\.\.|attention required! \| cloudflare/i.test(combined)) {
      return {
        error: 'Baidu security verification (CAPTCHA) page detected',
        hint: 'Open Baidu in the browser and complete the security verification, then retry: ' + openAction,
        action: openAction
      };
    }
    const hasLoginEl = Boolean(doc.querySelector && doc.querySelector('#TANGRAM__PSP_4__form, form[action*="passport.baidu.com"]'));
    if (hasLoginEl || /百度帐号登录|passport\.baidu\.com/i.test(combined)) {
      return {
        error: 'Baidu login wall detected',
        hint: 'Open Baidu in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  return {
    query: query,
    count: results.length,
    results: results
  };
}
