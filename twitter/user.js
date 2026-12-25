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
  const _h = auth.headers;

  const variables = JSON.stringify({screen_name: args.screen_name, withSafetyModeUserFields: true});
  const features = JSON.stringify({
    hidden_profile_subscriptions_enabled: true, responsive_web_graphql_exclude_directive_enabled: true,
    verified_phone_label_enabled: false, responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    responsive_web_graphql_timeline_navigation_enabled: true
  });
  const queryId = findGraphQLQueryId('UserByScreenName', 'pLsOiyHJ1eFwPJlNmLp4Bg');
  const url = '/i/api/graphql/' + queryId + '/UserByScreenName?variables=' + encodeURIComponent(variables) + '&features=' + encodeURIComponent(features);
  const resp = await fetch(url, {headers: _h, credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'queryId may have changed. Check network tab.'};
  const d = await resp.json();
  const u = d.data?.user?.result;
  if (!u) return {error: 'User not found', hint: 'Check spelling: @' + args.screen_name};
  const l = u.legacy || {};
  return {id: u.rest_id, name: l.name, screen_name: l.screen_name, bio: l.description,
    url: 'https://x.com/' + l.screen_name,
    followers: l.followers_count, following: l.friends_count, tweets: l.statuses_count, verified: u.is_blue_verified};
}
