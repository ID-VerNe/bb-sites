/* @meta
{
  "name": "investing/history",
  "description": "获取金融标的历史行情表 (Get historical price data table with OHLCV and change percentage: date, open, high, low, close, volume, change_pct)",
  "domain": "www.investing.com",
  "args": {
    "id": {"required": true, "pattern": "^\\d+$", "description": "Instrument ID (numeric, use investing/search to find it)"},
    "from": {"required": false, "description": "Start date YYYY-MM-DD (default: 30 days ago)"},
    "to": {"required": false, "description": "End date YYYY-MM-DD (default: today)"},
    "timeframe": {"required": false, "description": "Daily/Weekly/Monthly (default: Daily)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site investing/history 6408 --from 2026-01-01 --timeframe Daily"
}
*/

async function(args) {
  const idCheck = investingRequireNumericId(args.id);
  if (!idCheck.ok) return idCheck.error;
  const id = idCheck.id;

  const range = investingValidateDateRange(args, {
    defaultFrom: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10),
    defaultTo: new Date().toISOString().slice(0, 10),
    fromHint: 'Example: --from 2026-01-01',
    toHint: 'Example: --to 2026-06-30'
  });
  if (!range.ok) return range.error;
  const from = range.from;
  const to = range.to;

  const timeframeMap = {daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly'};
  const timeframeInput = String(args.timeframe || 'Daily').trim().toLowerCase();
  const timeframe = timeframeMap[timeframeInput];
  if (!timeframe) return {error: 'Invalid argument: timeframe must be Daily, Weekly or Monthly'};

  const params = new URLSearchParams({
    'start-date': from,
    'end-date': to,
    'time-frame': timeframe,
    'add-missing-rows': 'false'
  });
  const url = 'https://api.investing.com/api/financialdata/historical/' + encodeURIComponent(id) + '?' + params.toString();

  const res = await investingFetchApi(url, {headers: {'domain-id': 'www'}}, 'price history');
  if (!res.ok) return res.error;
  const data = res.data;

  const rows = Array.isArray(data.data) ? data.data : [];
  return {
    instrument_id: parseInt(id, 10),
    from: from,
    to: to,
    timeframe: timeframe,
    count: rows.length,
    data: rows.map(d => ({
      date: d.rowDate,
      open: parseFloat(d.last_openRaw),
      high: parseFloat(d.last_maxRaw),
      low: parseFloat(d.last_minRaw),
      close: parseFloat(d.last_closeRaw),
      volume: d.volumeRaw,
      change_pct: d.change_precentRaw
    }))
  };
}