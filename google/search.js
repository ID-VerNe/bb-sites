/* @meta
{
  "name": "google/search",
  "description": "Google 搜索 (Google search: title, url, snippet)",
  "domain": "www.google.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Number of results (default 10)", "pattern": "^\\d+$"}
  },
  "readOnly": true,
  "example": "bb-browser site google/search \"bb-browser\""
}
*/

async function(args) {
  if (!args.query) return {error: 'Missing argument: query', hint: 'Provide a search query string'};
  const rawCount = args.count !== undefined && args.count !== null && args.count !== ''
    ? String(args.count).trim()
    : '';
  if (rawCount && !/^\d+$/.test(rawCount)) return {error: 'Invalid argument: count must be numeric'};
  const parsedNum = parseInt(rawCount, 10);
  const num = Math.min(Math.max(Number.isFinite(parsedNum) ? parsedNum : 10, 1), 100);

  const openAction = 'bb-browser open https://www.google.com';
  function isGoogleHost(host) {
    return /(?:^|\.)google\.(?:com|cat|[a-z]{2}|(?:co|com)\.[a-z]{2})$/i.test(host);
  }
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
  const currentHost = typeof location !== 'undefined' && location && location.hostname ? location.hostname.toLowerCase() : '';
  if (currentHost && (/^(accounts|consent|sorry)\./i.test(currentHost) || !isGoogleHost(currentHost))) {
    return {
      error: 'Unexpected Google tab origin: ' + currentHost,
      hint: 'Open Google in the browser and complete any sign-in or consent prompt, then retry: ' + openAction,
      action: openAction
    };
  }

  // Navigate to search URL and parse rendered DOM instead of fetching HTML
  // (Google returns different HTML for programmatic fetch vs browser navigation)
  const params = new URLSearchParams({q: String(args.query), num: String(num)});
  const url = '/search?' + params.toString();
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'Google blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'Google returned HTTP ' + resp.status + ' (CAPTCHA, consent, or login wall). Open Google in the browser to verify: ' + openAction
        : 'Make sure a google.com tab is open: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (host.startsWith('consent.')) {
        return {
          error: 'Google consent wall detected (' + host + ')',
          hint: 'Open Google in the browser and accept the consent prompt, then retry: ' + openAction,
          action: openAction
        };
      }
      if (host.startsWith('accounts.') || path.includes('/servicelogin') || path.includes('/signin')) {
        return {
          error: 'Redirected to Google login (' + host + ')',
          hint: 'Open Google in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (host.startsWith('sorry.') || path.startsWith('/sorry')) {
        return {
          error: 'Google CAPTCHA / unusual traffic verification required',
          hint: 'Open Google in the browser and complete the CAPTCHA verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!isGoogleHost(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open Google in the browser and retry: ' + openAction,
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

  function extractTextExcludingHeadingAndCite(root, maxChars) {
    const parts = [];
    let collectedLen = 0;
    let leadingTrimmed = false;

    function walk(node) {
      if (!node || collectedLen >= maxChars) return;
      const children = node.childNodes;
      if (!children || !children.length) return;
      for (let i = 0; i < children.length; i++) {
        if (collectedLen >= maxChars) return;
        const child = children[i];
        if (!child) continue;
        if (child.nodeType === 3) {
          let val = child.nodeValue || child.textContent || '';
          if (!leadingTrimmed) {
            val = val.replace(/^\s+/, '');
            if (!val) continue;
            leadingTrimmed = true;
          }
          parts.push(val);
          collectedLen += val.length;
        } else if (child.nodeType === 1) {
          const tag = (child.tagName || '').toUpperCase();
          if (tag === 'H3' || tag === 'CITE') continue;
          walk(child);
        }
      }
    }

    walk(root);
    return parts.join('').trim().substring(0, maxChars);
  }

  // Try multiple selectors — Google changes DOM structure frequently
  const results = [];
  const seen = new Set();

  // Strategy 1: h3 elements with parent anchor (most reliable)
  const headings = doc.querySelectorAll('h3');
  for (const h3 of headings) {
    if (results.length >= num) break;
    const anchor = h3.closest('a') || h3.parentElement?.querySelector('a[href]');
    if (!anchor) continue;
    const link = anchor.getAttribute('href');
    if (!link || link.startsWith('/search') || link.startsWith('#')) continue;

    const normalizedUrl = link.startsWith('/url?q=')
      ? decodeURIComponent(link.split('/url?q=')[1].split('&')[0])
      : link;
    if (seen.has(normalizedUrl)) continue;
    seen.add(normalizedUrl);

    const h3RawText = h3.textContent || '';
    const h3Title = h3RawText.trim();

    // Find snippet: walk up to the result container and grab text
    let snippet = '';
    // Go up to find the result container (typically 3-5 levels up from h3)
    let container = h3;
    for (let i = 0; i < 5; i++) {
      container = container.parentElement;
      if (!container) break;
      // Check if this container has enough text content beyond the heading
      const allText = container.textContent || '';
      if (allText.length > h3RawText.length + 50) {
        const remaining = extractTextExcludingHeadingAndCite(container, 300);
        if (remaining.length > 30) {
          snippet = remaining;
          break;
        }
      }
    }

    // Fallback: look for spans with substantial text in nearby elements
    if (!snippet) {
      const parent = h3.closest('[data-ved]') || h3.parentElement?.parentElement?.parentElement;
      if (parent) {
        const spans = parent.querySelectorAll('span');
        for (const sp of spans) {
          const txt = sp.textContent.trim();
          if (txt.length > 40 && txt !== h3Title) {
            snippet = txt;
            break;
          }
        }
      }
    }

    results.push({
      title: h3Title,
      url: normalizedUrl,
      snippet: snippet
    });
  }

  if (results.length === 0) {
    const titleText = (doc.title || '').trim();
    const bodyText = getVisibleBodyText(doc);
    const combined = titleText + ' ' + bodyText;
    const hasConsentEl = Boolean(doc.querySelector && doc.querySelector('form[action*="consent.google"]'));
    if (hasConsentEl || /before you continue to google/i.test(combined)) {
      return {
        error: 'Google consent wall detected',
        hint: 'Open Google in the browser and accept the consent prompt, then retry: ' + openAction,
        action: openAction
      };
    }
    const hasCaptchaEl = Boolean(doc.querySelector && doc.querySelector('#captcha-form, form[action*="/sorry"], .g-recaptcha, iframe[src*="recaptcha"], #cf-challenge-running, #challenge-form, .cf-turnstile'));
    if (hasCaptchaEl || /^sorry\b/i.test(titleText) || /unusual traffic from your computer network|our systems have detected unusual traffic|i'm not a robot|verify you are human|just a moment\.\.\.|attention required! \| cloudflare|checking your browser/i.test(combined)) {
      return {
        error: 'Google CAPTCHA / anti-bot verification page detected',
        hint: 'Open Google in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  return {query: args.query, count: results.length, results};
}
