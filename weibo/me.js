/* @meta
{
  "name": "weibo/me",
  "description": "获取当前登录微博用户信息 (Get current Weibo logged-in user info: id, screen_name, followers, following)",
  "domain": "weibo.com",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/me"
}
*/

async function(args) {
  // Try Vuex store first (fastest, no network)
  const cfg = weiboGetVuexConfig();

  if (cfg?.user && cfg.uid) {
    const detail = await fetch('/ajax/profile/detail?uid=' + cfg.uid, {credentials: 'include'})
      .then(r => r.ok ? r.json() : null).catch(() => null);
    return weiboMapUserProfile(cfg.user, detail?.data);
  }

  // Fallback: fetch config API
  const res = await weiboFetchAjax('/ajax/config/get_config', {
    isOk: (d) => !!(d.ok && d.data?.uid),
    apiError: 'Not logged in',
    apiHint: 'Please log in to weibo.com first'
  });
  if (!res.ok) return res.error;
  return {error: 'User data not available from config', hint: 'Navigate to weibo.com and reload'};
}
