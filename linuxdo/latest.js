/* @meta
{
  "name": "linuxdo/latest",
  "description": "获取 Linux.do 最新主题列表 (Get Linux.do latest topics: id, title, category, replies, url)",
  "domain": "linux.do",
  "args": {
    "count": {"required": false, "description": "Number of items to return (default: 30, max: 50)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site linuxdo/latest 20"
}
*/

async function(args) {
  const count = Math.min(parseInt(args.count, 10) || 30, 50);
  const url = 'https://linux.do/latest.json';

  const res = await linuxdoFetchEndpoint(url);
  if (res.challenge) {
    return linuxdoCloudflareResult();
  }
  if (!res.ok) {
    if (res.kind === 'http') {
      return {
        error: 'Request blocked by linux.do',
        hint: `linux.do returned no usable JSON (latest: HTTP ${res.status}). Open https://linux.do in bb-browser, wait for the page to load normally, check your account access if the site restricts it, then retry.`,
        statuses: [{ endpoint: 'latest', url, status: res.status, error: res.error }]
      };
    }
    if (res.kind === 'html') {
      return {
        error: 'Unexpected response from linux.do',
        hint: 'linux.do returned HTML instead of JSON (latest). Open https://linux.do in bb-browser, wait for the page to load normally, then retry.',
        statuses: [{ endpoint: 'latest', url, status: res.status, error: res.error }]
      };
    }
    if (res.kind === 'network' || res.kind === 'body_read') {
      return {
        error: 'Network request to linux.do failed',
        hint: `Could not reach linux.do (latest: ${res.message}). Open https://linux.do in bb-browser, confirm the page loads, then retry.`,
        statuses: [{ endpoint: 'latest', url, status: null, error: 'Network request failed: ' + res.message }]
      };
    }
    return {
      error: 'Unexpected response from linux.do',
      hint: 'linux.do returned invalid JSON (latest). Open https://linux.do in bb-browser, wait for the page to load normally, then retry.',
      statuses: [{ endpoint: 'latest', url, status: res.status, error: res.error }]
    };
  }

  const topics = linuxdoMapTopics(res.data, count);

  return {
    count: topics.length,
    source: url,
    topics
  };
}
