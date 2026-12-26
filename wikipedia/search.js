/* @meta
{
  "name": "wikipedia/search",
  "description": "维基百科搜索 (Wikipedia search: title, snippet, url)",
  "domain": "en.wikipedia.org",
  "args": {
    "query": {"required": true, "description": "搜索关键词"},
    "count": {"required": false, "description": "返回结果数量 (默认 10)", "pattern": "^\\d+$"}
  },
  "readOnly": true,
  "example": "bb-browser site wikipedia/search \"artificial intelligence\""
}
*/

async function(args) {
  const query = args.query || args._input;
  if (!query) return {error: 'Missing query parameter'};
  const rawCount = args.count !== undefined && args.count !== null && args.count !== ''
    ? String(args.count).trim()
    : '';
  if (rawCount && !/^\d+$/.test(rawCount)) return {error: 'Invalid argument: count must be numeric'};
  const parsedCount = parseInt(rawCount, 10);
  const count = Math.min(Math.max(Number.isFinite(parsedCount) ? parsedCount : 10, 1), 50);
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: String(query),
    format: 'json',
    origin: '*',
    srlimit: String(count)
  });
  const url = 'https://en.wikipedia.org/w/api.php?' + params.toString();
  const resp = await fetch(url);
  if (!resp.ok) return {error: 'HTTP ' + resp.status};
  const data = await resp.json();
  const results = data.query?.search || [];
  return {count: results.length, results: results.map(r => ({
    pageid: r.pageid,
    title: r.title,
    snippet: r.snippet?.replace(/<[^>]*>/g, ''),
    wordcount: r.wordcount,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`
  }))};
}
