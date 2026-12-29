// Shared Bilibili adapter helpers.
// Auto-loaded by bb-browser site runtime before each bilibili/* adapter.

async function biliFetchJson(url, options = {}) {
  const {
    httpHint = 'Not logged in?',
    apiHint = 'Not logged in?',
    codeHints = null,
    defaultError = null
  } = options;

  const resp = await fetch(url, { credentials: 'include' });
  if (!resp.ok) {
    return httpHint
      ? { error: 'HTTP ' + resp.status, hint: httpHint }
      : { error: 'HTTP ' + resp.status };
  }
  const d = await resp.json();
  if (d.code !== 0) {
    const hint = codeHints && Object.prototype.hasOwnProperty.call(codeHints, d.code)
      ? codeHints[d.code]
      : apiHint;
    const err = { error: d.message || defaultError || ('API error ' + d.code) };
    if (hint) err.hint = hint;
    return err;
  }
  return { data: d.data, raw: d };
}

function biliFetchOptionalJson(url) {
  return fetch(url, { credentials: 'include' })
    .then(r => r.json())
    .catch(() => null);
}

function biliUnixToIso(ts) {
  return ts ? new Date(ts * 1000).toISOString() : null;
}

function biliFormatDuration(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function biliMapVideoCard(v, rank) {
  return {
    rank,
    bvid: v.bvid,
    title: v.title,
    author: v.owner?.name,
    author_mid: v.owner?.mid,
    cover: v.pic,
    duration: v.duration,
    view: v.stat?.view,
    like: v.stat?.like,
    danmaku: v.stat?.danmaku,
    coin: v.stat?.coin,
    favorite: v.stat?.favorite,
    category: v.tname,
    pub_date: biliUnixToIso(v.pubdate),
    url: 'https://www.bilibili.com/video/' + v.bvid
  };
}

function biliExtractDynamicModules(item) {
  return {
    author: item.modules?.module_author,
    dynamic: item.modules?.module_dynamic,
    stat: item.modules?.module_stat
  };
}

function biliMapDynamicBase(item, options = {}) {
  const {
    includeAuthor = true,
    includePubAction = false,
    nestedStat = false
  } = options;
  const { author, dynamic, stat } = biliExtractDynamicModules(item);
  const base = {
    id: item.id_str,
    type: item.type,
    url: 'https://www.bilibili.com/opus/' + item.id_str
  };
  if (includeAuthor) {
    base.author = author?.name;
    base.author_mid = author?.mid;
    base.author_face = author?.face;
  }
  base.pub_time = biliUnixToIso(author?.pub_ts);
  if (includePubAction) {
    base.pub_action = author?.pub_action;
  }
  base.text = dynamic?.desc?.text || null;
  if (nestedStat) {
    base.stat = {
      comment: stat?.comment?.count,
      forward: stat?.forward?.count,
      like: stat?.like?.count
    };
  } else {
    base.comment_count = stat?.comment?.count;
    base.forward_count = stat?.forward?.count;
    base.like_count = stat?.like?.count;
  }
  return base;
}

function biliMapDynamicMedia(target, item, dynamic, options = {}) {
  const {
    includeVideo = false,
    imageMode = 'urls',
    includeImageCount = false,
    includeArticleCovers = true,
    includeOpus = false,
    includeOpusParagraphs = false
  } = options;

  if (includeVideo && item.type === 'DYNAMIC_TYPE_AV' && dynamic?.major?.archive) {
    const arc = dynamic.major.archive;
    target.video = {
      bvid: arc.bvid,
      title: arc.title,
      cover: arc.cover,
      duration_text: arc.duration_text,
      play: arc.stat?.play,
      danmaku: arc.stat?.danmaku,
      url: 'https://www.bilibili.com/video/' + arc.bvid
    };
  }

  if (item.type === 'DYNAMIC_TYPE_DRAW' && dynamic?.major?.draw) {
    const drawItems = dynamic.major.draw.items || [];
    if (includeImageCount) target.image_count = drawItems.length;
    target.images = imageMode === 'dimensions'
      ? drawItems.map(img => ({ src: img.src, width: img.width, height: img.height }))
      : drawItems.map(img => img.src);
  }

  if (item.type === 'DYNAMIC_TYPE_ARTICLE' && dynamic?.major?.article) {
    const art = dynamic.major.article;
    const article = { id: art.id, title: art.title };
    if (includeArticleCovers) article.covers = art.covers;
    article.url = 'https://www.bilibili.com/read/cv' + art.id;
    target.article = article;
  }

  if (includeOpus && dynamic?.major?.opus) {
    const opus = dynamic.major.opus;
    target.title = opus.title || null;
    target.summary = opus.summary?.text || null;
    if (includeOpusParagraphs && opus.paragraphs) {
      target.content = opus.paragraphs.map(p => {
        if (p.text) return (p.text.nodes || []).map(n => n.word?.words || n.rich_text?.text || '').join('');
        if (p.pic) return '[图片: ' + (p.pic.url || '') + ']';
        return '';
      }).filter(Boolean);
    }
    if (opus.pics?.length) {
      if (includeImageCount) target.image_count = opus.pics.length;
      target.images = imageMode === 'dimensions'
        ? opus.pics.map(p => ({ src: p.url, width: p.width, height: p.height }))
        : opus.pics.map(p => p.url);
    }
  }

  return target;
}
