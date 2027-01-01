/* @meta
{
  "name": "instagram/comment",
  "description": "评论帖子 (add comment to post)",
  "domain": "www.instagram.com",
  "strictDomain": true,
  "args": {
    "pk": {"required": true, "description": "帖子 pk ID", "pattern": "^\\d+$"},
    "text": {"required": true, "description": "评论内容"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site instagram/comment --pk 3891044838099909701 --text \"Great post!\""
}
*/

async function(args) {
  if (!args.pk) return {error: 'Missing argument: pk', hint: '请提供帖子 pk ID'};
  if (!/^\d+$/.test(String(args.pk))) return {error: 'Invalid argument: pk', hint: '帖子 pk ID 必须为纯数字'};
  var text = args.text !== undefined && args.text !== null ? String(args.text).trim() : '';
  if (!text) return {error: 'Missing argument: text', hint: '请提供评论内容'};

  var auth = getInstagramAuth({
    missingCookieHint: '请先登录 Instagram',
    contentType: 'application/x-www-form-urlencoded'
  });
  if (auth.error) return auth.error;

  var body = new URLSearchParams();
  body.append('comment_text', text);

  var resp = await fetch('/api/v1/web/comments/' + encodeURIComponent(args.pk) + '/add/', {
    method: 'POST',
    credentials: 'include',
    headers: auth.headers,
    body: body.toString()
  });

  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: '评论失败，可能帖子已关闭评论'};
  var d = await resp.json();
  return {pk: args.pk, status: d.status, comment_id: d.pk || d.id || null, text: text};
}
