/* @meta
{
  "name": "instagram/search",
  "description": "搜索用户/标签 (user search: username, full_name, pk, is_verified, profile_pic_url)",
  "domain": "www.instagram.com",
  "args": {
    "query": {"required": true, "description": "搜索关键词"},
    "count": {"required": false, "description": "Max results per category to return"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site instagram/search \"UI design\""
}
*/

async function(args) {
  if (!args.query) return {error: 'Missing argument: query', hint: '请提供搜索关键词'};
  var rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  var limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;

  var auth = getInstagramAuth();
  if (auth.error) return auth.error;

  var variables = {
    data: {
      context: 'blended',
      include_reel: 'true',
      query: args.query,
      rank_token: '',
      search_session_id: crypto.randomUUID(),
      search_surface: 'web_top_search'
    },
    hasQuery: true
  };

  var res = await fetchInstagramPolarisGraphQL(auth.csrftoken, 'PolarisSearchBoxRefetchableQuery', variables);
  if (!res.ok) return res.error;
  var d = res.data;
  var conn = d.data && d.data.xdt_api__v1__fbsearch__topsearch_connection;
  if (!conn) return {error: 'Unexpected response', hint: '响应格式异常，刷新页面后重试'};

  var users = (conn.users || []).map(function(u) {
    var user = u.user || u;
    return {
      pk: user.pk || user.pk_id,
      username: user.username,
      full_name: user.full_name,
      is_verified: user.is_verified || false,
      is_private: user.is_private || false,
      profile_pic_url: user.profile_pic_url || null
    };
  });

  var hashtags = (conn.hashtags || []).map(function(h) {
    var tag = h.hashtag || h;
    return {
      name: tag.name,
      media_count: tag.media_count || null
    };
  });

  if (limit !== null) {
    users = users.slice(0, limit);
    hashtags = hashtags.slice(0, limit);
  }

  return {
    query: args.query,
    count: users.length + hashtags.length,
    user_count: users.length,
    users: users,
    hashtag_count: hashtags.length,
    hashtags: hashtags
  };
}
