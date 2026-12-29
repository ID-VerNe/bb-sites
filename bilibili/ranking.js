/* @meta
{
  "name": "bilibili/ranking",
  "description": "获取 B站分区排行榜视频 (Get Bilibili top ranking videos by category: rank, title, bvid, author, views)",
  "domain": "www.bilibili.com",
  "args": {
    "count": {"required": false, "description": "Number of videos to return (default: 20, max: 100)"},
    "category": {"required": false, "description": "Category ID (rid): 0=all, 1=anime, 3=music, 4=game, 5=dance, 36=knowledge, 188=tech, 160=life, 211=food, 217=animal, 119=kichiku, 155=fashion, 202=info, 165=ad, 234=sports, 223=car, 177=documentary, 181=movie, 11=tv (default: 0)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/ranking --category 36"
}
*/

async function(args) {
  const count = Math.min(parseInt(args.count) || 20, 100);
  const rid = parseInt(args.category) || 0;
  const res = await biliFetchJson('https://api.bilibili.com/x/web-interface/ranking/v2?rid=' + rid + '&type=all');
  if (res.error) return res;
  const d = res.raw;
  const categoryNames = {0:'all',1:'anime',3:'music',4:'game',5:'dance',36:'knowledge',188:'tech',160:'life',211:'food',217:'animal',119:'kichiku',155:'fashion',202:'info',165:'ad',234:'sports',223:'car',177:'documentary',181:'movie',11:'tv'};
  const videos = (d.data?.list || []).slice(0, count).map((v, i) => biliMapVideoCard(v, i + 1));
  return {category: categoryNames[rid] || String(rid), count: videos.length, videos};
}
