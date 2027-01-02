/* @meta
{
  "name": "weibo/user_posts",
  "description": "获取微博用户发帖时间线 (Get Weibo user posts timeline: id, text, reposts, comments, likes, time)",
  "domain": "weibo.com",
  "args": {
    "uid": {"required": true, "description": "User ID (numeric)", "pattern": "^\\d+$"},
    "page": {"required": false, "description": "Page number (default: 1)", "pattern": "^\\d+$"},
    "feature": {"required": false, "description": "Filter: 0=all, 1=original, 2=picture, 3=video, 4=music (default: 0)", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/user_posts 1654184992"
}
*/

async function(args) {
  if (!args.uid) return {error: 'Missing argument: uid'};
  if (!/^\d+$/.test(String(args.uid))) return {error: 'Invalid argument: uid', hint: 'uid must be numeric'};
  const page = parseInt(args.page, 10) || 1;
  const feature = parseInt(args.feature, 10) || 0;

  const params = new URLSearchParams({uid: String(args.uid), page: String(page), feature: String(feature)});
  const res = await weiboFetchAjax('/ajax/statuses/mymblog?' + params.toString(), {
    apiHint: 'Not logged in? Or user does not exist.'
  });
  if (!res.ok) return res.error;
  const data = res.data;

  const list = (data.data?.list || []).map(s => weiboMapStatus(s, {
    includeUser: false,
    urlUid: args.uid,
    retweetVariant: 'basic'
  }));

  return {
    uid: args.uid,
    page,
    total: data.data?.total || 0,
    count: list.length,
    posts: list
  };
}
