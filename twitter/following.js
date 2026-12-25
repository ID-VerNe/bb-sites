/* @meta
{
  "name": "twitter/following",
  "description": "获取首页 Following 时间线（关注的人的推文，过滤广告）",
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
