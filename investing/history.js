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
  if (!args.id) return {error: 'Missing argument: id', hint: 'Use investing/search to find the numeric instrument ID, e.g. 6408'};
  const id = String(args.id).trim();
  if (!/^\d+$/.test(id)) return {error: 'Invalid argument: id must be a numeric instrument ID', hint: 'Use investing/search to find the numeric ID, e.g. 6408'};

  const to = args.to ? String(args.to).trim() : new Date().toISOString().slice(0, 10);
  const from = args.from ? String(args.from).trim() : new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  if (!investingIsIsoDate(from)) return {error: 'Invalid argument: from must be YYYY-MM-DD', hint: 'Example: --from 2026-01-01'};
  if (!investingIsIsoDate(to)) return {error: 'Invalid argument: to must be YYYY-MM-DD', hint: 'Example: --to 2026-06-30'};
  if (from > to) return {error: 'Invalid date range: from must be on or before to'};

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

  const res = await investingFetchJson(url, {headers: {'domain-id': 'www'}}, 'price history');
  if (!res.ok) return {error: res.error, hint: res.hint};

  const data = res.data || {};
  const apiError = investingApiErrors(data);
  if (apiError) return {error: apiError};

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