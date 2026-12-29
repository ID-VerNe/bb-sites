/* @meta
{
  "name": "bilibili/trending",
  "description": "获取 B站热搜关键词榜单 (Get Bilibili trending hot search keywords: keyword, show_name, icon)",
  "domain": "www.bilibili.com",
  "args": {
    "count": {"required": false, "description": "Number of trending items (default: 20, max: 50)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/trending"
}
*/

async function(args) {
  const count = Math.min(parseInt(args.count) || 20, 50);
  const res = await biliFetchJson('https://api.bilibili.com/x/web-interface/wbi/search/square?limit=' + count);
  if (res.error) return res;
  const d = res.raw;

  const items = (d.data?.trending?.list || []).slice(0, count).map((item, i) => ({
    rank: i + 1,
    keyword: item.keyword,
    show_name: item.show_name,
    is_hot: !!item.icon,
    icon: item.icon || null,
    search_url: 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(item.keyword)
  }));

  return {count: items.length, items};
}
