/* @meta
{
  "name": "bing/search",
  "description": "Bing 搜索 (Bing search: title, url, snippet)",
  "domain": "www.bing.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Number of results (default 10)", "pattern": "^\\d+$"}
  },
  "readOnly": true,
  "example": "bb-browser site bing/search \"Claude Code\""
}
*/

async function(args) {
  const query = args.query;
  if (!query) return {error: 'query is required'};
  const rawCount = args.count !== undefined && args.count !== null && args.count !== ''
    ? String(args.count).trim()
    : '';
  if (rawCount && !/^\d+$/.test(rawCount)) return {error: 'Invalid argument: count must be numeric'};
  const parsedCount = parseInt(rawCount, 10);
  const count = Math.min(Math.max(Number.isFinite(parsedCount) ? parsedCount : 10, 1), 50);

  const params = new URLSearchParams({q: String(query), count: String(count)});
  const url = '/search?' + params.toString();
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'Make sure a bing.com tab is open'};

  const html = await resp.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const items = doc.querySelectorAll('li.b_algo');
  const results = [];
  items.forEach(li => {
    const anchor = li.querySelector('h2 > a');
    if (!anchor) return;
    const title = anchor.textContent.trim();
    const href = anchor.getAttribute('href') || '';
    const snippet = (li.querySelector('p') || {}).textContent || '';
    results.push({title, url: href, snippet: snippet.trim()});
  });

  return {query, count: results.length, results};
}
