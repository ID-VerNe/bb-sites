/* @meta
{
  "name": "bilibili/opus",
  "description": "获取 B站单篇图文动态详情 (Get Bilibili single opus post details: author, title, content, images, stats)",
  "domain": "www.bilibili.com",
  "args": {
    "id": {"required": true, "description": "Opus ID (from URL: bilibili.com/opus/<id>)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/opus 1135066969108643848"
}
*/

async function(args) {
  const id = args.id || args._positional?.[0];
  if (!id) return {error: 'Missing argument: id', hint: 'Usage: bilibili/opus <id>'};

  const detailRes = await biliFetchJson(
    'https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=' + encodeURIComponent(id) + '&timezone_offset=-480',
    { httpHint: null, codeHints: { 4101128: 'Opus not found' } }
  );
  if (detailRes.error) return detailRes;

  const item = detailRes.data?.item;
  if (!item) return {error: 'No data returned'};

  const { dynamic } = biliExtractDynamicModules(item);
  const result = biliMapDynamicBase(item, { includeAuthor: true, nestedStat: true });
  biliMapDynamicMedia(result, item, dynamic, {
    imageMode: 'dimensions',
    includeArticleCovers: true,
    includeOpus: true,
    includeOpusParagraphs: true
  });

  const isArticle = item.type === 'DYNAMIC_TYPE_ARTICLE' && dynamic?.major?.article;

  // Fetch article body (if article) and replies preview concurrently
  const oid = item.basic?.comment_id_str || id;
  const commentType = item.basic?.comment_type || 17;
  const [artData, rData] = await Promise.all([
    isArticle
      ? biliFetchOptionalJson('https://api.bilibili.com/x/article/view?id=' + dynamic.major.article.id)
      : Promise.resolve(null),
    biliFetchOptionalJson('https://api.bilibili.com/x/v2/reply?oid=' + encodeURIComponent(oid) + '&type=' + commentType + '&pn=1&ps=5&sort=1')
  ]);

  if (isArticle && artData && artData.code === 0 && artData.data) {
    const raw = artData.data.content || artData.data.readInfo?.content || '';
    // Strip HTML tags, keep text and image alts
    result.article.content = raw
      .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, '[$1]')
      .replace(/<img[^>]*data-src="([^"]*)"[^>]*>/gi, '[图片: $1]')
      .replace(/<img[^>]*src="([^"]*)"[^>]*>/gi, '[图片: $1]')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<\/h[1-6]>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    result.article.stats = {
      view: artData.data.stats?.view,
      like: artData.data.stats?.like,
      favorite: artData.data.stats?.favorite,
      share: artData.data.stats?.share
    };
  }

  if (rData && rData.code === 0 && rData.data?.replies) {
    result.top_replies = rData.data.replies.slice(0, 5).map(r => ({
      user: r.member?.uname,
      content: r.content?.message,
      like: r.like,
      time: biliUnixToIso(r.ctime)
    }));
  }

  return result;
}
