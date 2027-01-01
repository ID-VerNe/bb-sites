/* @meta
{
  "name": "weibo/likes",
  "description": "获取微博用户点赞列表 (Get posts liked by a Weibo user: author, text, stats, time)",
  "domain": "weibo.com",
  "args": {
    "uid": {"required": false, "description": "User ID (default: current logged-in user)", "pattern": "^\\d+$"},
    "page": {"required": false, "description": "Page number (default: 1)", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/likes"
}
*/

async function(args) {
  let uid = args.uid !== undefined && args.uid !== null && args.uid !== ''
    ? String(args.uid).trim()
    : '';
  if (uid) {
    if (!/^\d+$/.test(uid)) return {error: 'Invalid argument: uid must be numeric'};
  } else {
    const cfg = weiboGetVuexConfig();
    uid = cfg?.uid !== undefined && cfg?.uid !== null ? String(cfg.uid).trim() : '';
    if (!uid) return {error: 'Not logged in', hint: 'Please log in to weibo.com first'};
    if (!/^\d+$/.test(uid)) return {error: 'Invalid uid'};
  }

  const rawPage = args.page !== undefined && args.page !== null && args.page !== ''
    ? String(args.page).trim()
    : '';
  if (rawPage && !/^\d+$/.test(rawPage)) return {error: 'Invalid argument: page must be numeric'};
  const parsedPage = parseInt(rawPage, 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const params = new URLSearchParams({uid, page: String(page)});
  const res = await weiboFetchAjax('/ajax/statuses/likelist?' + params.toString());
  if (!res.ok) return res.error;
  const data = res.data;

  const list = (data.data?.list || []).map(s => weiboMapStatus(s, {retweetVariant: 'likes'}));

  return {
    uid,
    page,
    count: list.length,
    posts: list
  };
}
