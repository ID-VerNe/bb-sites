// Shared helpers for investing/* adapters.
// Auto-loaded by bb-browser site runtime before each investing/* adapter.

function investingIsNumericId(value) {
  return typeof value === 'string' && /^\d+$/.test(value);
}

function investingIsIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  var d = new Date(value + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function investingClampInt(value, fallback, min, max) {
  var n = parseInt(value, 10);
  if (!isFinite(n)) n = fallback;
  if (n < min) n = min;
  if (n > max) n = max;
  return n;
}

function investingSiteUrl(path) {
  if (typeof path !== 'string' || !path) return '';
  if (path.charAt(0) === '/') return 'https://www.investing.com' + path;
  return '';
}

function investingIsoTime(value) {
  var n = Number(value);
  if (!isFinite(n)) return null;
  var d = new Date(n);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function investingHttpHint(status, label) {
  if (status === 429) {
    return label + ' is rate limited by investing.com; wait a moment and retry';
  }
  if (status === 401 || status === 403) {
    return label + ' was blocked by investing.com; open https://www.investing.com in the browser tab, complete any verification, then retry';
  }
  return label + ' request to investing.com failed (HTTP ' + status + '); retry or open https://www.investing.com in the browser tab';
}

/**
 * Fetch a JSON API and normalize every failure mode into { ok:false, error, hint }.
 * Covers network errors, non-2xx responses, HTML challenge pages and invalid JSON.
 */
async function investingFetchJson(url, options, label) {
  var resp;
  try {
    resp = await fetch(url, options);
  } catch (e) {
    return {
      ok: false,
      error: 'Network error: ' + ((e && e.message) || String(e)),
      hint: 'Check network/proxy and retry ' + label
    };
  }
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      error: 'HTTP ' + resp.status,
      hint: investingHttpHint(resp.status, label)
    };
  }
  var text;
  try {
    text = await resp.text();
  } catch (e) {
    return {
      ok: false,
      error: 'Failed to read response body',
      hint: 'Retry ' + label
    };
  }
  var trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) {
    return {
      ok: false,
      error: 'Empty response body',
      hint: 'investing.com returned an empty response; retry ' + label
    };
  }
  if (trimmed.charAt(0) === '<') {
    return {
      ok: false,
      error: 'Unexpected HTML response (possible challenge page)',
      hint: 'Open https://www.investing.com in the browser tab, complete any verification, then retry'
    };
  }
  try {
    return {ok: true, data: JSON.parse(trimmed)};
  } catch (e) {
    return {
      ok: false,
      error: 'Invalid JSON response',
      hint: 'investing.com returned a non-JSON payload; retry ' + label
    };
  }
}

function investingApiErrors(data) {
  if (!data || !data['@errors']) return '';
  var errors = data['@errors'];
  return Array.isArray(errors) ? errors.join('; ') : String(errors);
}

async function investingFetchApi(url, options, label) {
  var res = await investingFetchJson(url, options, label);
  if (!res.ok) return {ok: false, error: {error: res.error, hint: res.hint}};
  var data = res.data || {};
  var apiError = investingApiErrors(data);
  if (apiError) return {ok: false, error: {error: apiError}};
  return {ok: true, data: data};
}

function investingRequireNumericId(rawId) {
  if (!rawId) {
    return {ok: false, error: {error: 'Missing argument: id', hint: 'Use investing/search to find the numeric instrument ID, e.g. 6408'}};
  }
  var id = String(rawId).trim();
  if (!investingIsNumericId(id)) {
    return {ok: false, error: {error: 'Invalid argument: id must be a numeric instrument ID', hint: 'Use investing/search to find the numeric ID, e.g. 6408'}};
  }
  return {ok: true, id: id};
}

function investingValidateDateRange(args, options) {
  var opts = options || {};
  var from = args.from ? String(args.from).trim() : opts.defaultFrom;
  var to = args.to
    ? String(args.to).trim()
    : (typeof opts.defaultTo === 'function' ? opts.defaultTo(from) : opts.defaultTo);
  if (!investingIsIsoDate(from)) {
    return {ok: false, error: {error: 'Invalid argument: from must be YYYY-MM-DD', hint: opts.fromHint}};
  }
  if (!investingIsIsoDate(to)) {
    return {ok: false, error: {error: 'Invalid argument: to must be YYYY-MM-DD', hint: opts.toHint}};
  }
  if (from > to) {
    return {ok: false, error: {error: 'Invalid date range: from must be on or before to'}};
  }
  return {ok: true, from: from, to: to};
}

async function investingFetchMarketMovers(domainPath, label) {
  var url = 'https://api.investing.com/api/financialdata/table/domain/' + domainPath + '?fieldmap=stocks.marketMoversUS&filter-domain=www';
  var res = await investingFetchApi(url, undefined, label);
  if (!res.ok) return res.error;
  var rows = Array.isArray(res.data.data) ? res.data.data : [];
  return {
    count: rows.length,
    stocks: rows.map(function(d) {
      return {
        id: parseInt(d.pair, 10),
        symbol: d.symbol,
        name: d.name,
        price: parseFloat(d.data && d.data[1]),
        change_pct: parseFloat(d.data && d.data[2]),
        volume: parseInt(d.volume, 10),
        exchange: d.exchange_symbol,
        url: investingSiteUrl(d.url)
      };
    })
  };
}