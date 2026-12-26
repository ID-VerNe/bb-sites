/* @meta
{
  "name": "linuxdo/topic",
  "description": "获取 Linux.do 主题详情与回复 (Get Linux.do topic details and replies by id: title, author, posts, likes)",
  "domain": "linux.do",
  "args": {
    "id": {"required": true, "description": "Linux.do topic id", "pattern": "^\\d+$"},
    "posts": {"required": false, "description": "Number of posts to return (default: 20, max: 100)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site linuxdo/topic 1812710 --posts 10"
}
*/

async function(args) {
  const id = String(args.id || '').trim();
  if (!id) {
    return { error: 'missing required argument "id"' };
  }
  if (!/^\d+$/.test(id)) {
    return { error: 'Invalid argument "id": must be numeric' };
  }

  const parsedPosts = parseInt(args.posts, 10);
  const postLimit = Math.min(Math.max(Number.isFinite(parsedPosts) ? parsedPosts : 20, 1), 100);
  const safeId = encodeURIComponent(id);
  const endpoints = [
    `https://linux.do/t/${safeId}.json`,
    `https://linux.do/t/topic/${safeId}.json`
  ];

  const endpointLabel = (url) =>
    url.includes('/t/topic/') ? 'topic-alias' : 'topic';

  const fetched = await linuxdoFetchWithFallback(endpoints, {
    endpointLabel,
    onNotFound: ({ summary, statuses }) => ({
      error: 'Topic not found on linux.do',
      hint: `linux.do returned no topic for id ${id} (${summary}). Verify the topic id, or open https://linux.do in bb-browser, wait for the page to load normally, then retry.`,
      statuses
    })
  });
  if (!fetched.ok) {
    return fetched.errorResult;
  }

  const { data, source } = fetched;

  const toText = (html) => {
    if (typeof html !== 'string' || !html) return '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return (doc && doc.body ? doc.body.textContent || '' : '').replace(/\s+/g, ' ').trim();
  };

  const posts = (data.post_stream?.posts || []).slice(0, postLimit).map((post) => ({
    id: post.id,
    post_number: post.post_number,
    username: post.username,
    name: post.name || post.display_username || '',
    created_at: post.created_at,
    updated_at: post.updated_at,
    reply_count: post.reply_count,
    reads: post.reads,
    score: post.score,
    can_edit: !!post.can_edit,
    can_delete: !!post.can_delete,
    url: post.post_url ? `https://linux.do${post.post_url}` : `https://linux.do/t/${data.slug || 'topic'}/${data.id}/${post.post_number}`,
    cooked: post.cooked || '',
    text: toText(post.cooked || '')
  }));

  return {
    source,
    topic: {
      id: data.id,
      title: data.title,
      slug: data.slug,
      fancy_title: data.fancy_title,
      url: `https://linux.do/t/${data.slug || 'topic'}/${data.id}`,
      posts_count: data.posts_count,
      reply_count: data.reply_count,
      views: data.views,
      like_count: data.like_count,
      created_at: data.created_at,
      last_posted_at: data.last_posted_at,
      bumped_at: data.bumped_at,
      archetype: data.archetype,
      pinned: !!data.pinned,
      pinned_globally: !!data.pinned_globally,
      visible: data.visible !== false,
      category_id: data.category_id,
      tags: data.tags || []
    },
    post_count: posts.length,
    posts
  };
}
