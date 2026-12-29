/* @meta
{
  "name": "investing/earnings",
  "description": "获取财报日历与 EPS/营收预测 (Get upcoming earnings calendar with EPS/revenue forecasts: date, country, name, symbol, eps, revenue, market_cap, time, url)",
  "domain": "www.investing.com",
  "args": {
    "from": {"required": false, "description": "Start date YYYY-MM-DD (default: today)"},
    "to": {"required": false, "description": "End date YYYY-MM-DD (default: same as from, i.e. single day)"},
    "country": {"required": false, "description": "Comma-separated country filter: us,china,hk,japan,uk,germany,france,india,brazil,canada,australia (default: all)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site investing/earnings --from 2026-06-01 --to 2026-06-06 --country us,china,hk"
}
*/

async function(args) {
  const today = new Date().toISOString().slice(0, 10);
  const from = args.from ? String(args.from).trim() : today;
  const to = args.to ? String(args.to).trim() : from;
  if (!investingIsIsoDate(from)) return {error: 'Invalid argument: from must be YYYY-MM-DD', hint: 'Example: --from 2026-06-01'};
  if (!investingIsIsoDate(to)) return {error: 'Invalid argument: to must be YYYY-MM-DD', hint: 'Example: --to 2026-06-06'};
  if (from > to) return {error: 'Invalid date range: from must be on or before to'};

  // Country name -> investing.com country IDs
  const countryMap = {
    us: '5', usa: '5', 'united states': '5',
    china: '35', cn: '35',
    hk: '72', 'hong kong': '72',
    japan: '36', jp: '36',
    uk: '4', gb: '4', 'united kingdom': '4',
    germany: '17', de: '17',
    france: '22', fr: '22',
    india: '14', 'in': '14',
    brazil: '32', br: '32',
    canada: '6', ca: '6',
    australia: '25', au: '25',
    korea: '11', kr: '11', 'south korea': '11',
    singapore: '36', sg: '36',
    taiwan: '46', tw: '46',
    switzerland: '42', ch: '42',
    netherlands: '21', nl: '21',
    spain: '26', es: '26',
    italy: '10', it: '10',
    sweden: '9', se: '9',
    norway: '60', no: '60'
  };

  const countryIds = [];
  const unknownCountries = [];
  if (args.country) {
    const parts = String(args.country).split(',');
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i].trim().toLowerCase();
      if (!key) continue;
      if (countryMap[key]) {
        if (!countryIds.includes(countryMap[key])) countryIds.push(countryMap[key]);
      } else {
        unknownCountries.push(key);
      }
    }
  }
  if (unknownCountries.length > 0) {
    return {
      error: 'Invalid argument: unknown country code(s): ' + unknownCountries.join(', '),
      hint: 'Allowed: us, china, hk, japan, uk, germany, france, india, brazil, canada, australia, korea, singapore, taiwan, switzerland, netherlands, spain, italy, sweden, norway'
    };
  }

  const allResults = [];
  const maxPages = 10;
  let limitFrom = 0;
  let lastTimeScope = '';

  for (let page = 0; page < maxPages; page++) {
    const formData = new URLSearchParams();
    formData.append('dateFrom', from);
    formData.append('dateTo', to);
    formData.append('limit_from', String(limitFrom));
    for (let c = 0; c < countryIds.length; c++) {
      formData.append('country[]', countryIds[c]);
    }
    if (page > 0 && lastTimeScope) {
      formData.append('last_time_scope', lastTimeScope);
    }

    const res = await investingFetchJson(
      'https://www.investing.com/earnings-calendar/Service/getCalendarFilteredData',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: formData.toString(),
        credentials: 'include'
      },
      'earnings calendar'
    );
    if (!res.ok) return {error: res.error, hint: res.hint};
    const data = res.data || {};
    const apiError = investingApiErrors(data);
    if (apiError) return {error: apiError};

    // Parse the HTML table fragment with an inert DOMParser (never innerHTML).
    const tableHtml = typeof data.data === 'string' ? data.data : '';
    const doc = new DOMParser().parseFromString('<table>' + tableHtml + '</table>', 'text/html');
    const rows = doc.querySelectorAll('tr');

    const countBefore = allResults.length;
    let currentDate = '';
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];

      // Date divider
      if (row.hasAttribute('tablesorterdivider')) {
        const dayCell = row.querySelector('.theDay');
        if (dayCell) currentDate = dayCell.textContent.trim();
        continue;
      }

      const companyCell = row.querySelector('.earnCalCompanyName');
      if (!companyCell) continue;

      const tds = row.querySelectorAll('td');
      const flag = row.querySelector('.ceFlags');
      const link = row.querySelector('a.bold');
      const pairEl = row.querySelector('[_p_pid]');
      const timeSpan = tds.length >= 8 && tds[7] ? tds[7].querySelector('span') : null;
      const href = link ? link.getAttribute('href') : '';

      const entry = {
        date: currentDate,
        country: flag ? (flag.getAttribute('title') || '') : '',
        name: companyCell.textContent.trim(),
        symbol: link ? link.textContent.trim() : '',
        pairId: pairEl ? (pairEl.getAttribute('_p_pid') || '') : '',
        url: investingSiteUrl(href)
      };

      if (tds.length >= 8) {
        const epsActual = tds[2] ? tds[2].textContent.trim() : '';
        const epsForecast = tds[3] ? tds[3].textContent.trim().replace(/^\/\s*/, '').trim() : '';
        const revActual = tds[4] ? tds[4].textContent.trim() : '';
        const revForecast = tds[5] ? tds[5].textContent.trim().replace(/^\/\s*/, '').trim() : '';
        const marketCap = tds[6] ? tds[6].textContent.trim() : '';
        const time = timeSpan ? (timeSpan.getAttribute('data-tooltip') || '') : '';

        entry.eps_actual = epsActual !== '--' ? epsActual : null;
        entry.eps_forecast = epsForecast !== '--' ? epsForecast : null;
        entry.revenue_actual = revActual !== '--' ? revActual : null;
        entry.revenue_forecast = revForecast !== '--' ? revForecast : null;
        entry.market_cap = marketCap;
        entry.time = time || null;
      }

      allResults.push(entry);
    }

    lastTimeScope = data.last_time_scope || '';

    // No more pages
    if (!data.bind_scroll_handler) break;
    // Guard against servers that keep returning the same page
    if (allResults.length === countBefore) break;
    limitFrom = 1;
  }

  // Group by date
  const byDate = {};
  for (let j = 0; j < allResults.length; j++) {
    const d = allResults[j].date;
    if (!byDate[d]) byDate[d] = [];
    byDate[d].push(allResults[j]);
  }

  return {
    from: from,
    to: to,
    total: allResults.length,
    count: allResults.length,
    dates: Object.keys(byDate),
    earnings: byDate
  };
}