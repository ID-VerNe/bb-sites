/* @meta
{
  "name": "bilibili/comments",
  "description": "获取 B站视频评论列表 (Get Bilibili video comments: author, content, likes, replies, time)",
  "domain": "www.bilibili.com",
  "args": {
    "bvid": {"required": true, "description": "Video BV ID"},
    "page": {"required": false, "description": "Page number (default: 1)"},
    "count": {"required": false, "description": "Comments per page (default: 20, max: 30)"},
    "sort": {"required": false, "description": "Sort: 0=by_time, 2=by_likes (default: 2)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/comments BV1LGwHzrE4A"
}
*/

async function(args) {
  const bvid = args.bvid || args._positional?.[0];
  if (!bvid) return {error: 'Missing argument: bvid'};
  const pn = parseInt(args.page) || 1;
  const ps = Math.min(parseInt(args.count) || 20, 30);
  const sort = args.sort !== undefined ? parseInt(args.sort) : 2;

  // First get aid from bvid
  const viewRes = await biliFetchJson(
    'https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(bvid),
    { defaultError: 'Failed to get video info', codeHints: { [-404]: 'Video not found' } }
  );
  if (viewRes.error) return viewRes;
  const aid = viewRes.data?.aid;

  // Fetch comments using aid
  const replyRes = await biliFetchJson(
    'https://api.bilibili.com/x/v2/reply?type=1&oid=' + aid + '&pn=' + pn + '&ps=' + ps + '&sort=' + sort
  );
  if (replyRes.error) return replyRes;
  const d = replyRes.raw;

  const formatReply = r => ({
    rpid: r.rpid_str,
    user: r.member?.uname,
    user_mid: r.mid,
    user_level: r.member?.level_info?.current_level,
    content: r.content?.message,
    like: r.like,
    reply_count: r.rcount,
    time: biliUnixToIso(r.ctime),
    sub_replies: (r.replies || []).slice(0, 3).map(sr => ({
      user: sr.member?.uname,
      content: sr.content?.message,
      like: sr.like,
      time: biliUnixToIso(sr.ctime)
    }))
  });

  const comments = (d.data?.replies || []).map(formatReply);

  // Include top/pinned comments on first page
  let top = null;
  if (pn === 1 && d.data?.top_replies?.length) {
    top = d.data.top_replies.map(formatReply);
  }

  return {
    bvid,
    aid,
    title: viewRes.data?.title,
    page: pn,
    total: d.data?.page?.count || 0,
    count: comments.length,
    sort: sort === 0 ? 'by_time' : 'by_likes',
    top_comments: top,
    comments
  };
}
