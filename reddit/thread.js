/* @meta
{
  "name": "reddit/thread",
  "description": "获取 Reddit 帖子完整讨论树 (Get Reddit thread full discussion tree: title, selftext, score, comments)",
  "domain": "www.reddit.com",
  "strictDomain": true,
  "args": {
    "url": {"required": true, "description": "Reddit post URL"},
    "depth": {"required": false, "description": "Comment tree depth (default: 10, max: 10)"},
    "count": {"required": false, "description": "Comment fetch limit (default: 500, max: 500)"}
  },
  "params": {
    "url": {"type": "string", "required": true, "description": "Reddit post URL"},
    "depth": {"type": "number", "required": false, "description": "Comment tree depth (default: 10, max: 10)"},
    "count": {"type": "number", "required": false, "description": "Comment fetch limit (default: 500, max: 500)"}
  },
  "auth": "optional",
  "profile": "required",
  "side_effect": "read_only",
  "retry_safety": "safe_with_backoff",
  "max_concurrency": 1,
  "serialization_key": "site:reddit:{profile}",
  "output_modes": ["legacy", "envelope_v1"],
  "timeout_class": "standard",
  "envelope_versions": ["pinix.site-result-envelope.v1"],
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site reddit/thread https://www.reddit.com/r/LocalLLaMA/comments/1rrisqn/..."
}
*/

async function(args) {
  if (!args.url) return {error: 'Missing argument: url', hint: 'Provide a Reddit post URL'};
  const parsedLimit = parseInt(args.count);
  const parsedDepth = parseInt(args.depth);
  const limit = Math.min(Math.max(Number.isFinite(parsedLimit) ? parsedLimit : 500, 1), 500);
  const depthLimit = Math.min(Math.max(Number.isFinite(parsedDepth) ? parsedDepth : 10, 0), 10);
  const rawUrl = String(args.url).trim();
  if (rawUrl.startsWith('//')) {
    return {error: 'Invalid Reddit post URL', hint: 'Protocol-relative URLs are not allowed'};
  }
  let pathname;
  if (rawUrl.startsWith('/')) {
    try {
      const parsed = new URL(rawUrl, 'https://www.reddit.com');
      if (parsed.origin !== 'https://www.reddit.com') {
        return {error: 'Invalid Reddit post URL', hint: 'Provide a Reddit post URL or /r/<subreddit>/comments/<id>/ path'};
      }
      pathname = parsed.pathname;
    } catch (e) {
      return {error: 'Invalid Reddit post URL', hint: 'Provide a valid Reddit post URL'};
    }
  } else if (/^https?:\/\//i.test(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
          (host !== 'reddit.com' && !/^[a-z0-9-]+\.reddit\.com$/.test(host))) {
        return {error: 'Invalid Reddit post URL', hint: 'URL host must be reddit.com'};
      }
      pathname = parsed.pathname;
    } catch (e) {
      return {error: 'Invalid Reddit post URL', hint: 'Provide a valid Reddit post URL'};
    }
  } else {
    return {error: 'Invalid Reddit post URL', hint: 'Provide a Reddit post URL (https://www.reddit.com/r/<sub>/comments/<id>/...)'};
  }
  // Normalize to /r/sub/comments/POST_ID/ — strip slug and any comment suffixes
  // Handles: .../comments/ID/slug/, .../comments/ID/comment/CID/, .../comments/ID/slug/CID/
  const m = pathname.match(/^\/r\/([A-Za-z0-9_]+)\/comments\/([a-z0-9]+)(?:\/|$)/);
  if (!m) {
    return {error: 'Invalid Reddit post URL', hint: 'Expected path /r/<subreddit>/comments/<post_id>/'};
  }
  const path = '/r/' + encodeURIComponent(m[1]) + '/comments/' + encodeURIComponent(m[2]) + '/';
  const canonicalUrl = 'https://www.reddit.com' + path;
  const params = new URLSearchParams({limit: String(limit), depth: String(depthLimit), raw_json: '1'});
  const apiUrl = path + '.json?' + params.toString();
  const resp = await fetch(apiUrl, {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status};
  const d = await resp.json();
  if (!d[0]?.data?.children?.[0]?.data) return {error: 'Unexpected response', hint: 'Post may be deleted or URL is incorrect'};
  const post = d[0].data.children[0].data;
  const stats = {more: 0, depth_truncated: 0, limit_truncated: 0};

  function flatten(children, depth) {
    let result = [];
    for (const child of children) {
      if (child.kind === 'more') {
        stats.more += Array.isArray(child.data?.children) ? child.data.children.length : 1;
        continue;
      }
      if (child.kind !== 't1') continue;
      const c = child.data;
      // url 与 reddit/context 的 URL 入参配对：可直接喂给 reddit/context
      result.push({id: c.name, parent_id: c.parent_id, author: c.author, score: c.score, body: c.body, depth,
        url: c.permalink ? 'https://www.reddit.com' + c.permalink : null});
      if (c.replies?.data?.children) {
        if (depth >= depthLimit) stats.depth_truncated += c.replies.data.children.length;
        else
        result = result.concat(flatten(c.replies.data.children, depth + 1));
      }
    }
    return result;
  }

  let comments = flatten(d[1]?.data?.children || [], 0);
  if (comments.length > limit) {
    stats.limit_truncated = comments.length - limit;
    comments = comments.slice(0, limit);
  }
  const data = {
    post: {id: post.name, title: post.title, author: post.author, subreddit: post.subreddit_name_prefixed,
      score: post.score, num_comments: post.num_comments, selftext: post.selftext, url: post.url, created_utc: post.created_utc},
    comments_total: comments.length,
    comments
  };
  const partial = stats.more > 0 || stats.depth_truncated > 0 || stats.limit_truncated > 0;

  return {
    __pinix_site_result: {
      version: 'pinix.site-adapter-result.v1',
      metadata: {
        effective_args: {url: canonicalUrl, depth: depthLimit, count: limit},
        completeness: partial ? 'partial' : 'complete',
        reason: partial ? 'comments_omitted' : 'complete',
        source: {url: 'https://www.reddit.com' + apiUrl},
        pagination: {
          limit,
          depth: depthLimit,
          comments_returned: comments.length,
          more_children_omitted: stats.more,
          depth_truncated: stats.depth_truncated,
          limit_truncated: stats.limit_truncated
        },
        auth: {authenticated_as: 'unknown'},
        warnings: partial ? [{code: 'PARTIAL_COMMENTS', message: 'Some comments were omitted because Reddit returned more placeholders or adapter depth/limit was reached.'}] : undefined
      }
    },
    data
  };
}
