/* @meta
{
  "name": "twitter/thread",
  "description": "获取 Twitter 推文对话线程 (Get Twitter tweet thread and replies: author, text, replies, stats)",
  "domain": "x.com",
  "args": {
    "tweet_id": {"required": true, "description": "Tweet ID (numeric) or full URL"},
    "count": {"required": false, "description": "Maximum number of tweets to return (1-100)"},
    "max_pages": {"required": false, "description": "Maximum GraphQL pages to fetch (default 5, range 1-5)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/thread 2032478407146311850"
}
*/

async function(args) {
  if (!args.tweet_id) return {error: 'Missing argument: tweet_id', hint: 'Provide a tweet ID or URL'};
  const auth = getTwitterAuth({missingCookieHint: 'Not logged into x.com'});
  if (auth.error) return auth.error;
  const _h = auth.headers;

  let tweetId = args.tweet_id;
  const urlMatch = tweetId.match(/\/status\/(\d+)/);
  if (urlMatch) tweetId = urlMatch[1];

  const features = JSON.stringify({
    responsive_web_graphql_exclude_directive_enabled: true, verified_phone_label_enabled: false,
    creator_subscriptions_tweet_preview_api_enabled: true, responsive_web_graphql_timeline_navigation_enabled: true,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    longform_notetweets_consumption_enabled: true, longform_notetweets_rich_text_read_enabled: true,
    longform_notetweets_inline_media_enabled: true, freedom_of_speech_not_reach_fetch_enabled: true
  });
  const fieldToggles = JSON.stringify({withArticleRichContentState: true, withArticlePlainText: false});
  const tweetDetailQueryId = findGraphQLQueryId('TweetDetail', 'nBS-WpgA6ZG0CyNHD517JQ');

  const parsedCount = parseInt(args.count, 10);
  const limit = Number.isFinite(parsedCount) ? Math.min(Math.max(parsedCount, 1), 100) : Infinity;
  const parsedMaxPages = parseInt(args.max_pages, 10);
  const maxPages = Number.isFinite(parsedMaxPages) ? Math.min(Math.max(parsedMaxPages, 1), 5) : 5;

  let tweets = [], seen = new Set(), cursor = null;

  function extractTweet(r) {
    if (tweets.length >= limit) return;
    const parsed = unwrapTwitterTweet(r);
    if (!parsed || seen.has(parsed.id)) return;
    seen.add(parsed.id);
    tweets.push({
      id: parsed.id, author: parsed.author, text: parsed.text,
      url: parsed.url,
      likes: parsed.likes, retweets: parsed.retweets,
      in_reply_to: parsed.in_reply_to, created_at: parsed.created_at
    });
  }

  for (let page = 0; page < maxPages; page++) {
    const vars = {
      focalTweetId: tweetId, referrer: 'tweet', with_rux_injections: false,
      includePromotedContent: false, rankingMode: 'Recency',
      withCommunity: true, withQuickPromoteEligibilityTweetFields: true,
      withBirdwatchNotes: true, withVoice: true
    };
    if (cursor) vars.cursor = cursor;

    const res = await fetchTwitterGraphQL({
      operationName: 'TweetDetail',
      queryId: tweetDetailQueryId,
      variables: vars,
      features,
      fieldToggles,
      headers: _h,
      errorHint: 'Tweet may not exist or queryId expired'
    });
    if (!res.ok) return res.error;
    const d = res.data;

    const instructions = d.data?.threaded_conversation_with_injections_v2?.instructions || d.data?.tweetResult?.result?.timeline?.instructions || [];
    let nextCursor = null;

    for (const inst of instructions) {
      for (const entry of (inst.entries || [])) {
        // Extract cursor for pagination
        if (entry.content?.entryType === 'TimelineTimelineCursor' || entry.content?.__typename === 'TimelineTimelineCursor') {
          if (entry.content.cursorType === 'Bottom' || entry.content.cursorType === 'ShowMore') {
            nextCursor = entry.content.value;
          }
          continue;
        }
        // Also check entryId for cursor
        if (entry.entryId?.startsWith('cursor-bottom-') || entry.entryId?.startsWith('cursor-showMore-')) {
          const cv = entry.content?.itemContent?.value || entry.content?.value;
          if (cv) nextCursor = cv;
          continue;
        }

        extractTweet(entry.content?.itemContent?.tweet_results?.result);
        if (tweets.length >= limit) break;
        for (const item of (entry.content?.items || [])) {
          extractTweet(item.item?.itemContent?.tweet_results?.result);
          if (tweets.length >= limit) break;
        }
        if (tweets.length >= limit) break;
      }
      if (tweets.length >= limit) break;
    }

    if (tweets.length >= limit || !nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  return {tweet_id: tweetId, count: tweets.length, tweets};
}
