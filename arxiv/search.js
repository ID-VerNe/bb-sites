/* @meta
{
  "name": "arxiv/search",
  "description": "搜索 arXiv 学术论文 (Search arXiv academic papers: title, authors, abstract, published, pdf_url)",
  "domain": "arxiv.org",
  "strictDomain": true,
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Number of results (default 10, max 50)"}
  },
  "readOnly": true,
  "example": "bb-browser site arxiv/search \"large language model\""
}
*/

async function(args) {
  const query = args.query;
  if (!query) return {error: 'query is required'};
  const count = Math.min(args.count || 10, 50);

  const openAction = 'bb-browser open https://arxiv.org';
  const url = `https://arxiv.org/search/?query=${encodeURIComponent(query)}&searchtype=all&start=0`;
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'arXiv blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'arXiv returned HTTP ' + resp.status + ' (anti-bot verification or rate limit). Open arXiv in the browser: ' + openAction
        : 'Make sure an arxiv.org tab is open: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (path.includes('/login') || path.includes('/signin') || path.includes('/user/login')) {
        return {
          error: 'Redirected to arXiv login (' + host + ')',
          hint: 'Open arXiv in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (path.includes('/cdn-cgi/challenge') || path.includes('/captcha') || path.includes('/challenge')) {
        return {
          error: 'arXiv anti-bot verification required',
          hint: 'Open arXiv in the browser and complete the verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!/(^|\.)arxiv\.org$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open arXiv in the browser and retry: ' + openAction,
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

  const items = doc.querySelectorAll('li.arxiv-result, ol.breathe-horizontal > li');
  const papers = [];

  items.forEach(li => {
    if (papers.length >= count) return;
    const titleEl = li.querySelector('.title');
    const title = titleEl ? titleEl.textContent.trim().replace(/\s+/g, ' ') : '';
    if (!title) return;

    const idEl = li.querySelector('.list-title a');
    const rawHref = idEl?.getAttribute('href') || '';
    const absLink = rawHref.startsWith('/') ? 'https://arxiv.org' + rawHref : rawHref;
    const arxivId = rawHref.replace(/^.*\/abs\//, '');

    const authorEls = li.querySelectorAll('.authors a');
    const authors = Array.from(authorEls).map(a => a.textContent.trim());

    const abstractEl = li.querySelector('.abstract-full') || li.querySelector('.abstract-short');
    const abstract = abstractEl ? abstractEl.textContent.trim().replace(/\s+/g, ' ').replace(/^▽ /, '').replace(/ △ Less$/, '').substring(0, 500) : '';

    const dateEl = li.querySelector('.is-size-7');
    const dateText = dateEl?.textContent?.trim() || '';
    const dateMatch = dateText.match(/Submitted\s+(\d{1,2}\s+\w+,?\s+\d{4})/);
    const published = dateMatch ? dateMatch[1] : '';

    const tagEls = li.querySelectorAll('.tag');
    const categories = Array.from(tagEls).map(t => t.textContent.trim()).filter(Boolean);

    papers.push({
      id: arxivId,
      title,
      abstract,
      authors,
      published,
      categories,
      url: absLink.startsWith('/') ? 'https://arxiv.org' + absLink : absLink,
      pdf: arxivId ? `https://arxiv.org/pdf/${arxivId}` : ''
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

  if (papers.length === 0) {
    const titleText = (doc.title || '').trim();
    const bodyText = getVisibleBodyText(doc);
    const combined = titleText + ' ' + bodyText;
    const hasChallengeEl = Boolean(doc.querySelector && doc.querySelector('#cf-challenge-running, #challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha"], #captcha-form, .g-recaptcha'));
    if (hasChallengeEl || /recaptcha|access denied|rate limit|just a moment\.\.\.|attention required! \| cloudflare|verify you are human|checking your browser|human verification/i.test(combined)) {
      return {
        error: 'arXiv anti-bot / CAPTCHA verification page detected',
        hint: 'Open arXiv in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
    const hasLoginEl = Boolean(doc.querySelector && doc.querySelector('form[action*="/login"]'));
    if (hasLoginEl && /log in|sign in/i.test(titleText)) {
      return {
        error: 'arXiv login wall detected',
        hint: 'Open arXiv in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  const totalEl = doc.querySelector('.title.is-clearfix h1');
  const totalMatch = totalEl?.textContent?.match(/of\s+([\d,]+)/);
  const totalResults = totalMatch ? parseInt(totalMatch[1].replace(/,/g, '')) : papers.length;

  return {
    query,
    totalResults,
    count: papers.length,
    papers
  };
}
