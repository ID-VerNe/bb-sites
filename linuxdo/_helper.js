// Shared Linux.do adapter helpers.
// Auto-loaded by bb-browser site runtime before each linuxdo/* adapter.

const CHALLENGE_RE = /Just a moment|请稍候|__cf_chl|cf-chl|challenge-platform|cf_chl_opt|Checking your browser|Verify you are human|Attention Required! \| Cloudflare/i;

function linuxdoCloudflareResult() {
  return {
    error: 'Cloudflare verification required',
    hint: 'Open https://linux.do in bb-browser and wait for the Cloudflare check to finish (page title returns to normal), then retry',
    action: 'bb-browser open https://linux.do'
  };
}

function linuxdoLooksLikeHtml(contentType, body) {
  return /text\/html/i.test(contentType || '') || /^\s*</.test(body || '');
}

function linuxdoIsChallenge(status, contentType, body) {
  return (status < 200 || status >= 300 || linuxdoLooksLikeHtml(contentType, body)) &&
    CHALLENGE_RE.test(body || '');
}

async function linuxdoFetchEndpoint(url) {
  try {
    const resp = await fetch(url, {
      credentials: 'include',
      headers: {
        'accept': 'application/json, text/plain, */*',
        'x-requested-with': 'XMLHttpRequest'
      }
    });
    const status = resp.status;
    const contentType = resp.headers && typeof resp.headers.get === 'function'
      ? resp.headers.get('content-type')
      : '';
    let body = '';
    try {
      body = await resp.text();
    } catch (e) {
      const message = e && e.message ? e.message : String(e);
      return {
        ok: false,
        kind: 'body_read',
        url,
        status,
        message,
        error: 'Failed to read response body: ' + message
      };
    }
    if (linuxdoIsChallenge(status, contentType, body)) {
      return {
        ok: false,
        kind: 'challenge',
        url,
        status,
        challenge: true,
        error: 'Cloudflare challenge response'
      };
    }
    if (!resp.ok) {
      return {
        ok: false,
        kind: 'http',
        url,
        status,
        error: 'HTTP ' + status
      };
    }
    if (linuxdoLooksLikeHtml(contentType, body)) {
      return {
        ok: false,
        kind: 'html',
        url,
        status,
        error: 'Unexpected HTML response instead of JSON'
      };
    }
    let data;
    try {
      data = JSON.parse(body);
    } catch (e) {
      return {
        ok: false,
        kind: 'invalid_json',
        url,
        status,
        error: 'Invalid JSON response'
      };
    }
    if (!data || typeof data !== 'object') {
      return {
        ok: false,
        kind: 'invalid_payload',
        url,
        status,
        error: 'Unexpected JSON payload'
      };
    }
    return { ok: true, url, status, data };
  } catch (e) {
    const message = e && e.message ? e.message : String(e);
    return {
      ok: false,
      kind: 'network',
      url,
      status: null,
      message,
      error: 'Network request failed: ' + message
    };
  }
}

async function linuxdoFetchWithFallback(endpoints, options) {
  const opts = options || {};
  const endpointLabel = typeof opts.endpointLabel === 'function'
    ? opts.endpointLabel
    : (url) => url;

  let data = null;
  let source = null;
  const failures = [];

  for (const url of endpoints) {
    const res = await linuxdoFetchEndpoint(url);

    if (res.challenge) {
      return { ok: false, errorResult: linuxdoCloudflareResult() };
    }

    if (res.ok) {
      data = res.data;
      source = url;
      break;
    }

    failures.push({ url, status: res.status, error: res.error });
  }

  if (!data) {
    const statuses = failures.map((f) => ({
      endpoint: endpointLabel(f.url),
      url: f.url,
      status: f.status,
      error: f.error
    }));
    const summary = failures
      .map((f) => `${endpointLabel(f.url)}: ${f.error}`)
      .join('; ');
    const onlyNetworkErrors = failures.every((f) => f.status == null);

    if (onlyNetworkErrors) {
      return {
        ok: false,
        errorResult: {
          error: 'Network request to linux.do failed',
          hint: `Could not reach linux.do (${summary}). Open https://linux.do in bb-browser, confirm the page loads, then retry.`,
          statuses
        }
      };
    }

    if (typeof opts.onNotFound === 'function' && failures.some((f) => f.status === 404)) {
      return {
        ok: false,
        errorResult: opts.onNotFound({ failures, statuses, summary })
      };
    }

    return {
      ok: false,
      errorResult: {
        error: 'Request blocked by linux.do',
        hint: `linux.do returned no usable JSON (${summary}). Open https://linux.do in bb-browser, wait for the page to load normally, check your account access if the site restricts it, then retry.`,
        statuses
      }
    };
  }

  return { ok: true, data, source };
}

function linuxdoMapTopics(data, count) {
  return (data.topic_list?.topics || []).slice(0, count).map((topic, index) => ({
    rank: index + 1,
    id: topic.id,
    title: topic.title,
    slug: topic.slug,
    url: `https://linux.do/t/${topic.slug}/${topic.id}`,
    posts_count: topic.posts_count,
    reply_count: Math.max((topic.posts_count || 1) - 1, 0),
    views: topic.views,
    like_count: topic.like_count,
    created_at: topic.created_at,
    bumped_at: topic.bumped_at,
    last_posted_at: topic.last_posted_at,
    pinned: !!topic.pinned,
    pinned_globally: !!topic.pinned_globally,
    visible: topic.visible !== false,
    excerpt: topic.excerpt || '',
    category_id: topic.category_id,
    tags: topic.tags || []
  }));
}
