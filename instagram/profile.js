/* @meta
{
  "name": "instagram/profile",
  "description": "获取用户资料 (user profile: biography, follower_count, following_count, media_count, is_verified, category)",
  "domain": "www.instagram.com",
  "args": {
    "user_id": {"required": true, "description": "用户 pk ID（从 search 结果获取）"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site instagram/profile 22326145"
}
*/

async function(args) {
  if (!args.user_id) return {error: 'Missing argument: user_id', hint: '请提供用户 pk ID', action: 'bb-browser site instagram/search "关键词"'};

  var auth = getInstagramAuth();
  if (auth.error) return auth.error;

  var variables = {
    id: String(args.user_id),
    enable_integrity_filters: true,
    __relay_internal__pv__PolarisCannesGuardianExperienceEnabledrelayprovider: true,
    __relay_internal__pv__PolarisCASB976ProfileEnabledrelayprovider: false,
    __relay_internal__pv__PolarisWebSchoolsEnabledrelayprovider: false,
    __relay_internal__pv__PolarisRepostsConsumptionEnabledrelayprovider: true
  };

  var res = await fetchInstagramPolarisGraphQL(auth.csrftoken, 'PolarisProfilePageContentQuery', variables);
  if (!res.ok) return res.error;
  var d = res.data;
  var user = d.data && d.data.user;
  if (!user) return {error: 'User not found', hint: '用户不存在或已被封禁'};

  return {
    pk: user.pk || args.user_id,
    username: user.username,
    full_name: user.full_name,
    biography: user.biography || null,
    follower_count: user.follower_count,
    following_count: user.following_count,
    media_count: user.media_count,
    is_verified: user.is_verified || false,
    is_private: user.is_private || false,
    is_professional_account: user.is_professional_account || false,
    category: user.category || null,
    external_url: user.external_url || null,
    profile_pic_url: user.profile_pic_url || null,
    url: 'https://www.instagram.com/' + user.username + '/'
  };
}
