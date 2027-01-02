/* @meta
{
  "name": "weibo/user",
  "description": "获取微博用户资料 (Get Weibo user profile by uid or screen_name: id, screen_name, bio, followers)",
  "domain": "weibo.com",
  "args": {
    "id": {"required": true, "description": "User ID (numeric uid) or screen name"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/user 1654184992"
}
*/

async function(args) {
  if (!args.id) return {error: 'Missing argument: id', hint: 'Provide a numeric uid or screen_name'};

  // Auto-detect: numeric string = uid, otherwise screen_name
  const isUid = /^\d+$/.test(args.id);
  const query = isUid ? 'uid=' + encodeURIComponent(args.id) : 'screen_name=' + encodeURIComponent(args.id);

  // Fetch basic profile info (and detail concurrently when uid is already known)
  let infoRes, detailResp;
  const infoOpts = {apiError: 'User not found', apiHint: 'Check uid or screen_name'};
  if (isUid) {
    [infoRes, detailResp] = await Promise.all([
      weiboFetchAjax('/ajax/profile/info?' + query, infoOpts),
      fetch('/ajax/profile/detail?uid=' + encodeURIComponent(args.id), {credentials: 'include'}).catch(() => null)
    ]);
  } else {
    infoRes = await weiboFetchAjax('/ajax/profile/info?' + query, infoOpts);
  }
  if (!infoRes.ok) return infoRes.error;
  const data = infoRes.data;

  const u = data.data?.user;
  if (!u) return {error: 'User not found', hint: 'Check uid or screen_name'};

  // Fetch detailed profile info (if not already fetched concurrently)
  if (!isUid) {
    detailResp = await fetch('/ajax/profile/detail?uid=' + encodeURIComponent(u.id), {credentials: 'include'});
  }
  const detail = detailResp && detailResp.ok ? await detailResp.json().catch(() => null) : null;

  return weiboMapUserProfile(u, detail?.data, {
    verified_type: u.verified_type,
    verified_reason: u.verified_reason || '',
    following: u.following || false,
    follow_me: u.follow_me || false,
    mbrank: u.mbrank || 0,
    svip: u.svip || 0
  });
}
