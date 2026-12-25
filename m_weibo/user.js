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
  const resp = await fetch('/api/container/getIndex?' + params.toString(), {
    credentials: 'include',
    headers: {
      'MWeibo-Pwa': '1',
      'X-Requested-With': 'XMLHttpRequest'
    }
  });

  if (!resp.ok) return {error: 'HTTP ' + resp.status};
  const data = await resp.json();
  if (!data.ok) return {error: 'API error: ' + (data.msg || 'unknown')};

  const u = data.data?.userInfo;
  if (!u) return {error: 'User not found'};

  return {
    id: u.id,
    screen_name: u.screen_name,
    description: u.description || '',
    gender: u.gender === 'm' ? 'male' : u.gender === 'f' ? 'female' : 'unknown',
    followers_count: u.followers_count,
    following_count: u.follow_count,
    statuses_count: u.statuses_count,
    verified: u.verified || false,
    verified_reason: u.verified_reason || '',
    avatar: u.avatar_hd || u.profile_image_url || '',
    profile_url: 'https://m.weibo.cn/u/' + u.id,
    tabs: data.data?.tabsInfo?.tabs?.map(t => ({
      title: t.title,
      containerid: t.containerid
    }))
  };
}
