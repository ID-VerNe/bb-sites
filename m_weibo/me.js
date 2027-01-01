/* @meta
{
  "name": "m_weibo/me",
  "description": "获取当前登录微博用户信息（手机版） (Get current Weibo mobile logged-in user info: id, screen_name, followers)",
  "domain": "m.weibo.cn",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site m_weibo/me"
}
*/

async function(args) {
  // Try config API first to get UID
  const configRes = await mweiboFetchJson('/api/config', {
    isOk: d => !!d.ok && !!d.data?.login,
    apiError: 'Not logged in',
    apiHint: 'Please log in to m.weibo.cn first'
  });
  if (!configRes.ok) return configRes.error;
  const data = configRes.data;

  const uid = data.data.uid;
  if (!uid) return {error: 'UID not found in config', hint: 'Please log in to m.weibo.cn first'};

  // Now fetch the user profile using the UID
  const userRes = await mweiboFetchJson('/api/container/getIndex?containerid=100505' + uid, {
    httpError: status => 'HTTP ' + status + ' when fetching user info'
  });
  if (!userRes.ok) return userRes.error;
  const userData = userRes.data;

  const u = userData.data?.userInfo;
  if (!u) return {error: 'User data not found for UID ' + uid};

  return mweiboMapUserProfile(u);
}
