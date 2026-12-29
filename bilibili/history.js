/* @meta
{
  "name": "bilibili/history",
  "description": "获取 B站观看历史记录 (Get Bilibili watch history: title, bvid, author, progress, view_at)",
  "domain": "www.bilibili.com",
  "args": {
    "count": {"required": false, "description": "Number of items (default: 20, max: 50)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/history 10"
}
*/

async function(args) {
  const ps = Math.min(parseInt(args.count) || 20, 50);
  const res = await biliFetchJson('https://api.bilibili.com/x/web-interface/history/cursor?ps=' + ps + '&type=archive');
  if (res.error) return res;
  const d = res.raw;
  if (!d.data?.list) return {error: 'No history data', hint: 'Not logged in?'};

  const items = (d.data.list || []).map(h => {
    const progress = h.progress === -1 ? 'completed' : h.progress > 0 ? biliFormatDuration(h.progress) : 'not_started';
    const duration_text = h.duration > 0 ? biliFormatDuration(h.duration) : null;
    return {
      bvid: h.history?.bvid,
      title: h.title,
      author: h.author_name,
      author_mid: h.author_mid,
      cover: h.cover,
      duration: h.duration,
      duration_text,
      progress,
      progress_seconds: h.progress,
      view_at: biliUnixToIso(h.view_at),
      tag_name: h.tag_name,
      url: h.history?.bvid ? 'https://www.bilibili.com/video/' + h.history.bvid : null
    };
  });

  return {count: items.length, items};
}
