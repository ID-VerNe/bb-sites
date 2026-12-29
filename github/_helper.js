// Shared GitHub adapter helpers.
// Auto-loaded by bb-browser site runtime before each github/* adapter.

function parseGitHubRepo(repoArg, options = {}) {
  if (!repoArg) {
    const err = { error: options.missingError || 'Missing argument: repo' };
    if (options.missingHint) err.hint = options.missingHint;
    return err;
  }
  const repoMatch = String(repoArg).match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
  if (!repoMatch || repoMatch[1] === '.' || repoMatch[1] === '..' || repoMatch[2] === '.' || repoMatch[2] === '..') {
    return {
      error: options.invalidError || 'Invalid argument: repo',
      hint: options.invalidHint || 'Use owner/repo format (e.g. ID-VerNe/bb-sites)'
    };
  }
  const owner = repoMatch[1];
  const name = repoMatch[2];
  const repoPath = encodeURIComponent(owner) + '/' + encodeURIComponent(name);
  const apiBaseUrl = 'https://api.github.com/repos/' + repoPath;
  const webUrl = 'https://github.com/' + repoPath;
  return {
    owner,
    name,
    repoPath,
    apiBaseUrl,
    webUrl,
    apiUrl(suffix = '', params = null) {
      const base = apiBaseUrl + suffix;
      if (!params) return base;
      const query = params instanceof URLSearchParams ? params.toString() : String(params);
      return query ? base + '?' + query : base;
    }
  };
}

function githubApiRequest(method, url, body) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.setRequestHeader('Accept', 'application/vnd.github+json');
    if (body !== undefined) {
      x.setRequestHeader('Content-Type', 'application/json');
    }
    x.onload = () => resolve({ status: x.status, text: x.responseText });
    x.onerror = () => reject(new Error('Failed to fetch'));
    if (body !== undefined) {
      x.send(typeof body === 'string' ? body : JSON.stringify(body));
    } else {
      x.send();
    }
  });
}

function mapGitHubApiError(resp, repo, options = {}) {
  if (resp.status >= 200 && resp.status < 300) return null;
  const status = resp.status;
  if (options.minimal) return { error: 'HTTP ' + status };
  if (status === 401 || status === 403) {
    return { error: 'HTTP ' + status, hint: 'Not logged in to GitHub' };
  }
  if (status === 404) {
    return { error: 'Repo not found: ' + repo };
  }
  if (status === 422 && options.handle422) {
    const d = JSON.parse(resp.text || 'null');
    const msg = d?.errors?.[0]?.message || d?.message || 'Validation failed';
    return { error: msg, hint: 'Check that the head branch exists and has commits ahead of base' };
  }
  return { error: 'HTTP ' + status };
}
