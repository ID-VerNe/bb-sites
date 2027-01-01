/* @meta
{
  "name": "pypi/search",
  "description": "搜索 PyPI Python 软件包 (Search PyPI Python packages: name, version, description, url)",
  "domain": "pypi.org",
  "strictDomain": true,
  "args": {
    "query": {"required": true, "description": "Search keyword"},
    "page": {"required": false, "description": "Page number (default 1)", "pattern": "^\\d+$"},
    "count": {"required": false, "description": "Max results to return"}
  },
  "readOnly": true,
  "example": "bb-browser site pypi/search \"machine learning\""
}
*/

async function(args) {
  const query = args.query || args._text;
  if (!query) return {error: 'Missing query. Usage: bb-browser site pypi/search "QUERY"'};
  const rawPage = args.page !== undefined && args.page !== null && args.page !== ''
    ? String(args.page).trim()
    : '';
  if (rawPage && !/^\d+$/.test(rawPage)) return {error: 'Invalid argument: page must be numeric'};
  const parsedPage = parseInt(rawPage, 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;
  const openAction = 'bb-browser open https://pypi.org';
  const params = new URLSearchParams({q: String(query), page: String(page)});
  const url = 'https://pypi.org/search/?' + params.toString();
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'PyPI blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'PyPI returned HTTP ' + resp.status + ' (anti-bot challenge or login required). Open PyPI in the browser: ' + openAction
        : 'Make sure a pypi.org tab is open: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (path.includes('/account/login') || path.includes('/login') || path.includes('/signin')) {
        return {
          error: 'Redirected to PyPI login (' + host + ')',
          hint: 'Open PyPI in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (path.includes('/cdn-cgi/challenge') || path.includes('/captcha') || path.includes('/challenge')) {
        return {
          error: 'PyPI anti-bot challenge required',
          hint: 'Open PyPI in the browser and complete the verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!/(^|\.)pypi\.org$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open PyPI in the browser and retry: ' + openAction,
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

  const snippets = doc.querySelectorAll('a.package-snippet');
  const packages = [];

  snippets.forEach(el => {
    const name = el.querySelector('.package-snippet__name')?.textContent?.trim();
    if (!name) return;
    const description = el.querySelector('.package-snippet__description')?.textContent?.trim() || '';
    const dateEl = el.querySelector('.package-snippet__created time');
    const date = dateEl?.getAttribute('datetime') || null;
    const href = el.getAttribute('href') || '';
    packages.push({
      name,
      description: description.substring(0, 300),
      date,
      url: href.startsWith('/') ? `https://pypi.org${href}` : `https://pypi.org/project/${name}/`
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
    const hasChallengeEl = Boolean(doc.querySelector && doc.querySelector('#cf-challenge-running, #challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha"], #captcha-form, .g-recaptcha'));
    if (hasChallengeEl || /client challenge|just a moment\.\.\.|attention required! \| cloudflare|checking your browser|verify you are human|bot protection|javascript is required to continue|access denied/i.test(combined)) {
      return {
        error: 'PyPI anti-bot / Client Challenge page detected',
        hint: 'Open PyPI in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
    const hasLoginEl = Boolean(doc.querySelector && doc.querySelector('form[action*="/account/login"]'));
    if (hasLoginEl && /log in/i.test(titleText)) {
      return {
        error: 'PyPI login wall detected',
        hint: 'Open PyPI in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  const finalPackages = limit !== null ? packages.slice(0, limit) : packages;
  return {query, page: Number(page), count: finalPackages.length, packages: finalPackages};
}
