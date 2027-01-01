/* @meta
{
  "name": "twitter/reply",
  "description": "回复推文 (Reply to a tweet: id, text, url, in_reply_to)",
  "domain": "x.com",
  "args": {
    "tweet_id": {"required": true, "description": "Tweet ID to reply to (numeric ID or x.com/twitter.com status URL)", "pattern": "^(?:\\d+|https?://(?:www\\.|mobile\\.)?(?:x|twitter)\\.com/(?:[A-Za-z0-9_]{1,15}|i/web)/status/\\d+(?:[/?#][^\\s]*)?)$"},
    "text": {"required": true, "description": "Reply text"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site twitter/reply 2032858943874281782 \"Thanks!\""
}
*/

async function(args) {
  const rawTweetId = args.tweet_id !== undefined && args.tweet_id !== null ? String(args.tweet_id).trim() : '';
  if (!rawTweetId) return {error: 'Missing argument: tweet_id', hint: 'Provide a numeric tweet ID or an x.com status URL'};
  const replyText = args.text !== undefined && args.text !== null ? String(args.text).trim() : '';
  if (!replyText) return {error: 'Missing argument: text', hint: 'Provide the reply text'};

  let tweetId = null;
  if (/^\d+$/.test(rawTweetId)) {
    tweetId = rawTweetId;
  } else {
    const urlMatch = rawTweetId.match(
      /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}|i\/web)\/status\/(\d+)(?:[/?#][^\s]*)?$/
    );
    if (urlMatch) tweetId = urlMatch[1];
  }
  if (!tweetId) {
    return {
      error: 'Invalid argument: tweet_id must be a numeric tweet ID or an x.com/twitter.com status URL',
      hint: 'Example: 2032858943874281782 or https://x.com/user/status/2032858943874281782'
    };
  }

  const auth = getTwitterAuth({
    extraHeaders: {'Content-Type': 'application/json'},
    missingCookieHint: 'Open https://x.com and log in first.'
  });
  if (auth.error) return auth.error;

  const body = {
    variables: {
      tweet_text: replyText,
      reply: {in_reply_to_tweet_id: tweetId, exclude_reply_user_ids: []},
      dark_request: false,
      media: {media_entities: [], possibly_sensitive: false},
      semantic_annotation_ids: []
    },
    features: {
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      tweet_awards_web_tipping_enabled: false,
      creator_subscriptions_quote_tweet_preview_enabled: false,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: true,
      articles_preview_enabled: true,
      rweb_video_timestamps_enabled: true,
      rweb_tipjar_consumption_enabled: true,
      responsive_web_graphql_exclude_directive_enabled: true,
      verified_phone_label_enabled: false,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      responsive_web_graphql_timeline_navigation_enabled: true,
      responsive_web_enhance_cards_enabled: false
    }
  };

  const res = await postTwitterGraphQLMutation({
    operationName: 'CreateTweet',
    fallbackQueryId: 'oB-5XsHNAbjvARJEc8CZFw',
    headers: auth.headers,
    body: body,
    networkErrorHint: 'Reply may not have been sent; check the x.com timeline before retrying',
    errorHint: 'Reply request failed; make sure the x.com tab is open and you are signed in, then retry',
    readErrorHint: 'Check the x.com timeline to confirm whether the reply was posted',
    invalidJsonHint: 'Check the x.com timeline to confirm whether the reply was posted before retrying'
  });
  if (!res.ok) return res.error;

  const d = res.data || {};
  if (Array.isArray(d.errors) && d.errors.length > 0) {
    const msg = d.errors
      .map(e => (e && (e.message || e.code || e.detail)) || '')
      .filter(Boolean)
      .join('; ') || 'unknown error';
    return {
      error: 'CreateTweet failed: ' + msg,
      hint: 'Check that the tweet still exists and that replies are allowed for it'
    };
  }

  const result = d.data?.create_tweet?.tweet_results?.result;
  if (!result) {
    return {
      error: 'Unexpected response: missing created tweet',
      hint: 'Check the x.com timeline to confirm whether the reply was posted'
    };
  }
  const tw = result.tweet || result;
  const createdId = tw?.rest_id;
  if (!createdId) {
    return {
      error: 'Unexpected response: missing created tweet id',
      hint: 'Check the x.com timeline to confirm whether the reply was posted'
    };
  }

  const l = tw.legacy || {};
  const u = tw.core?.user_results?.result;
  const screenName = u?.legacy?.screen_name || u?.core?.screen_name;

  return {
    success: true,
    id: createdId,
    text: l.full_text || replyText,
    url: 'https://x.com/' + (screenName || '_') + '/status/' + createdId,
    in_reply_to: tweetId
  };
}
