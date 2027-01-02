/* @meta
{
  "name": "weibo/feed",
  "description": "获取微博首页关注时间线 (Get Weibo home timeline feed from followed users: author, text, stats, time)",
  "domain": "weibo.com",
  "args": {
    "count": {"required": false, "description": "Number of posts (default: 15, max: 50)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/feed 10"
}
*/

async function(args) {
  const count = Math.min(parseInt(args.count) || 15, 50);

  // Get user uid and list_id from Vuex store
  const cfg = weiboGetVuexConfig();
  const uid = cfg?.uid;
  if (!uid) return {error: 'Not logged in', hint: 'Please log in to weibo.com first'};

  const listId = '10001' + uid;
  const res = await weiboFetchAjax('/ajax/feed/unreadfriendstimeline?list_id=' + listId + '&refresh=4&since_id=0&count=' + count);
  if (!res.ok) return res.error;
  const data = res.data;

  const statuses = (data.statuses || []).slice(0, count).map(s => weiboMapStatus(s, {retweetVariant: 'counts'}));

  return {count: statuses.length, statuses};
}
