/* @meta
{
  "name": "twitter/bookmarks",
  "description": "获取 Twitter 书签推文列表 (Get Twitter bookmarks list: author, text, likes, retweets, url)",
  "domain": "x.com",
  "args": {
    "count": {"required": false, "description": "Number of bookmarks to return (default 20)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/bookmarks --count 10"
}
*/

async function(args) {
  const auth = getTwitterAuth({missingCookieHint: 'Not logged into x.com. Open x.com and log in first.'});
  if (auth.error) return auth.error;

  const count = Math.min(parseInt(args.count) || 20, 100);
  const res = await fetchTwitterGraphQL({
    operationName: 'Bookmarks',
    fallbackQueryId: 'Fy0QMy4q_aZCpkO0PnyLYw',
    variables: {count, includePromotedContent: false},
    features: TWITTER_TIMELINE_FEATURES,
    headers: auth.headers,
    errorHint: 'queryId may have changed. Check network tab on x.com/i/bookmarks.'
  });
  if (!res.ok) return res.error;
  const d = res.data;

  const instructions = d.data?.bookmark_timeline_v2?.timeline?.instructions || d.data?.bookmark_timeline?.timeline?.instructions || [];
  let tweets = [], seen = new Set();
  for (const inst of instructions) {
    for (const entry of (inst.entries || [])) {
      const parsed = unwrapTwitterTweet(entry.content?.itemContent?.tweet_results?.result);
      if (!parsed || seen.has(parsed.id)) continue;
      seen.add(parsed.id);
      tweets.push({
        id: parsed.id, author: parsed.author,
        name: parsed.name,
        url: parsed.url,
        text: parsed.text,
        likes: parsed.likes, retweets: parsed.retweets,
        in_reply_to: parsed.in_reply_to,
        created_at: parsed.created_at
      });
    }
  }

  return {count: tweets.length, tweets};
}
