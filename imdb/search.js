/* @meta
{
  "name": "imdb/search",
  "description": "搜索 IMDb 电影与剧集 (Search IMDb movies and TV shows: title, year, cast, id, url)",
  "domain": "www.imdb.com",
  "args": {
    "query": {
      "type": "string",
      "required": true,
      "description": "搜索关键词"
    },
    "count": {
      "type": "number",
      "required": false,
      "description": "Max results to return"
    }
  },
  "readOnly": true,
  "example": "bb-browser site imdb/search --query inception"
}
*/

async function(args) {
  const query = (args.query || '').trim().toLowerCase();
  if (!query) return {error: 'query is required'};
  const rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;
  const firstChar = query[0];
  const url = `https://v3.sg.media-imdb.com/suggestion/${encodeURIComponent(firstChar)}/${encodeURIComponent(query)}.json`;
  const resp = await fetch(url);
  if (!resp.ok) return {error: 'HTTP ' + resp.status};
  const data = await resp.json();
  const items = (data.d || []).map(item => ({
    title: item.l,
    year: item.y,
    type: item.q,
    stars: item.s,
    imdbId: item.id,
    imageUrl: item.i?.imageUrl,
    url: item.id ? `https://www.imdb.com/title/${item.id}/` : undefined
  }));
  const finalItems = limit !== null ? items.slice(0, limit) : items;
  return {count: finalItems.length, results: finalItems};
}
