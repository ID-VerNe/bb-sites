/* @meta
{
  "name": "douban/search",
  "description": "搜索豆瓣电影、图书和音乐 (Search Douban movies, books, and music: title, rating, type, id, url)",
  "domain": "www.douban.com",
  "args": {
    "query": {"required": true, "description": "Search query (Chinese or English)"},
    "count": {"required": false, "description": "Max results to return"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site douban/search 三体"
}
*/

async function(args) {
  const query = args.query || args.keyword;
  if (!query) return {error: 'Missing argument: query'};
  const rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;
  const q = encodeURIComponent(query);

  // Try the rich search_suggest endpoint (requires www.douban.com origin)
  var resp;
  var usedFallback = false;
  try {
    resp = await fetch('https://www.douban.com/j/search_suggest?q=' + q, {credentials: 'include'});
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
  } catch (e) {
    // Fallback: use movie.douban.com subject_suggest (works cross-subdomain via same eTLD+1 cookies)
    try {
      resp = await fetch('/j/subject_suggest?q=' + q, {credentials: 'include'});
      usedFallback = true;
    } catch (e2) {
      return {error: 'Search failed: ' + e2.message, hint: 'Not logged in? Navigate to www.douban.com first.'};
    }
  }

  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'Not logged in?'};
  var d = await resp.json();

  if (usedFallback) {
    // subject_suggest returns an array directly
    var items = (Array.isArray(d) ? d : []).map(function(c, i) {
      return {
        rank: i + 1,
        id: c.id,
        type: c.type === 'movie' ? 'movie' : c.type === 'b' ? 'book' : c.type || 'unknown',
        title: c.title,
        subtitle: c.sub_title || '',
        rating: null,
        info: '',
        year: c.year || null,
        cover: c.img || c.pic || null,
        url: c.url
      };
    });
    if (limit !== null) items = items.slice(0, limit);
    return {
      query: query,
      keyword: query,
      count: items.length,
      results: items,
      suggestions: [],
      note: 'Limited results (movie/book only). For richer results, navigate to www.douban.com first.'
    };
  }

  // Rich search_suggest response with cards
  var cards = (d.cards || []).map(function(c, i) {
    var id = c.url && c.url.match(/subject\/(\d+)/);
    id = id ? id[1] : null;
    var ratingMatch = c.card_subtitle && c.card_subtitle.match(/([\d.]+)分/);
    return {
      rank: i + 1,
      id: id,
      type: c.type || 'unknown',
      title: c.title,
      subtitle: c.abstract || '',
      rating: ratingMatch ? parseFloat(ratingMatch[1]) : null,
      info: c.card_subtitle || '',
      year: c.year || null,
      cover: c.cover_url || null,
      url: c.url
    };
  });

  if (limit !== null) cards = cards.slice(0, limit);
  var suggestions = d.words || [];

  return {
    query: query,
    keyword: query,
    count: cards.length,
    results: cards,
    suggestions: suggestions
  };
}
