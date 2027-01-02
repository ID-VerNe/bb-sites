/* @meta
{
  "name": "m_weibo/user",
  "description": "获取微博用户资料（手机版） (Get Weibo mobile user profile: id, screen_name, description, followers)",
  "domain": "m.weibo.cn",
  "args": {
    "uid": {"required": true, "description": "User ID (numeric)", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site m_weibo/user 1654184992"
}
*/

async function(args) {
  if (!args.uid) return {error: 'Missing argument: uid'};
  if (!/^\d+$/.test(String(args.uid))) return {error: 'Invalid argument: uid', hint: 'uid must be numeric'};

  // Use the mobile API for user profile
  const params = new URLSearchParams({containerid: '100505' + String(args.uid)});
  const res = await mweiboFetchJson('/api/container/getIndex?' + params.toString());
  if (!res.ok) return res.error;
  const data = res.data;

  const u = data.data?.userInfo;
  if (!u) return {error: 'User not found'};

  return mweiboMapUserProfile(u, {
    tabs: data.data?.tabsInfo?.tabs?.map(t => ({
      title: t.title,
      containerid: t.containerid
    }))
  });
}
