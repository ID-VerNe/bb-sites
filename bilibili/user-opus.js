/* @meta
{
  "name": "bilibili/user-opus",
  "description": "获取 B站指定用户的图文动态列表 (Get Bilibili user opus posts list: id, text, images, stats, time)",
  "domain": "www.bilibili.com",
  "args": {
    "mid": {"required": true, "description": "用户 mid (从 space.bilibili.com/<mid> 获取)"},
    "count": {"required": false, "description": "返回数量 (default: 20, max: 50)"},
    "offset": {"required": false, "description": "分页偏移 (上一页返回的 offset)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/user-opus 180229733"
}
*/

async function(args) {
  const mid = args.mid || args._positional?.[0];
  if (!mid) return {error: 'Missing argument: mid', hint: 'Usage: bilibili/user-opus <mid>'};
  const maxCount = Math.min(parseInt(args.count) || 20, 50);

  let url = 'https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid=' + encodeURIComponent(mid) + '&timezone_offset=-480';
  if (args.offset) url += '&offset=' + encodeURIComponent(args.offset);

  const res = await biliFetchJson(url, { httpHint: null, apiHint: 'Not logged in or user not found?' });
  if (res.error) return res;
  const d = res.raw;
  if (!d.data?.items?.length) return {error: 'No items found', hint: 'User has no dynamics or not logged in'};

  // Filter for opus/draw/article types (图文)
  const opusTypes = ['DYNAMIC_TYPE_DRAW', 'DYNAMIC_TYPE_ARTICLE', 'DYNAMIC_TYPE_WORD'];
  const allItems = d.data.items || [];
  const filtered = allItems.filter(item => opusTypes.includes(item.type));

  const items = filtered.slice(0, maxCount).map(item => {
    const { dynamic } = biliExtractDynamicModules(item);
    const result = biliMapDynamicBase(item, { includeAuthor: false, nestedStat: false });
    return biliMapDynamicMedia(result, item, dynamic, {
      imageMode: 'urls',
      includeImageCount: true,
      includeArticleCovers: false,
      includeOpus: true
    });
  });

  return {
    mid,
    count: items.length,
    total_in_page: allItems.length,
    has_more: !!d.data.has_more,
    offset: d.data.offset || null,
    items
  };
}
