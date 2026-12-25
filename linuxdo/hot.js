/* @meta
{
  "name": "linuxdo/hot",
  "description": "获取 Linux.do 热门主题列表 (Get Linux.do hot topics: id, title, views, replies, likes, url)",
  "domain": "linux.do",
  "args": {
    "count": {"required": false, "description": "Number of items to return (default: 30, max: 50)"},
    "period": {"required": false, "description": "Top period: daily, weekly, monthly, quarterly, yearly, all (default: daily)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site linuxdo/hot 20 --period daily"
}
*/

async function(args) {
  const count = Math.min(parseInt(args.count, 10) || 30, 50);
  const period = ["daily", "weekly", "monthly", "quarterly", "yearly", "all"].includes(args.period)
    ? args.period
    : "daily";

  const endpointLabel = (url) =>
    url.includes('/top.json') ? 'top' : url.includes('/latest.json') ? 'latest' : url;

  const endpoints = [
    `https://linux.do/top.json?period=${period}`,
    "https://linux.do/latest.json"
  ];

  const fetched = await linuxdoFetchWithFallback(endpoints, { endpointLabel });
  if (!fetched.ok) {
    return fetched.errorResult;
  }

  const topics = linuxdoMapTopics(fetched.data, count);

  return {
    count: topics.length,
    period,
    source: fetched.source,
    topics
  };
}
