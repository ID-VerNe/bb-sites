/* @meta
{
  "name": "douban/top250",
  "description": "获取豆瓣电影 Top 250 榜单 (Get Douban Top 250 movies list: rank, title, rating, quote, url)",
  "domain": "movie.douban.com",
  "args": {
    "start": {"required": false, "description": "Start position (default: 0, step by 25). Use 0 for #1-25, 25 for #26-50, etc."}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site douban/top250"
}
*/

async function(args) {
  const start = parseInt(args.start) || 0;

  const openAction = 'bb-browser open https://movie.douban.com/top250';
  const resp = await fetch('https://movie.douban.com/top250?start=' + start, {credentials: 'include'});
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 418 || resp.status === 429;
    return {
      error: isBlocked ? 'Douban blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'Douban returned HTTP ' + resp.status + ' (login or anti-bot verification required). Open Douban in the browser: ' + openAction
        : 'Open Douban in the browser and retry: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (host.includes('accounts.douban.com') || path.includes('/passport/login') || path.includes('/login')) {
        return {
          error: 'Redirected to Douban login (' + host + ')',
          hint: 'Open Douban in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (host.includes('sec.douban.com') || path.includes('/misc/sorry') || path.includes('/captcha')) {
        return {
          error: 'Douban anti-bot verification required (' + host + ')',
          hint: 'Open Douban in the browser and complete the verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!/(^|\.)douban\.com$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open Douban in the browser and retry: ' + openAction,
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

  const items = [];
  doc.querySelectorAll('.grid_view .item').forEach(function(el) {
    var rank = el.querySelector('.pic em');
    var titleEl = el.querySelector('.hd a .title');
    var otherTitleEl = el.querySelector('.hd a .other');
    var ratingEl = el.querySelector('.rating_num');
    var link = el.querySelector('.hd a');
    var quoteEl = el.querySelector('.quote .inq') || el.querySelector('.quote span');
    var infoEl = el.querySelector('.bd p');

    // Vote count is in a span like "3268455人评价"
    var voteSpans = el.querySelectorAll('.bd div span');
    var votes = null;
    voteSpans.forEach(function(sp) {
      var m = sp.textContent.match(/(\d+)人评价/);
      if (m) votes = parseInt(m[1]);
    });

    var id = link?.href?.match(/subject\/(\d+)/)?.[1];

    // Parse info line for director, year, region, genre
    var infoText = infoEl ? infoEl.textContent.trim() : '';
    var lines = infoText.split('\n').map(function(l) { return l.trim(); }).filter(Boolean);
    var directorLine = lines[0] || '';
    var metaLine = lines[1] || '';
    var metaParts = metaLine.split('/').map(function(p) { return p.trim(); });

    items.push({
      rank: rank ? parseInt(rank.textContent) : null,
      id: id,
      title: titleEl ? titleEl.textContent.trim() : '',
      other_title: otherTitleEl ? otherTitleEl.textContent.trim().replace(/^\s*\/\s*/, '') : '',
      rating: ratingEl ? parseFloat(ratingEl.textContent) : null,
      votes: votes,
      quote: quoteEl ? quoteEl.textContent.trim() : '',
      year: metaParts[0] || '',
      region: metaParts[1] || '',
      genre: metaParts[2] || '',
      url: link ? link.href : ''
    });
  });

  function getVisibleBodyText(doc) {
    var body = doc && doc.body;
    if (!body) return '';
    if (typeof body.cloneNode === 'function') {
      var clone = body.cloneNode(true);
      if (clone && typeof clone.querySelectorAll === 'function') {
        clone.querySelectorAll('script, style, noscript').forEach(function(el) {
          if (typeof el.remove === 'function') el.remove();
        });
      }
      return String((clone && clone.textContent) || '').replace(/\s+/g, ' ').trim();
    }
    return String(body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  if (items.length === 0) {
    var titleText = (doc.title || '').trim();
    var bodyText = getVisibleBodyText(doc);
    var combined = titleText + ' ' + bodyText;
    var hasCaptchaEl = Boolean(doc.querySelector && doc.querySelector('#captcha_image, input[name="captcha-solution"], form[action*="/misc/sorry"], #captcha-form, .g-recaptcha, #cf-challenge-running, #challenge-form, .cf-turnstile, iframe[src*="captcha"]'));
    if (hasCaptchaEl || /禁止访问|异常请求|检测到有异常请求|sec\.douban\.com|请输入验证码|verify you are human|just a moment\.\.\.|attention required! \| cloudflare/i.test(combined)) {
      return {
        error: 'Douban anti-bot / CAPTCHA verification page detected',
        hint: 'Open Douban in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
    var hasLoginEl = Boolean(doc.querySelector && doc.querySelector('form[action*="accounts.douban.com"], .account-form'));
    if (hasLoginEl || /登录豆瓣|accounts\.douban\.com/i.test(combined)) {
      return {
        error: 'Douban login wall detected',
        hint: 'Open Douban in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  return {
    start: start,
    count: items.length,
    total: 250,
    has_more: start + items.length < 250,
    next_start: start + items.length < 250 ? start + 25 : null,
    items: items
  };
}
