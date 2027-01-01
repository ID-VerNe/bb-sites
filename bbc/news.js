/* @meta
{
  "name": "bbc/news",
  "description": "获取 BBC 新闻头条或搜索新闻 (Get BBC News headlines via RSS or search: title, summary, link, pubDate)",
  "domain": "www.bbc.com",
  "args": {
    "query": {"required": false, "description": "Search query. If omitted, returns top headlines from RSS feed"},
    "count": {"required": false, "description": "Max results to return (default 20)"}
  },
  "readOnly": true,
  "example": "bb-browser site bbc/news \"climate change\""
}
*/

async function(args) {
  const count = Math.min(parseInt(args.count) || 20, 50);
  const openAction = 'bb-browser open https://www.bbc.com/news';

  const currentHost = typeof location !== 'undefined' && location && location.hostname ? location.hostname.toLowerCase() : '';
  if (currentHost && (/^(account|session|id)\./i.test(currentHost) || !/(^|\.)(bbc\.com|bbc\.co\.uk)$/i.test(currentHost))) {
    return {
      error: 'Unexpected BBC tab origin: ' + currentHost,
      hint: 'Open BBC News in the browser and complete any sign-in or consent prompt, then retry: ' + openAction,
      action: openAction
    };
  }

  function checkBlockedResponse(resp) {
    if (!resp.ok) {
      const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
      return {
        error: isBlocked ? 'BBC blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
        hint: isBlocked
          ? 'BBC returned HTTP ' + resp.status + ' (login or anti-bot verification required). Open BBC News in the browser: ' + openAction
          : 'Make sure a bbc.com tab is open: ' + openAction,
        action: openAction
      };
    }
    if (resp.url) {
      try {
        const landed = new URL(resp.url);
        const host = landed.hostname.toLowerCase();
        const path = landed.pathname.toLowerCase();
        if (/^(account|session|id)\./i.test(host) || path.includes('/signin') || path.includes('/login')) {
          return {
            error: 'Redirected to BBC login (' + host + ')',
            hint: 'Open BBC News in the browser and sign in, then retry: ' + openAction,
            action: openAction
          };
        }
        if (path.includes('/captcha') || path.includes('/challenge') || path.includes('/cdn-cgi/challenge')) {
          return {
            error: 'BBC anti-bot verification required',
            hint: 'Open BBC News in the browser and complete the verification, then retry: ' + openAction,
            action: openAction
          };
        }
        if (!/(^|\.)(bbc\.com|bbc\.co\.uk)$/i.test(host)) {
          return {
            error: 'Redirected to unexpected host: ' + host,
            hint: 'Open BBC News in the browser and retry: ' + openAction,
            action: openAction
          };
        }
      } catch (e) {}
    }
    return null;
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

  function checkEmptyHtmlWall(doc) {
    const titleText = (doc.title || '').trim();
    const bodyText = getVisibleBodyText(doc);
    const combined = titleText + ' ' + bodyText;
    const hasChallengeEl = Boolean(doc.querySelector && doc.querySelector('#cf-challenge-running, #challenge-form, .cf-turnstile, #captcha-form, .g-recaptcha, iframe[src*="captcha"], iframe[src*="challenges.cloudflare.com"]'));
    if (hasChallengeEl || /just a moment\.\.\.|attention required! \| cloudflare|verify you are human|checking your browser|access denied/i.test(combined)) {
      return {
        error: 'BBC anti-bot / verification page detected',
        hint: 'Open BBC News in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
    const hasLoginEl = Boolean(doc.querySelector && doc.querySelector('#signin-page, form[action*="account.bbc.com"]'));
    if (hasLoginEl || /sign in to your bbc account|register for a bbc account/i.test(combined)) {
      return {
        error: 'BBC login wall detected',
        hint: 'Open BBC News in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
    return null;
  }

  if (!args.query) {
    const resp = await fetch('/news', {credentials: 'include'});
    const respErr = checkBlockedResponse(resp);
    if (respErr) return respErr;
    const html = await resp.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    if (typeof __bbCheckHtmlResponse === 'function') {
      const runtimeBlock = __bbCheckHtmlResponse(resp, html, doc);
      if (runtimeBlock) return runtimeBlock;
    }

    const headlines = [];
    const seen = new Set();
    doc.querySelectorAll('a[href*="/news/articles/"], a[href*="/news/live/"]').forEach(a => {
      if (headlines.length >= count) return;
      const href = a.getAttribute('href') || '';
      if (seen.has(href)) return;
      const heading = a.querySelector('h2, h3, span[role="text"]');
      const title = heading ? heading.textContent.trim() : a.textContent.trim();
      if (!title || title.length < 5) return;
      seen.add(href);
      const fullUrl = href.startsWith('http') ? href : 'https://www.bbc.com' + href;
      headlines.push({title, url: fullUrl});
    });
    if (headlines.length === 0) {
      const wallErr = checkEmptyHtmlWall(doc);
      if (wallErr) return wallErr;
    }
    return {source: 'BBC News', count: headlines.length, headlines};
  }

  const resp = await fetch('/search?q=' + encodeURIComponent(args.query), {credentials: 'include'});
  const respErr = checkBlockedResponse(resp);
  if (respErr) return respErr;
  const html = await resp.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  if (typeof __bbCheckHtmlResponse === 'function') {
    const runtimeBlock = __bbCheckHtmlResponse(resp, html, doc);
    if (runtimeBlock) return runtimeBlock;
  }

  const results = [];

  // BBC search results use various selectors; try common patterns
  // Pattern 1: search result links with data attributes or structured containers
  const links = doc.querySelectorAll('a[href]');
  const seen = new Set();
  links.forEach(a => {
    if (results.length >= count) return;
    const href = a.getAttribute('href') || '';
    // Only keep bbc.co.uk/news or bbc.com/news article links
    if (!(href.includes('/news/') || href.includes('/sport/') || href.includes('/reel/'))) return;
    if (!href.startsWith('http')) return;
    if (seen.has(href)) return;

    // Look for a heading or substantial text inside the anchor
    const heading = a.querySelector('h1, h2, h3, h4, span, p');
    const title = heading ? heading.textContent.trim() : a.textContent.trim();
    if (!title || title.length < 5) return;

    seen.add(href);

    // Try to find a sibling or parent description
    let description = '';
    const parent = a.closest('li, div, article');
    if (parent) {
      const pTags = parent.querySelectorAll('p');
      for (const p of pTags) {
        const txt = p.textContent.trim();
        if (txt.length > 20 && txt !== title) {
          description = txt.substring(0, 300);
          break;
        }
      }
    }

    results.push({title, description, url: href});
  });

  if (results.length === 0) {
    const wallErr = checkEmptyHtmlWall(doc);
    if (wallErr) return wallErr;
  }

  return {query: args.query, count: results.length, results};
}
