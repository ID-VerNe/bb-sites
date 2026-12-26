/* @meta
{
  "name": "hackernews/thread",
  "description": "获取 Hacker News 帖子及评论树 (Get Hacker News post and comment tree: title, url, points, comments)",
  "domain": "hacker-news.firebaseio.com",
  "startPath": "/v0/topstories.json",
  "args": {
    "id": {"required": true, "description": "HN item ID or URL", "pattern": "^(?:\\d+|https?:\\/\\/news\\.ycombinator\\.com\\/item\\?(?:[^#]*&)?id=\\d+(?:[&#].*)?)$"},
    "depth": {"required": false, "description": "Comment tree depth (default: 2, max: 5)"}
  },
  "params": {
    "id": {"type": "string", "required": true, "description": "HN item ID or URL"},
    "depth": {"type": "number", "required": false, "description": "Comment tree depth (default: 2, max: 5)"}
  },
  "auth": "none",
  "profile": "not_applicable",
  "side_effect": "read_only",
  "retry_safety": "safe_with_backoff",
  "max_concurrency": 4,
  "serialization_key": "site:hackernews",
  "output_modes": ["legacy", "envelope_v1"],
  "timeout_class": "standard",
  "envelope_versions": ["pinix.site-result-envelope.v1"],
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site hackernews/thread 12345678"
}
*/

async function(args) {
  if (args.id === undefined || args.id === null || args.id === '') return {error: 'Missing argument: id', hint: 'Provide an HN item ID or item URL'};
  let itemId = String(args.id).trim();
  if (/^https?:\/\//i.test(itemId)) {
    let parsed;
    try {
      parsed = new URL(itemId);
    } catch (e) {
      return {error: 'Invalid argument: id', hint: 'Provide a numeric HN item ID or news.ycombinator.com item URL'};
    }
    if (parsed.hostname.toLowerCase() !== 'news.ycombinator.com') {
      return {error: 'Invalid argument: id', hint: 'URL host must be news.ycombinator.com'};
    }
    const qId = parsed.searchParams.get('id');
    itemId = qId ? qId.trim() : '';
  }
  if (!/^\d+$/.test(itemId)) {
    return {error: 'Invalid argument: id', hint: 'Provide a numeric HN item ID or news.ycombinator.com item URL'};
  }
  const parsedDepth = parseInt(args.depth);
  const depthLimit = Math.min(Math.max(Number.isFinite(parsedDepth) ? parsedDepth : 2, 0), 5);
  const MAX_COMMENT_FETCHES = 200;
  let remainingCommentBudget = MAX_COMMENT_FETCHES;
  const stats = {deleted_dead: 0, depth_truncated: 0, child_limit_truncated: 0, fetch_failed: 0, budget_truncated: 0};
  const limit = typeof createConcurrencyLimiter === 'function'
    ? createConcurrencyLimiter(4)
    : (function(max) {
        let active = 0;
        const queue = [];
        function next() {
          while (active < max && queue.length > 0) {
            const entry = queue.shift();
            active += 1;
            Promise.resolve().then(entry.fn).then(entry.resolve, entry.reject).finally(function() {
              active -= 1;
              next();
            });
          }
        }
        return function(fn) {
          return new Promise(function(resolve, reject) {
            queue.push({fn: fn, resolve: resolve, reject: reject});
            next();
          });
        };
      })(4);

  const itemUrl = 'https://hacker-news.firebaseio.com/v0/item/' + encodeURIComponent(itemId) + '.json';
  let resp;
  try {
    resp = await fetch(itemUrl);
  } catch (err) {
    return {
      error: 'Fetch failed: ' + (err && err.message ? err.message : String(err)),
      hint: 'Request to ' + itemUrl + ' failed; the adapter must run in a hacker-news.firebaseio.com origin context',
      url: itemUrl
    };
  }
  if (!resp.ok) return {error: 'HTTP ' + resp.status};
  const item = await resp.json();
  if (!item) return {error: 'Item not found', hint: 'Check the ID: ' + itemId};
  const rootUnavailable = !!(item.deleted || item.dead);

  // Fetch comment tree with bounded concurrency, depth, fanout, and total budget.
  async function fetchComments(ids, depth) {
    if (!ids || ids.length === 0) return [];
    if (depth > depthLimit) {
      stats.depth_truncated += ids.length;
      return [];
    }
    if (ids.length > 30) stats.child_limit_truncated += ids.length - 30;
    const limitedIds = ids.slice(0, 30);
    if (remainingCommentBudget <= 0) {
      stats.budget_truncated += limitedIds.length;
      return [];
    }
    const allowedCount = Math.min(limitedIds.length, remainingCommentBudget);
    if (limitedIds.length > allowedCount) {
      stats.budget_truncated += limitedIds.length - allowedCount;
    }
    remainingCommentBudget -= allowedCount;
    const idsToFetch = limitedIds.slice(0, allowedCount);

    const comments = await Promise.all(idsToFetch.map(async id => {
      const fetched = await limit(async () => {
        try {
          const r = await fetch('https://hacker-news.firebaseio.com/v0/item/' + id + '.json');
          if (!r.ok) return {ok: false};
          return {ok: true, item: await r.json()};
        } catch (err) {
          return {ok: false};
        }
      });
      if (!fetched.ok) {
        stats.fetch_failed += 1;
        return null;
      }
      const c = fetched.item;
      if (!c || c.deleted || c.dead) {
        stats.deleted_dead += 1;
        return null;
      }
      return {
        id: c.id, author: c.by, text: c.text, time: c.time, depth,
        replies: await fetchComments(c.kids, depth + 1)
      };
    }));
    return comments.filter(Boolean);
  }

  const comments = await fetchComments(item.kids, 0);
  function countComments(nodes) {
    return nodes.reduce((total, node) => total + 1 + countComments(node.replies || []), 0);
  }
  const commentsReturned = countComments(comments);
  const data = {
    post: {id: item.id, title: item.title, url: item.url || null, hn_url: 'https://news.ycombinator.com/item?id=' + item.id, author: item.by, score: item.score, comments_count: item.descendants || 0, time: item.time, text: item.text},
    comments
  };
  const partial = rootUnavailable || stats.deleted_dead > 0 || stats.depth_truncated > 0 || stats.child_limit_truncated > 0 || stats.fetch_failed > 0 || stats.budget_truncated > 0;
  const reason = rootUnavailable ? 'root_unavailable' : (partial ? 'comments_omitted' : 'complete');

  return {
    __pinix_site_result: {
      version: 'pinix.site-adapter-result.v1',
      metadata: {
        effective_args: {id: String(itemId), depth: depthLimit},
        completeness: partial ? 'partial' : 'complete',
        reason,
        source: {url: itemUrl},
        pagination: {
          depth: depthLimit,
          comments_returned: commentsReturned,
          top_level_comments_returned: comments.length,
          root_deleted: item.deleted ? 1 : 0,
          root_dead: item.dead ? 1 : 0,
          deleted_dead_omitted: stats.deleted_dead,
          depth_truncated: stats.depth_truncated,
          child_limit_truncated: stats.child_limit_truncated,
          fetch_failed_omitted: stats.fetch_failed,
          budget_truncated: stats.budget_truncated,
          comment_fetch_budget: MAX_COMMENT_FETCHES
        },
        auth: {authenticated_as: 'not_applicable'},
        warnings: rootUnavailable
          ? [{code: 'ROOT_UNAVAILABLE', message: 'The root HN item is deleted or dead; legacy data is preserved but completeness is partial.'}]
          : (partial ? [{code: 'PARTIAL_COMMENTS', message: 'Some comments were omitted because they were deleted/dead, failed to fetch, or exceeded adapter depth/fanout/budget limits.'}] : undefined)
      }
    },
    data
  };
}
