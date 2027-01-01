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
  return await investingFetchMarketMovers('gainersStocks', 'gainers list');
}