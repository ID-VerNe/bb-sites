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
