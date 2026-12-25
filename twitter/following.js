/* @meta
{
  "name": "twitter/following",
  "description": "获取 Twitter Following 关注时间线 (Get Twitter home Following timeline tweets: author, text, stats, url)",
  "domain": "x.com",
  "args": {
    "count": {"required": false, "description": "Number of tweets (default 20, max 50)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/following"
}
*/

async function(args) {
  return fetchTwitterHomeTimeline(args, 'HomeLatestTimeline', 'DiTkXJgLqBBxCs7zaYsbtA');
}
