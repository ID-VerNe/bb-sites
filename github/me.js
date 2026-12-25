/* @meta
{
  "name": "github/me",
  "description": "获取当前登录 GitHub 用户信息 (Get current GitHub logged-in user info: login, name, repos, followers)",
  "domain": "github.com",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site github/me"
}
*/

async function(args) {
  const attempts = [];

  // 从 HTML 里取 meta user-login。GitHub 的每个已登录页都会注入
  // <meta name="user-login" content="<当前用户>">，未登录时为空串。
  function metaLogin(html) {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const el = doc.querySelector('meta[name="user-login"]');
      const v = el && el.getAttribute('content');
      return v && v.trim() ? v.trim() : null;
    } catch (e) {
      attempts.push('parse HTML -> ' + e.name + ': ' + e.message);
      return null;
    }
  }

  // 1. 当前页面 DOM（无网络请求，最省事）
  let login = null;
  let loginSource = null;
  const pageMeta = document.querySelector('meta[name="user-login"]');
  const pageLogin = pageMeta && pageMeta.getAttribute('content');
  if (pageLogin && pageLogin.trim()) {
    login = pageLogin.trim();
    loginSource = 'page:' + location.href;
  }

  // 2. 同源拉 github 页面，从 HTML 里取同一份 meta。同源请求不受
  //    api.github.com 的 CORS 限制，也不会被页面的 fetch 包装层改写语义。
  if (!login) {
    for (const url of ['https://github.com/dashboard', 'https://github.com/']) {
      try {
        const resp = await fetch(url, { credentials: 'include', headers: { Accept: 'text/html' } });
        attempts.push(url + ' -> HTTP ' + resp.status + (resp.url !== url ? ' (final: ' + resp.url + ')' : ''));
        if (!resp.ok) continue;
        // 未登录时 dashboard 会被重定向到 /login：直接判未登录，省掉后面那次首页请求
        let path = '';
        try { path = new URL(resp.url).pathname; } catch (e) { /* resp.url 异常时按原流程继续 */ }
        if (path.indexOf('/login') === 0 || path.indexOf('/session') === 0) break;
        const found = metaLogin(await resp.text());
        if (found) {
          login = found;
          loginSource = url;
          break;
        }
      } catch (e) {
        attempts.push(url + ' -> ' + e.name + ': ' + e.message);
      }
    }
  }

  if (!login) {
    return {
      error: 'Not logged in to github.com',
      hint: 'Sign in at https://github.com/login in this browser, then retry',
      login_url: 'https://github.com/login',
      attempts
    };
  }

  // 3. 公开资料：api.github.com/users/<login>。这里**不能**带 credentials ——
  //    github.com 的 cookie 本来就不会发给 api.github.com（API 只认 token /
  //    basic auth），带上 credentials 反而因为对方不返回
  //    Access-Control-Allow-Credentials 被浏览器按 CORS 拦成 TypeError。
  const apiUrl = 'https://api.github.com/users/' + encodeURIComponent(login);
  try {
    const resp = await fetch(apiUrl, { headers: { Accept: 'application/vnd.github+json' } });
    attempts.push(apiUrl + ' -> HTTP ' + resp.status);
    if (resp.ok) {
      const d = await resp.json();
      return {
        login: d.login,
        name: d.name,
        bio: d.bio,
        url: d.html_url || ('https://github.com/' + d.login),
        public_repos: d.public_repos,
        followers: d.followers,
        following: d.following,
        created_at: d.created_at
      };
    }
  } catch (e) {
    attempts.push(apiUrl + ' -> ' + e.name + ': ' + e.message);
  }

  // 4. 兜底：公开主页 HTML（API 限流 403 时仍可用）
  const profileUrl = 'https://github.com/' + encodeURIComponent(login);
  try {
    const resp = await fetch(profileUrl, { credentials: 'include', headers: { Accept: 'text/html' } });
    attempts.push(profileUrl + ' -> HTTP ' + resp.status);
    if (!resp.ok) {
      return {
        error: 'HTTP ' + resp.status + ' for ' + profileUrl,
        hint: resp.status === 404 ? 'Profile not found: ' + login : 'GitHub error',
        url: profileUrl,
        status: resp.status,
        attempts
      };
    }
    const doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
    const text = (sel) => {
      const el = doc.querySelector(sel);
      return el ? el.textContent.trim().replace(/\s+/g, ' ') : null;
    };
    const num = (s) => {
      const m = (s || '').match(/[\d,]+/);
      return m ? parseInt(m[0].replace(/,/g, ''), 10) : null;
    };
    const bio = text('.p-note');
    return {
      login,
      name: text('.p-name') || text('[itemprop="name"]') || null,
      bio: bio || null,
      url: profileUrl,
      public_repos: num(text('a[href$="?tab=repositories"] .Counter')),
      followers: num(text('a[href*="tab=followers"]')),
      following: num(text('a[href*="tab=following"]')),
      created_at: null
    };
  } catch (e) {
    attempts.push(profileUrl + ' -> ' + e.name + ': ' + e.message);
    return {
      error: e.name + ': ' + e.message + ' for ' + profileUrl,
      hint: 'Current login: ' + login + ' (from ' + loginSource + ')',
      url: profileUrl,
      attempts
    };
  }
}
