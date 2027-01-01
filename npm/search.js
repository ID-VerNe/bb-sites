/* @meta
{
  "name": "npm/search",
  "description": "搜索 npm 软件包 (Search npm packages via registry API: name, version, description, downloads, url)",
  "domain": "www.npmjs.com",
  "args": {
    "query": {"type": "string", "description": "Search query", "required": true},
    "count": {"type": "number", "description": "Number of results (default 20, max 250)", "default": 20}
  },
  "readOnly": true,
  "example": "bb-browser site npm/search \"react state management\""
}
*/

async function(args) {
  const query = args.query;
  if (!query) return {error: 'Missing required argument: query'};
  const count = Math.min(args.count || 20, 250);

  const openAction = 'bb-browser open https://www.npmjs.com';
  const url = `https://www.npmjs.com/search?q=${encodeURIComponent(query)}`;
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'npm blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'npm returned HTTP ' + resp.status + ' (anti-bot challenge or login required). Open npmjs.com in the browser: ' + openAction
        : 'Make sure a npmjs.com tab is open: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (path.includes('/login') || path.includes('/signin')) {
        return {
          error: 'Redirected to npm login (' + host + ')',
          hint: 'Open npmjs.com in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (path.includes('/cdn-cgi/challenge') || path.includes('/captcha')) {
        return {
          error: 'npm anti-bot challenge required',
          hint: 'Open npmjs.com in the browser and complete the verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!/(^|\.)npmjs\.com$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open npmjs.com in the browser and retry: ' + openAction,
          action: openAction
        };
      }
    } catch (e) {}
  }

  const html = await resp.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');

  if (typeof __bbCheckHtmlResponse === 'function') {
    const runtimeBlock = __bbCheckHtmlResponse(resp, html, doc);
    if (runtimeBlock) return runtimeBlock;
  }

  const sections = doc.querySelectorAll('section[class]');
  const packages = [];

  sections.forEach(section => {
    if (packages.length >= count) return;
    const nameEl = section.querySelector('a[href^="/package/"] h3');
    if (!nameEl) return;
    const name = nameEl.textContent.trim();
    const link = nameEl.closest('a');
    const descEl = section.querySelector('p');
    const description = descEl ? descEl.textContent.trim().substring(0, 300) : '';
    const spans = Array.from(section.querySelectorAll('span'));
    const versionSpan = spans.find(s => /^\d+\.\d+/.test(s.textContent.trim()));
    const version = versionSpan ? versionSpan.textContent.trim() : null;

    packages.push({
      name,
      version,
      description,
      url: `https://www.npmjs.com/package/${name}`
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

  if (packages.length === 0) {
    const titleText = (doc.title || '').trim();
    const bodyText = getVisibleBodyText(doc);
    const combined = titleText + ' ' + bodyText;
    const hasChallengeEl = Boolean(doc.querySelector && doc.querySelector('#cf-challenge-running, #challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"], #captcha-form, .g-recaptcha, iframe[src*="captcha"]'));
    if (hasChallengeEl || /just a moment\.\.\.|attention required! \| cloudflare|checking your browser|verify you are human|enable javascript and cookies to continue|access denied/i.test(combined)) {
      return {
        error: 'npm anti-bot / Cloudflare challenge detected',
        hint: 'Open npmjs.com in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
    const hasLoginEl = Boolean(doc.querySelector && doc.querySelector('form[action*="/login"]'));
    if (hasLoginEl && /sign in/i.test(titleText)) {
      return {
        error: 'npm login wall detected',
        hint: 'Open npmjs.com in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  return {query, count: packages.length, packages};
}
