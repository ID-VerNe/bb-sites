/* @meta
{
  "name": "instagram/like",
  "description": "点赞帖子 (like post)",
  "domain": "www.instagram.com",
  "strictDomain": true,
  "args": {
    "pk": {"required": true, "description": "帖子 pk ID", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site instagram/like 3891044838099909701"
}
*/

async function(args) {
  if (!args.pk) return {error: 'Missing argument: pk', hint: '请提供帖子 pk ID'};
  if (!/^\d+$/.test(String(args.pk))) return {error: 'Invalid argument: pk', hint: '帖子 pk ID 必须为纯数字'};

  var auth = getInstagramAuth({
    missingCookieHint: '请先登录 Instagram',
    contentType: 'application/x-www-form-urlencoded'
  });
  if (auth.error) return auth.error;

  var resp = await fetch('/api/v1/web/likes/' + encodeURIComponent(args.pk) + '/like/', {
    method: 'POST',
    credentials: 'include',
    headers: auth.headers,
    body: ''
  });

  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: '点赞失败'};
  var d = await resp.json();
  return {pk: args.pk, status: d.status};
}
