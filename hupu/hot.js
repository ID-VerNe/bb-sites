/* @meta
{
  "name": "hupu/hot",
  "description": "虎扑热帖 (Hupu hot posts: title, replies, forum)",
  "domain": "bbs.hupu.com",
  "args": {},
  "readOnly": true,
  "example": "bb-browser site hupu/hot"
}
*/

async function(args) {
  const openAction = 'bb-browser open https://bbs.hupu.com/all-gambia';
  const resp = await fetch('https://bbs.hupu.com/all-gambia');
  if (!resp.ok) {
    const isBlocked = resp.status === 401 || resp.status === 403 || resp.status === 429;
    return {
      error: isBlocked ? 'Hupu blocked request (HTTP ' + resp.status + ')' : 'HTTP ' + resp.status,
      hint: isBlocked
        ? 'Hupu returned HTTP ' + resp.status + ' (login or anti-bot verification required). Open Hupu in the browser: ' + openAction
        : 'Open Hupu in the browser and retry: ' + openAction,
      action: openAction
    };
  }

  if (resp.url) {
    try {
      const landed = new URL(resp.url);
      const host = landed.hostname.toLowerCase();
      const path = landed.pathname.toLowerCase();
      if (host.includes('passport.hupu.com') || path.includes('/login') || path.includes('/signin')) {
        return {
          error: 'Redirected to Hupu login (' + host + ')',
          hint: 'Open Hupu in the browser and sign in, then retry: ' + openAction,
          action: openAction
        };
      }
      if (path.includes('/verify') || path.includes('/captcha') || path.includes('/challenge')) {
        return {
          error: 'Hupu anti-bot verification required',
          hint: 'Open Hupu in the browser and complete the verification, then retry: ' + openAction,
          action: openAction
        };
      }
      if (!/(^|\.)hupu\.com$/i.test(host)) {
        return {
          error: 'Redirected to unexpected host: ' + host,
          hint: 'Open Hupu in the browser and retry: ' + openAction,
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

  const items = [...doc.querySelectorAll('.list-item-wrap')].map((wrap, i) => {
    const link = wrap.querySelector('.t-info > a');
    const titleEl = wrap.querySelector('.t-title');
    const lightsEl = wrap.querySelector('.t-lights');
    const repliesEl = wrap.querySelector('.t-replies');
    const labelEl = wrap.querySelector('.t-label a');
    if (!link || !titleEl) return null;
    const href = link.getAttribute('href') || '';
    const tid = href.replace(/\D/g, '');
    const lights = parseInt((lightsEl?.textContent || '').replace(/\D/g, '')) || 0;
    const replies = parseInt((repliesEl?.textContent || '').replace(/\D/g, '')) || 0;
    const isHot = (link.className || '').includes('hot');
    return {
      rank: i + 1,
      tid,
      title: titleEl.textContent.trim(),
      url: 'https://bbs.hupu.com' + href,
      lights,
      replies,
      isHot,
      forum: labelEl?.textContent.trim() || ''
    };
  }).filter(Boolean);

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

  if (items.length === 0) {
    const titleText = (doc.title || '').trim();
    const bodyText = getVisibleBodyText(doc);
    const combined = titleText + ' ' + bodyText;
    const hasCaptchaEl = Boolean(doc.querySelector && doc.querySelector('#nc_1_n1z, .nc-container, #captcha-form, .g-recaptcha, #cf-challenge-running, #challenge-form, .cf-turnstile, iframe[src*="captcha"]'));
    if (hasCaptchaEl || /安全验证|人机验证|滑动验证|访问过于频繁|verify you are human|just a moment\.\.\.|attention required! \| cloudflare/i.test(combined)) {
      return {
        error: 'Hupu anti-bot / CAPTCHA verification page detected',
        hint: 'Open Hupu in the browser and complete the verification, then retry: ' + openAction,
        action: openAction
      };
    }
    const hasLoginEl = Boolean(doc.querySelector && doc.querySelector('form[action*="passport.hupu.com"]'));
    if (hasLoginEl || /请先登录|登录虎扑|passport\.hupu\.com/i.test(combined)) {
      return {
        error: 'Hupu login wall detected',
        hint: 'Open Hupu in the browser and sign in, then retry: ' + openAction,
        action: openAction
      };
    }
  }

  return {count: items.length, items};
}
