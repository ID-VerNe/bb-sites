/* @meta
{
  "name": "weibo/comments",
  "description": "获取微博帖子评论列表 (Get Weibo post comments: author, text, likes, time)",
  "domain": "weibo.com",
  "args": {
    "id": {"required": true, "description": "Post ID (numeric idstr)", "pattern": "^\\d+$"},
    "count": {"required": false, "description": "Number of comments (default: 20, max: 50)", "pattern": "^\\d+$"},
    "max_id": {"required": false, "description": "Pagination cursor (from previous response)", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/comments 5274888946583083"
}
*/

async function(args) {
  if (!args.id) return {error: 'Missing argument: id'};
  if (!/^\d+$/.test(String(args.id))) return {error: 'Invalid argument: id', hint: 'id must be numeric'};
  if (args.max_id && !/^\d+$/.test(String(args.max_id))) return {error: 'Invalid argument: max_id', hint: 'max_id must be numeric'};
  const count = Math.min(parseInt(args.count, 10) || 20, 50);

  const params = new URLSearchParams({
    flow: '0',
    is_reload: '1',
    id: String(args.id),
    is_show_bulletin: '2',
    is_mix: '0',
    count: String(count)
  });
  if (args.max_id) params.set('max_id', String(args.max_id));
  const url = '/ajax/statuses/buildComments?' + params.toString();

  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: resp.status === 404 ? 'Post not found' : 'Not logged in?'};
  const data = await resp.json();
  if (!data.ok) return {error: 'API error: ' + (data.msg || 'unknown'), hint: 'Not logged in?'};

  const strip = (html) => (html || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

  const comments = (data.data || []).map(c => ({
    id: c.idstr || String(c.id),
    text: strip(c.text || ''),
    created_at: c.created_at,
    likes_count: c.like_count || 0,
    reply_count: c.total_number || 0,
    user: {
      id: c.user?.id,
      screen_name: c.user?.screen_name,
      verified: c.user?.verified || false
    },
    reply_to: c.reply_comment ? {
      id: c.reply_comment.idstr || String(c.reply_comment.id),
      user: c.reply_comment.user?.screen_name || '',
      text: strip(c.reply_comment.text || '')
    } : null
  }));

  return {
    post_id: args.id,
    count: comments.length,
    max_id: data.max_id || null,
    has_more: !!data.max_id,
    comments
  };
}
