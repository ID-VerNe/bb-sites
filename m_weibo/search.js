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
  const resp = await fetch('/api/container/getIndex?containerid=' + encodeURIComponent('100103type=1&q=' + query) + '&page=' + page, {
    credentials: 'include',
    headers: {
      'MWeibo-Pwa': '1',
      'X-Requested-With': 'XMLHttpRequest'
    }
  });

  if (!resp.ok) return {error: 'HTTP ' + resp.status};
  const data = await resp.json();
  if (!data.ok) return {error: 'API error: ' + (data.msg || 'unknown')};

  // Find the card group containing the mblog (Weibo) list
  const cards = data.data?.cards || [];
  const list = [];
  
  const strip = (html) => (html || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

  for (const group of cards) {
    if (group.card_group) {
      for (const item of group.card_group) {
        if (item.mblog) {
          const s = item.mblog;
          list.push({
            id: s.id,
            mblogid: s.mblogid,
            text: strip(s.text || ''),
            user: s.user?.screen_name || '[unknown]',
            uid: s.user?.id,
            created_at: s.created_at,
            source: strip(s.source || ''),
            reposts_count: s.reposts_count || 0,
            comments_count: s.comments_count || 0,
            likes_count: s.attitudes_count || 0,
            pic_count: s.pic_num || 0,
            url: 'https://m.weibo.cn/status/' + (s.id || '')
          });
        }
      }
    } else if (group.mblog) {
        const s = group.mblog;
          list.push({
            id: s.id,
            mblogid: s.mblogid,
            text: strip(s.text || ''),
            user: s.user?.screen_name || '[unknown]',
            uid: s.user?.id,
            created_at: s.created_at,
            source: strip(s.source || ''),
            reposts_count: s.reposts_count || 0,
            comments_count: s.comments_count || 0,
            likes_count: s.attitudes_count || 0,
            pic_count: s.pic_num || 0,
            url: 'https://m.weibo.cn/status/' + (s.id || '')
          });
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
