// Shared helpers for reddit/* adapters.
// Auto-loaded by bb-browser site runtime before each reddit/* adapter.

const REDDIT_ORIGIN = 'https://www.reddit.com';

function redditExtractPathname(raw) {
  if (!raw) return { ok: false, reason: 'empty' };
  if (raw.startsWith('//')) return { ok: false, reason: 'protocol_relative' };
  if (raw.startsWith('/')) {
    try {
      const parsed = new URL(raw, REDDIT_ORIGIN);
      if (parsed.origin !== REDDIT_ORIGIN) return { ok: false, reason: 'origin' };
      return { ok: true, pathname: parsed.pathname };
    } catch (e) {
      return { ok: false, reason: 'parse' };
    }
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const host = parsed.hostname.toLowerCase();
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
          (host !== 'reddit.com' && !/^[a-z0-9-]+\.reddit\.com$/.test(host))) {
        return { ok: false, reason: 'host' };
      }
      return { ok: true, pathname: parsed.pathname };
    } catch (e) {
      return { ok: false, reason: 'parse' };
    }
  }
  return { ok: false, reason: 'scheme' };
}

function redditParsePostPath(pathname) {
  if (!pathname) return null;
  const m = pathname.match(/^\/r\/([A-Za-z0-9_]+)\/comments\/([a-z0-9]+)(\/.*)?$/);
  if (!m) return null;
  return {
    subreddit: m[1],
    postId: m[2],
    rest: m[3] || '',
    path: '/r/' + encodeURIComponent(m[1]) + '/comments/' + encodeURIComponent(m[2]) + '/'
  };
}

function redditValidateSubreddit(raw, options) {
  const opts = options || {};
  const str = raw !== undefined && raw !== null ? String(raw).trim() : '';
  if (!str) return { ok: true, subreddit: '' };
  const sub = opts.allowPrefix ? str.replace(/^\/?(r\/)?/i, '').replace(/\/+$/, '') : String(raw);
  if (!/^[A-Za-z0-9_]+$/.test(sub)) return { ok: false, subreddit: sub };
  return { ok: true, subreddit: sub };
}

function redditValidateUsername(raw) {
  const username = raw !== undefined && raw !== null ? String(raw).trim() : '';
  if (!username || !/^[A-Za-z0-9_-]+$/.test(username)) {
    return { ok: false, username };
  }
  return { ok: true, username };
}

function redditPermalinkUrl(permalink) {
  return REDDIT_ORIGIN + (permalink || '');
}

function redditSelftextPreview(selftext) {
  return (selftext || '').substring(0, 200);
}

function redditExtractPostFromThread(d) {
  return d && d[0] && d[0].data && d[0].data.children && d[0].data.children[0] && d[0].data.children[0].data
    ? d[0].data.children[0].data
    : null;
}

function redditExtractListingChildren(d) {
  return d && d.data && d.data.children ? d.data.children : null;
}

function redditTraverseComments(children, options) {
  const opts = options || {};
  const commentsById = opts.commentsById || null;
  const comments = opts.comments || null;
  const limit = opts.limit;
  const depthLimit = opts.depthLimit;
  const stats = opts.stats || null;

  function walk(list, depth) {
    for (const child of list) {
      if (stats && child.kind === 'more') {
        stats.more += Array.isArray(child.data?.children) ? child.data.children.length : 1;
        continue;
      }
      if (child.kind !== 't1') continue;
      const c = child.data;
      if (commentsById) {
        if (c?.name && !commentsById.has(c.name)) {
          commentsById.set(c.name, {
            id: c.name,
            parent_id: c.parent_id,
            author: c.author,
            score: c.score,
            body: c.body,
            depth
          });
        }
      } else if (comments) {
        if (comments.length < limit) {
          comments.push({
            id: c.name,
            parent_id: c.parent_id,
            author: c.author,
            score: c.score,
            body: c.body,
            depth,
            url: c.permalink ? REDDIT_ORIGIN + c.permalink : null
          });
        } else if (stats) {
          stats.limit_truncated++;
        }
      }
      if (c?.replies?.data?.children) {
        if (stats && depth >= depthLimit) {
          stats.depth_truncated += c.replies.data.children.length;
        } else {
          walk(c.replies.data.children, depth + 1);
        }
      }
    }
  }

  walk(children || [], 0);
}
