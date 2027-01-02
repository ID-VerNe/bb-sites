// Shared Hacker News adapter helpers.
// Auto-loaded by bb-browser site runtime before each hackernews/* adapter.

function createConcurrencyLimiter(limit) {
  const max = Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 4);
  let active = 0;
  const queue = [];

  function next() {
    while (active < max && queue.length > 0) {
      const entry = queue.shift();
      active += 1;
      Promise.resolve()
        .then(entry.fn)
        .then(entry.resolve, entry.reject)
        .finally(function() {
          active -= 1;
          next();
        });
    }
  }

  return function limitTask(fn) {
    return new Promise(function(resolve, reject) {
      queue.push({ fn: fn, resolve: resolve, reject: reject });
      next();
    });
  };
}

async function fetchHnJson(url) {
  let resp;
  try {
    resp = await fetch(url);
  } catch (err) {
    return {
      ok: false,
      error: {
        error: 'Fetch failed: ' + (err && err.message ? err.message : String(err)),
        hint: 'Request to ' + url + ' failed; the adapter must run in a hacker-news.firebaseio.com origin context',
        url: url
      }
    };
  }
  if (!resp.ok) return { ok: false, error: { error: 'HTTP ' + resp.status } };
  return { ok: true, data: await resp.json() };
}
