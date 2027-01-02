/* @meta
{
  "name": "m_weibo/feed",
  "description": "获取微博关注好友时间线（手机版） (Get Weibo mobile friends timeline feed: author, text, reposts, comments, likes)",
  "domain": "m.weibo.cn",
  "args": {
    "page": {"required": false, "description": "Page number (default: 1)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site m_weibo/feed"
}
*/

async function(args) {
  const page = parseInt(args.page) || 1;

  // Use the mobile API for friends feed
  const res = await mweiboFetchJson('/feed/friends?page=' + page, {
    httpHint: 'Not logged in?',
    apiHint: 'Not logged in?'
  });
  if (!res.ok) return res.error;
  const data = res.data;

  const list = (data.data?.statuses || []).map(s => mweiboMapPost(s, { includeRetweet: true }));

  return {
    page,
    count: list.length,
    posts: list
  };
}
