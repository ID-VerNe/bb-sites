/* @meta
{
  "name": "twitter/tweets",
  "description": "获取 Twitter 用户近期推文时间线 (Get Twitter user recent tweets timeline: id, text, likes, retweets, time)",
  "domain": "x.com",
  "args": {
    "screen_name": {"required": true, "description": "Twitter handle (without @)"},
    "count": {"required": false, "description": "Number of tweets (default 20, max 100)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/tweets plantegg"
}
*/

async function(args) {
  if (!args.screen_name) return {error: 'Missing argument: screen_name', hint: 'Provide a Twitter handle'};
  const auth = getTwitterAuth();
  if (auth.error) return auth.error;

  // First resolve screen_name to userId
  const userRes = await fetchTwitterUserByScreenName(args.screen_name, auth.headers, {
    errorPrefix: 'Failed to resolve user: ',
    errorHint: null,
    requireRestId: true
  });
  if (!userRes.ok) return userRes.error;
  const userId = userRes.user.rest_id;

  const count = Math.min(parseInt(args.count) || 20, 100);
  const res = await fetchTwitterGraphQL({
    operationName: 'UserTweets',
    fallbackQueryId: 'Y59DTUMfcKmUAATiT2SlTw',
    variables: {
      userId, count, includePromotedContent: false,
      withQuickPromoteEligibilityTweetFields: true, withVoice: true
    },
    features: TWITTER_TIMELINE_FEATURES,
    fieldToggles: {withArticlePlainText: false},
    headers: auth.headers
  });
  if (!res.ok) return res.error;
  const d = res.data;

  const instructions = d.data?.user?.result?.timeline_v2?.timeline?.instructions || d.data?.user?.result?.timeline?.timeline?.instructions || [];
  let tweets = [];
  for (const inst of instructions) {
    for (const entry of (inst.entries || [])) {
      const parsed = unwrapTwitterTweet(entry.content?.itemContent?.tweet_results?.result, {includeRetweet: true});
      if (!parsed) continue;
      if (parsed.retweet) {
        tweets.push({
          id: parsed.id, type: 'retweet', author: parsed.author,
          url: parsed.url,
          rt_author: parsed.retweet.rt_author, text: parsed.retweet.text,
          likes: parsed.retweet.likes, retweets: parsed.retweet.retweets,
          created_at: parsed.created_at
        });
      } else {
        tweets.push({
          id: parsed.id, type: 'tweet', author: parsed.author,
          url: parsed.url,
          text: parsed.text, likes: parsed.likes, retweets: parsed.retweets,
          in_reply_to: parsed.in_reply_to, created_at: parsed.created_at
        });
      }
    }
  }

  return {screen_name: args.screen_name, user_id: userId, count: tweets.length, tweets};
}
