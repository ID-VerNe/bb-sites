/* @meta
{
  "name": "twitter/for_you",
  "description": "获取 Twitter For You 推荐时间线 (Get Twitter home For You timeline tweets: author, text, stats, url)",
  "domain": "x.com",
  "args": {
    "count": {"required": false, "description": "Number of tweets (default 20, max 50)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/for_you"
}
*/

async function(args) {
  return fetchTwitterHomeTimeline(args, 'HomeTimeline', 'HJFjzBgCs16TqxewQOeLNg');
}
