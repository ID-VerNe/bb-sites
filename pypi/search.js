/* @meta
{
  "name": "pypi/search",
  "description": "搜索 PyPI Python 软件包 (Search PyPI Python packages: name, version, description, url)",
  "domain": "pypi.org",
  "args": {
    "query": {"required": true, "description": "Search keyword"},
    "page": {"required": false, "description": "Page number (default 1)", "pattern": "^\\d+$"},
    "count": {"required": false, "description": "Max results to return"}
  },
  "readOnly": true,
  "example": "bb-browser site pypi/search \"machine learning\""
}
*/

async function(args) {
  const query = args.query || args._text;
  if (!query) return {error: 'Missing query. Usage: bb-browser site pypi/search "QUERY"'};
  const rawPage = args.page !== undefined && args.page !== null && args.page !== ''
    ? String(args.page).trim()
    : '';
  if (rawPage && !/^\d+$/.test(rawPage)) return {error: 'Invalid argument: page must be numeric'};
  const parsedPage = parseInt(rawPage, 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;
  const params = new URLSearchParams({q: String(query), page: String(page)});
  const url = '/search/?' + params.toString();
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'Make sure a pypi.org tab is open'};
  const html = await resp.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const snippets = doc.querySelectorAll('a.package-snippet');
  const packages = [];

  snippets.forEach(el => {
    const name = el.querySelector('.package-snippet__name')?.textContent?.trim();
    if (!name) return;
    const description = el.querySelector('.package-snippet__description')?.textContent?.trim() || '';
    const dateEl = el.querySelector('.package-snippet__created time');
    const date = dateEl?.getAttribute('datetime') || null;
    const href = el.getAttribute('href') || '';
    packages.push({
      name,
      description: description.substring(0, 300),
      date,
      url: href.startsWith('/') ? `https://pypi.org${href}` : `https://pypi.org/project/${name}/`
    });
  });

  const finalPackages = limit !== null ? packages.slice(0, limit) : packages;
  return {query, page: Number(page), count: finalPackages.length, packages: finalPackages};
}
