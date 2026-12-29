/* @meta
{
  "name": "bilibili/search",
  "description": "搜索 B站视频 (Search Bilibili videos by keyword: title, bvid, author, views, duration)",
  "domain": "www.bilibili.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "page": {"required": false, "description": "Page number (default: 1)"},
    "count": {"required": false, "description": "Results per page (default: 20, max: 50)"},
    "order": {"required": false, "description": "Sort order: totalrank (default), click (views), pubdate (newest), dm (danmaku), stow (favorites)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/search 编程"
}
*/

async function(args) {
  const query = args.query || args.keyword;
  if (!query) return {error: 'Missing argument: query'};
  const page = parseInt(args.page) || 1;
  const ps = Math.min(parseInt(args.count ?? args.max ?? args.limit) || 20, 50);
  const order = args.order || 'totalrank';
  const params = new URLSearchParams({search_type: 'video', keyword: query, page: String(page), page_size: String(ps), order});
  const res = await biliFetchJson('https://api.bilibili.com/x/web-interface/wbi/search/type?' + params);
  if (res.error) return res;
  const d = res.raw;
  const stripHtml = s => (s || '').replace(/<[^>]*>/g, '');
  const videos = (d.data?.result || []).map(r => ({
    bvid: r.bvid,
    title: stripHtml(r.title),
    author: r.author,
    duration: r.duration,
    play: r.play,
    danmaku: r.danmaku,
    like: r.like,
    favorites: r.favorites,
    pub_date: biliUnixToIso(r.pubdate),
    url: 'https://www.bilibili.com/video/' + r.bvid
  }));
  return {query, keyword: query, page, total: d.data?.numResults || 0, count: videos.length, videos};
}
