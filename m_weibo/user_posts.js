/* @meta
{
  "name": "m_weibo/user_posts",
  "description": "获取微博用户发帖列表（手机版） (Get Weibo mobile user posts timeline: id, text, likes, comments, time)",
  "domain": "m.weibo.cn",
  "args": {
    "uid": {"required": true, "description": "User ID (numeric)", "pattern": "^\\d+$"},
    "page": {"required": false, "description": "Page number (default: 1)", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site m_weibo/user_posts 1654184992"
}
*/

async function(args) {
  if (!args.uid) return {error: 'Missing argument: uid'};
  if (!/^\d+$/.test(String(args.uid))) return {error: 'Invalid argument: uid', hint: 'uid must be numeric'};
  const page = parseInt(args.page, 10) || 1;

  // Use the mobile API for user posts (timeline)
  const params = new URLSearchParams({containerid: '107603' + String(args.uid), page: String(page)});
  const res = await mweiboFetchJson('/api/container/getIndex?' + params.toString());
  if (!res.ok) return res.error;
  const data = res.data;

  const cards = data.data?.cards || [];
  const list = cards
    .filter(c => c.card_type === 9 && c.mblog)
    .map(c => mweiboMapPost(c.mblog, { includeUser: false, includeRetweet: true }));

  return {
    uid: args.uid,
    page,
    count: list.length,
    posts: list
  };
}
