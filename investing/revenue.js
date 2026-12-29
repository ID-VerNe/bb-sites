/* @meta
{
  "name": "investing/revenue",
  "description": "获取股票营收与净利润图表数据 (Get revenue and net income chart data for a stock: date, revenue, net_income)",
  "domain": "www.investing.com",
  "args": {
    "id": {"required": true, "pattern": "^\\d+$", "description": "Instrument ID (numeric, use investing/search to find it)"},
    "period": {"required": false, "description": "Annual or Quarterly (default: Annual)"},
    "points": {"required": false, "description": "Number of periods, 1-40 (default: 8)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site investing/revenue 6408 --period Quarterly"
}
*/

async function(args) {
  if (!args.id) return {error: 'Missing argument: id', hint: 'Use investing/search to find the numeric instrument ID, e.g. 6408'};
  const id = String(args.id).trim();
  if (!/^\d+$/.test(id)) return {error: 'Invalid argument: id must be a numeric instrument ID', hint: 'Use investing/search to find the numeric ID, e.g. 6408'};

  const periodMap = {annual: 'Annual', quarterly: 'Quarterly'};
  const periodInput = String(args.period || 'Annual').trim().toLowerCase();
  const period = periodMap[periodInput];
  if (!period) return {error: 'Invalid argument: period must be Annual or Quarterly'};

  const points = investingClampInt(args.points, 8, 1, 40);
  const params = new URLSearchParams({
    instrumentid: id,
    period: period,
    pointscount: String(points)
  });
  const url = 'https://api.investing.com/api/financialdata/revenue/chart/?' + params.toString();

  const res = await investingFetchJson(url, undefined, 'revenue chart');
  if (!res.ok) return {error: res.error, hint: res.hint};

  const data = res.data || {};
  const apiError = investingApiErrors(data);
  if (apiError) return {error: apiError};

  const chart = data.chart_data || {};
  const intervals = Array.isArray(chart.interval) ? chart.interval : [];
  const revenue = Array.isArray(chart.datasets && chart.datasets.one) ? chart.datasets.one : [];
  const netIncome = Array.isArray(chart.datasets && chart.datasets.two) ? chart.datasets.two : [];

  return {
    instrument_id: parseInt(id, 10),
    period: period,
    count: intervals.length,
    data: intervals.map((ts, i) => {
      const iso = investingIsoTime(ts);
      return {
        date: iso ? iso.slice(0, 10) : null,
        revenue: revenue[i] || 0,
        net_income: netIncome[i] || 0
      };
    })
  };
}