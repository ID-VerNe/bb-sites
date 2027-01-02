/* @meta
{
  "name": "youtube/comments",
  "description": "获取 YouTube 视频评论列表 (Get YouTube video comments: author, text, likes, replies, time)",
  "domain": "www.youtube.com",
  "strictDomain": true,
  "args": {
    "id": {"required": false, "description": "Video ID (defaults to current page video)"},
    "count": {"required": false, "description": "Max comments to return (default: 20)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site youtube/comments d56mG7DezGs"
}
*/

async function(args) {
  const currentUrl = location.href;
  const max = Math.min(parseInt(args.count ?? args.max ?? args.limit) || 20, 100);
  const videoId = ytExtractVideoId(currentUrl, args.id);
  if (!videoId) return {error: 'No video ID', hint: 'Provide a video ID or navigate to a YouTube video page'};

  const cfg = ytGetConfig();
  if (cfg.error) return cfg.error;

  // Step 1: Get comment continuation token
  let continuationToken = null;

  // Try from current page ytInitialData first
  if (currentUrl.includes('watch?v=' + videoId) && window.ytInitialData) {
    continuationToken = ytExtractCommentToken(window.ytInitialData);
  }

  // If not on the page, fetch via next API
  if (!continuationToken) {
    const nextResp = await ytPostInnertube('next', {videoId}, cfg);
    if (!nextResp.ok) return {error: 'Failed to get video data: HTTP ' + nextResp.status};
    const nextData = await nextResp.json();
    continuationToken = ytExtractCommentToken(nextData);
  }

  if (!continuationToken) return {error: 'No comment section found', hint: 'Comments may be disabled for this video'};

  // Step 2: Fetch comments using the continuation token
  const commentResp = await ytPostInnertube('next', {continuation: continuationToken}, cfg);

  if (!commentResp.ok) return {error: 'Failed to fetch comments: HTTP ' + commentResp.status};
  const commentData = await commentResp.json();

  // Parse comments from frameworkUpdates (new ViewModel format)
  const mutations = commentData.frameworkUpdates?.entityBatchUpdate?.mutations || [];
  const commentEntities = mutations.filter(m => m.payload?.commentEntityPayload);

  let headerInfo = null;
  const actions = commentData.onResponseReceivedEndpoints || [];
  for (const action of actions) {
    const items = action.reloadContinuationItemsCommand?.continuationItems || [];
    for (const item of items) {
      if (item.commentsHeaderRenderer) {
        headerInfo = item.commentsHeaderRenderer.countText?.runs?.map(r => r.text).join('') || '';
      }
    }
  }

  const comments = commentEntities.slice(0, max).map((m, i) => {
    const p = m.payload.commentEntityPayload;
    const props = p.properties || {};
    const author = p.author || {};
    const toolbar = p.toolbar || {};
    return {
      rank: i + 1,
      author: author.displayName || '',
      authorChannelId: author.channelId || '',
      text: (props.content?.content || '').substring(0, 500),
      publishedTime: props.publishedTime || '',
      likes: toolbar.likeCountNotliked || '0',
      replyCount: toolbar.replyCount || '0',
      isPinned: !!(p.pinnedText)
    };
  });

  return {
    videoId,
    commentCountText: headerInfo || '',
    fetchedCount: comments.length,
    comments
  };
}
