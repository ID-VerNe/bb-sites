/* @meta
{
  "name": "m_weibo/search",
  "description": "搜索微博帖子（手机版） (Search Weibo mobile posts: author, text, likes, comments, url)",
  "domain": "m.weibo.cn",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "page": {"required": false, "description": "Page number (default: 1)"},
    "count": {"required": false, "description": "Max results to return"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site m_weibo/search apple"
}
*/

async function(args) {
  const query = args.query || args.q;
  if (!query) return {error: 'Missing argument: query'};
  const page = parseInt(args.page) || 1;
  const rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;

  // Search API for mobile Weibo
  const res = await mweiboFetchJson('/api/container/getIndex?containerid=' + encodeURIComponent('100103type=1&q=' + query) + '&page=' + page);
  if (!res.ok) return res.error;
  const data = res.data;

  // Find the card group containing the mblog (Weibo) list
  const cards = data.data?.cards || [];
  const list = [];

  for (const group of cards) {
    if (group.card_group) {
      for (const item of group.card_group) {
        if (item.mblog) {
          list.push(mweiboMapPost(item.mblog));
        }
      }
    } else if (group.mblog) {
      list.push(mweiboMapPost(group.mblog));
    }
  }

  const posts = limit !== null ? list.slice(0, limit) : list;

  return {
    query,
    q: query,
    page,
    count: posts.length,
    posts
  };
}
