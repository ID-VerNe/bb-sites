/* @meta
{
  "name": "twitter/user",
  "description": "获取 Twitter 用户资料 (Get Twitter user profile: name, screen_name, bio, followers, following)",
  "domain": "x.com",
  "args": {
    "screen_name": {"required": true, "description": "Twitter handle (without @)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/user yan5xu"
}
*/

async function(args) {
  if (!args.screen_name) return {error: 'Missing argument: screen_name', hint: 'Provide a Twitter handle'};
  const auth = getTwitterAuth({missingCookieHint: 'Not logged into x.com. Open x.com and log in first.'});
  if (auth.error) return auth.error;

  const userRes = await fetchTwitterUserByScreenName(args.screen_name, auth.headers, {
    errorHint: 'queryId may have changed. Check network tab.'
  });
  if (!userRes.ok) return userRes.error;
  const u = userRes.user;
  const l = u.legacy || {};
  return {id: u.rest_id, name: l.name, screen_name: l.screen_name, bio: l.description,
    url: 'https://x.com/' + l.screen_name,
    followers: l.followers_count, following: l.friends_count, tweets: l.statuses_count, verified: u.is_blue_verified};
}
