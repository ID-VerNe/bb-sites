/* @meta
{
  "name": "investing/chart",
  "description": "获取金融标的 OHLCV K 线数据 (Get OHLCV chart data for a financial instrument: time, open, high, low, close, volume)",
  "domain": "www.investing.com",
  "args": {
    "id": {"required": true, "pattern": "^\\d+$", "description": "Instrument ID (numeric, use investing/search to find it)"},
    "interval": {"required": false, "description": "Time interval: 1m/5m/15m/30m/1h/5h/1d/1w/1M (default: 1d)"},
    "points": {"required": false, "description": "Number of data points, 1-5000 (default: 60)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site investing/chart 6408 --interval 1d --points 60"
}
*/

async function(args) {
  if (!args.id) return {error: 'Missing argument: id', hint: 'Use investing/search to find the numeric instrument ID, e.g. 6408'};
  const id = String(args.id).trim();
  if (!/^\d+$/.test(id)) return {error: 'Invalid argument: id must be a numeric instrument ID', hint: 'Use investing/search to find the numeric ID, e.g. 6408'};

  const intervalMap = {
    '1m': 'PT1M', '5m': 'PT5M', '15m': 'PT15M', '30m': 'PT30M',
    '1h': 'PT1H', '5h': 'PT5H', '1d': 'P1D', '1w': 'P1W', '1M': 'P1M'
  };
  const interval = intervalMap[args.interval] || 'P1D';
  const points = investingClampInt(args.points, 60, 1, 5000);

  const params = new URLSearchParams({interval: interval, pointscount: String(points)});
  const url = 'https://api.investing.com/api/financialdata/' + encodeURIComponent(id) +
    '/historical/chart/?' + params.toString();

  const res = await investingFetchJson(url, undefined, 'chart');
  if (!res.ok) return {error: res.error, hint: res.hint};

  const data = res.data || {};
  const apiError = investingApiErrors(data);
  if (apiError) return {error: apiError};

  const rows = Array.isArray(data.data) ? data.data : [];
  return {
    instrument_id: parseInt(id, 10),
    interval: interval,
    count: rows.length,
    data: rows.map(d => ({
      time: investingIsoTime(Array.isArray(d) ? d[0] : null),
      open: Array.isArray(d) ? d[1] : null,
      high: Array.isArray(d) ? d[2] : null,
      low: Array.isArray(d) ? d[3] : null,
      close: Array.isArray(d) ? d[4] : null,
      volume: Array.isArray(d) ? d[5] : null
    }))
  };
}