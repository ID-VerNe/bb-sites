/* @meta
{
  "name": "reddit/posts",
  "description": "获取 Reddit 用户发帖列表 (Get Reddit user posts list with pagination: title, subreddit, score, url)",
  "domain": "www.reddit.com",
  "strictDomain": true,
  "args": {
    "username": {"required": false, "description": "Reddit username (defaults to current user)", "pattern": "^[A-Za-z0-9_-]+$"},
    "count": {"required": false, "description": "Maximum number of posts to return (default: all up to 20 pages); legacy alias: limit"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site reddit/posts MorroHsu"
}
*/

async function(args) {
  let username = args.username !== undefined && args.username !== null && args.username !== ''
    ? String(args.username).trim()
    : '';
  if (username && !redditValidateUsername(username).ok) {
    return {
      error: 'Invalid username',
      hint: 'Reddit username must match ^[A-Za-z0-9_-]+$'
    };
  }
  if (!username) {
    // 登录态取用户名：/api/me.json 可直接拿 data.name（旧版靠 document.cookie 的 t2_ 前缀，
    // 该 cookie 是 HttpOnly，页内读不到，见 #119）。
    try {
      const meResp = await fetch('/api/me.json', {credentials: 'include'});
      if (meResp.ok) {
        const me = await meResp.json();
        username = me?.data?.name || null;
      }
    } catch (e) {
      // 忽略，继续走下面的兜底
    }
    if (!username) {
      // 兜底：/user/me/submitted.json 直接用登录态，帖子作者即当前用户名
      try {
        const mineResp = await fetch('/user/me/submitted.json?limit=1&raw_json=1', {credentials: 'include'});
        if (mineResp.ok) {
          const mine = await mineResp.json();
          username = mine?.data?.children?.[0]?.data?.author || null;
        }
      } catch (e) {
        // 忽略，落到下面的明确报错
      }
    }
    if (!username) {
      return {
        error: 'Cannot determine username',
        hint: '请在 reddit.com 登录后重试，或显式传入用户名：bb-browser site reddit/posts <username>'
      };
    }
    const checked = redditValidateUsername(username);
    if (!checked.ok) {
      return {
        error: 'Invalid username',
        hint: 'Reddit username must match ^[A-Za-z0-9_-]+$'
      };
    }
    username = checked.username;
  }

  const rawCount = args.count !== undefined && args.count !== null && args.count !== ''
    ? args.count
    : args.limit;
  const parsedLimit = rawCount !== undefined && rawCount !== null && rawCount !== ''
    ? parseInt(rawCount, 10)
    : null;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null;
  const getHeader = (resp, name) => {
    if (!resp.headers) return null;
    if (typeof resp.headers.get === 'function') return resp.headers.get(name);
    return resp.headers[name] ?? resp.headers[name.toLowerCase()] ?? null;
  };

  let after = null, allPosts = [], page = 0;
  let hasMore = false;
  do {
    const pageSize = limit ? Math.min(100, limit - allPosts.length) : 100;
    const url = '/user/' + encodeURIComponent(username) + '/submitted/.json?limit=' + pageSize + '&raw_json=1' + (after ? '&after=' + encodeURIComponent(String(after)) : '');
    const resp = await fetch(url, {credentials: 'include'});
    if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: resp.status === 404 ? 'User not found: ' + username : 'API error'};
    const d = await resp.json();
    const children = redditExtractListingChildren(d);
    if (!children) return {error: 'Unexpected response', hint: 'Reddit may be rate-limiting or returning a login page'};
    const posts = children.map(c => ({
      id: c.data.name, title: c.data.title, subreddit: c.data.subreddit_name_prefixed,
      score: c.data.score, num_comments: c.data.num_comments, created_utc: c.data.created_utc,
      permalink: redditPermalinkUrl(c.data.permalink),
      selftext_preview: redditSelftextPreview(c.data.selftext)
    }));
    allPosts.push(...posts);
    if (limit && allPosts.length > limit) {
      allPosts.length = limit;
    }
    after = d.data.after;
    page++;
    hasMore = Boolean(after) && page < 20 && (!limit || allPosts.length < limit);
    if (hasMore) {
      const remRaw = getHeader(resp, 'x-ratelimit-remaining');
      const resetRaw = getHeader(resp, 'x-ratelimit-reset');
      const remaining = remRaw !== null ? parseFloat(remRaw) : NaN;
      const reset = resetRaw !== null ? parseFloat(resetRaw) : NaN;
      let delayMs = 500;
      if (Number.isFinite(remaining)) {
        if (remaining <= 2) {
          delayMs = Number.isFinite(reset) && reset > 0
            ? Math.min(Math.ceil(reset * 1000), 5000)
            : 1000;
        } else if (remaining < 10) {
          delayMs = 500;
        } else {
          delayMs = 100;
        }
      }
      if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
    }
  } while (hasMore);

  return {total: allPosts.length, posts: allPosts};
}
