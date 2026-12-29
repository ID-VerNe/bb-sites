/* @meta
{
  "name": "bilibili/feed",
  "description": "获取 B站关注动态时间线 (Get Bilibili following dynamic feed: author, content, video, stats)",
  "domain": "www.bilibili.com",
  "args": {
    "type": {"required": false, "description": "Filter type: all (default), video, article, draw"},
    "count": {"required": false, "description": "Max items to return (default: 20)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/feed"
}
*/

async function(args) {
  const typeMap = {all: 'all', video: 'video', article: 'article', draw: 'draw'};
  const type = typeMap[args.type] || 'all';
  const maxCount = parseInt(args.count) || 20;
  const res = await biliFetchJson('https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/all?type=' + type + '&page=1');
  if (res.error) return res;
  const d = res.raw;
  if (!d.data?.items?.length) return {error: 'No feed items', hint: 'Not logged in or not following anyone?'};

  const items = (d.data.items || []).slice(0, maxCount).map(item => {
    const { dynamic } = biliExtractDynamicModules(item);
    const base = biliMapDynamicBase(item, { includeAuthor: true, includePubAction: true, nestedStat: false });
    return biliMapDynamicMedia(base, item, dynamic, {
      includeVideo: true,
      imageMode: 'urls',
      includeArticleCovers: true
    });
  });

  return {type, count: items.length, has_more: !!d.data.has_more, items};
}
