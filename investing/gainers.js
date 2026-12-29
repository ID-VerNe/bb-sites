/* @meta
{
  "name": "investing/gainers",
  "description": "获取美股涨幅榜 (Get top gaining US stocks: symbol, name, price, change_pct, volume, exchange, url)",
  "domain": "www.investing.com",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site investing/gainers"
}
*/

async function(args) {
  const url = 'https://api.investing.com/api/financialdata/table/domain/gainersStocks?fieldmap=stocks.marketMoversUS&filter-domain=www';
  const res = await investingFetchJson(url, undefined, 'gainers list');
  if (!res.ok) return {error: res.error, hint: res.hint};

  const data = res.data || {};
  const apiError = investingApiErrors(data);
  if (apiError) return {error: apiError};

  const rows = Array.isArray(data.data) ? data.data : [];
  return {
    count: rows.length,
    stocks: rows.map(d => ({
      id: parseInt(d.pair, 10),
      symbol: d.symbol,
      name: d.name,
      price: parseFloat(d.data?.[1]),
      change_pct: parseFloat(d.data?.[2]),
      volume: parseInt(d.volume, 10),
      exchange: d.exchange_symbol,
      url: investingSiteUrl(d.url)
    }))
  };
}