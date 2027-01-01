/* @meta
{
  "name": "weibo/post",
  "description": "获取单条微博帖子详情 (Get single Weibo post details by ID or mblogid: author, text, pics, stats)",
  "domain": "weibo.com",
  "args": {
    "id": {"required": true, "description": "Post ID (numeric idstr) or mblogid (short alphanumeric ID from URL)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/post QvqcCrCyL"
}
*/

async function(args) {
  if (!args.id) return {error: 'Missing argument: id'};

  const res = await weiboFetchAjax('/ajax/statuses/show?id=' + encodeURIComponent(args.id), {
    notFoundHint: 'Post not found or deleted',
    isOk: (s) => !!(s.ok || s.idstr),
    apiError: 'Post not found',
    apiHint: 'Check the post ID'
  });
  if (!res.ok) return res.error;
  const s = res.data;

  // Fetch long text if needed
  let fullText = s.text_raw || weiboStripHtml(s.text || '');
  if (s.isLongText) {
    const ltResp = await fetch('/ajax/statuses/longtext?id=' + s.idstr, {credentials: 'include'});
    if (ltResp.ok) {
      const lt = await ltResp.json();
      if (lt.data?.longTextContent) {
        fullText = weiboStripHtml(lt.data.longTextContent);
      }
    }
  }

  return weiboMapStatus(s, {
    text: fullText,
    includePics: true,
    extendedUser: true,
    retweetVariant: 'full'
  });
}
