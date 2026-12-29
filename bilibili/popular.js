/* @meta
{
  "name": "bilibili/popular",
  "description": "获取 B站热门视频列表 (Get Bilibili popular trending videos: title, bvid, author, views, likes)",
  "domain": "www.bilibili.com",
  "args": {
    "count": {"required": false, "description": "Number of videos (default: 20, max: 50)"},
    "page": {"required": false, "description": "Page number (default: 1)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/popular 10"
}
*/

async function(args) {
  const ps = Math.min(parseInt(args.count) || 20, 50);
  const pn = parseInt(args.page) || 1;
  const res = await biliFetchJson('https://api.bilibili.com/x/web-interface/popular?ps=' + ps + '&pn=' + pn);
  if (res.error) return res;
  const d = res.raw;
  const videos = (d.data?.list || []).map((v, i) => ({
    ...biliMapVideoCard(v, (pn - 1) * ps + i + 1),
    reply: v.stat?.reply,
    share: v.stat?.share,
    reason: v.rcmd_reason?.content || null
  }));
  return {page: pn, count: videos.length, no_more: !!d.data?.no_more, videos};
}
