/* @meta
{
  "name": "investing/losers",
  "description": "获取美股跌幅榜 (Get top losing US stocks: symbol, name, price, change_pct, volume, exchange, url)",
  "domain": "www.investing.com",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site investing/losers"
}
*/

async function(args) {
  return await investingFetchMarketMovers('losersStocks', 'losers list');
}