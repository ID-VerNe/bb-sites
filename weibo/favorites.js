/* @meta
{
  "name": "weibo/favorites",
  "description": "获取当前用户微博收藏列表 (Get current Weibo user favorited bookmarked posts: author, text, time, url)",
  "domain": "weibo.com",
  "args": {
    "page": {"required": false, "description": "Page number (default: 1, use 'all' to fetch everything)"},
    "format": {"required": false, "description": "Output format: json (default) or md (markdown)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/favorites all md"
}
*/

async function(args) {
  const fetchAll = args.page === 'all';
  const format = args.format || 'json';
  const startPage = fetchAll ? 1 : (parseInt(args.page) || 1);

  const parsePost = (s) => weiboMapStatus(s, {retweetVariant: 'likes'});

  // Fetch total count from tags API
  let total = null;
  if (fetchAll) {
    const tagResp = await fetch('/ajax/favorites/tags?page=1&is_show_total=1', {credentials: 'include'});
    if (tagResp.ok) {
      const tagData = await tagResp.json();
      total = tagData.fav_total_num ?? null;
    }
  }

  const allPosts = [];
  const PAGE_SIZE = 16;
  const SAFETY_MAX = 1000;
  const BATCH_SIZE = 4;
  let maxPages;
  if (fetchAll) {
    maxPages = (typeof total === 'number' && total > 0)
      ? Math.min(SAFETY_MAX, Math.ceil(total / PAGE_SIZE))
      : SAFETY_MAX;
  } else {
    maxPages = 1;
  }

  const fetchPage = async (pageNum) => {
    const res = await weiboFetchAjax('/ajax/favorites/all_fav?page=' + pageNum);
    if (!res.ok) return res.error;
    return {items: Array.isArray(res.data.data) ? res.data.data : []};
  };

  for (let offset = 0; offset < maxPages; offset += BATCH_SIZE) {
    const batchCount = Math.min(BATCH_SIZE, maxPages - offset);
    const batchPages = [];
    for (let j = 0; j < batchCount; j++) {
      batchPages.push(startPage + offset + j);
    }

    const batchResults = await Promise.all(batchPages.map(fetchPage));
    let hitEmpty = false;
    for (const res of batchResults) {
      if (res.error) return res;
      if (res.items.length === 0) {
        hitEmpty = true;
        break;
      }
      for (const item of res.items) {
        allPosts.push(parsePost(item));
      }
    }

    if (hitEmpty || !fetchAll) break;
  }

  if (format === 'md') {
    const lines = ['# Weibo Favorites', ''];
    if (total !== null) lines.push('Total: ' + total + ' | Fetched: ' + allPosts.length, '');
    else lines.push('Fetched: ' + allPosts.length, '');

    for (let k = 0; k < allPosts.length; k++) {
      const p = allPosts[k];
      lines.push('## ' + (k + 1) + '. ' + (p.user.screen_name || 'unknown'));
      lines.push('');
      lines.push('> ' + p.text.replace(/\n/g, '\n> '));
      lines.push('');
      if (p.retweeted) {
        lines.push('**Retweet @' + p.retweeted.user + ':** ' + p.retweeted.text.substring(0, 200));
        lines.push('');
      }
      lines.push('- Date: ' + p.created_at);
      lines.push('- Stats: ' + p.likes_count + ' likes, ' + p.comments_count + ' comments, ' + p.reposts_count + ' reposts');
      if (p.pic_count > 0) lines.push('- Pictures: ' + p.pic_count);
      lines.push('- Link: ' + p.url);
      lines.push('');
      lines.push('---');
      lines.push('');
    }

    return lines.join('\n');
  }

  const result = {
    page: fetchAll ? 'all' : startPage,
    count: allPosts.length,
    posts: allPosts
  };
  if (total !== null) result.total = total;
  return result;
}
