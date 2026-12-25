/* @meta
{
  "name": "twitter/for_you",
  "description": "获取首页 For You 时间线（过滤广告）",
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
