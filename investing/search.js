/* @meta
{
  "name": "investing/search",
  "description": "搜索金融标的 (Search financial instruments and news: stocks, indices, forex, crypto, commodities, ETFs, news, articles)",
  "domain": "www.investing.com",
  "args": {
    "query": {"required": true, "description": "Search query (e.g. 'AAPL', 'bitcoin', 'S&P 500')"},
    "count": {"required": false, "description": "Max number of quote results, 1-50 (default 20)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site investing/search AAPL"
}
*/

async function(args) {
  const query = String(args.query || '').trim();
  if (!query) return {error: 'Missing argument: query', hint: 'Provide a symbol or name, e.g. AAPL or bitcoin'};

  const parsedCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const countLimit = Math.min(Math.max(Number.isFinite(parsedCount) ? parsedCount : 20, 1), 50);

  const params = new URLSearchParams({q: query});
  const url = 'https://api.investing.com/api/search/v2/search?' + params.toString();
  const res = await investingFetchJson(url, undefined, 'search');
  if (!res.ok) return {error: res.error, hint: res.hint};

  const data = res.data || {};
  const apiError = investingApiErrors(data);
  if (apiError) return {error: apiError};

  const quotes = (Array.isArray(data.quotes) ? data.quotes : []).slice(0, countLimit).map(q => ({
    id: q.id,
    symbol: q.symbol,
    name: q.description,
    exchange: q.exchange,
    type: q.type,
    flag: q.flag,
    url: investingSiteUrl(q.url)
  }));
  const news = (Array.isArray(data.news) ? data.news : []).slice(0, 5).map(n => ({
    id: n.id,
    title: n.description,
    url: investingSiteUrl(n.url)
  }));
  const articles = (Array.isArray(data.articles) ? data.articles : []).slice(0, 5).map(a => ({
    id: a.id,
    title: a.description,
    url: investingSiteUrl(a.url)
  }));

  return {
    query: query,
    count: quotes.length,
    quotes: quotes,
    news: news,
    articles: articles
  };
}