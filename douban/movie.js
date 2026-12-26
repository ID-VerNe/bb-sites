/* @meta
{
  "name": "douban/movie",
  "description": "获取豆瓣影视详情与热评 (Get Douban movie or TV details: title, rating, director, cast, summary, reviews)",
  "domain": "movie.douban.com",
  "args": {
    "id": {"required": true, "description": "Douban subject ID (e.g. 1292052 for The Shawshank Redemption)", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site douban/movie 1292052"
}
*/

async function(args) {
  if (!args.id) return {error: 'Missing argument: id'};
  const id = String(args.id).trim();
  if (!/^\d+$/.test(id)) return {error: 'Invalid argument: id must be numeric'};
  const safeId = encodeURIComponent(id);

  const warnings = [];
  const warn = function(code, message) {
    warnings.push({code: code, message: message});
  };
  const errText = function(e) {
    return e && e.message ? e.message : String(e);
  };
  const joinList = function(arr) {
    return Array.isArray(arr) && arr.length ? arr.join(' / ') : null;
  };

  // 第一步：同源 JSON。这个端点不经过豆瓣的 sec 反爬校验，是稳定数据源，
  // 片名 / 评分 / 演职员 / 类型 / 地区 / 时长 / 年份 / 可播放性都在这里。
  const abstractUrl = 'https://movie.douban.com/j/subject_abstract?subject_id=' + safeId;
  let s;
  try {
    const apiResp = await fetch(abstractUrl, {credentials: 'include'});
    if (!apiResp.ok) {
      return {
        error: 'HTTP ' + apiResp.status + ' (url: ' + abstractUrl + ')',
        hint: 'Not logged in or invalid ID?',
        url: abstractUrl
      };
    }
    const apiData = await apiResp.json();
    if (apiData.r !== 0 || !apiData.subject) {
      return {error: 'Subject not found (url: ' + abstractUrl + ')', hint: 'Check the ID', url: abstractUrl};
    }
    s = apiData.subject;
  } catch (e) {
    return {
      error: 'Fetch failed: ' + errText(e) + ' (url: ' + abstractUrl + ')',
      hint: 'The adapter must run on movie.douban.com; open that site in the browser first.',
      url: abstractUrl
    };
  }

  // 第二步与第三步并发：移动端 rexxar API 与详情页 HTML 彼此独立。
  // rexxar 带 Access-Control-Allow-Origin，补简介 / 投票数 / 语言 / 又名 / 上映日期 / 集数；
  // 详情页 HTML 只做可选增强（评分分布 / IMDb / 推荐列表），redirect: 'manual' 让被风控的跨域跳转暴露成 opaqueredirect。
  const rexxarUrl = 'https://m.douban.com/rexxar/api/v2/' + (s.is_tv ? 'tv' : 'movie') + '/' + safeId;
  const pageUrl = 'https://movie.douban.com/subject/' + safeId + '/';

  const [rexxarResult, pageResult] = await Promise.all([
    (async function() {
      try {
        const richResp = await fetch(rexxarUrl, {credentials: 'include'});
        if (!richResp.ok) {
          return {rich: null, warning: ['REXXAR_HTTP', 'HTTP ' + richResp.status + ' (url: ' + rexxarUrl + ')']};
        }
        return {rich: await richResp.json(), warning: null};
      } catch (e) {
        return {rich: null, warning: ['REXXAR_FETCH_FAILED', errText(e) + ' (url: ' + rexxarUrl + ')']};
      }
    })(),
    (async function() {
      try {
        const pageResp = await fetch(pageUrl, {credentials: 'include', redirect: 'manual'});
        if (pageResp.type === 'opaqueredirect') {
          return {doc: null, warning: ['PAGE_REDIRECTED', 'Detail page request was redirected or blocked, page fields skipped (url: ' + pageUrl + ')']};
        }
        if (!pageResp.ok) {
          return {doc: null, warning: ['PAGE_HTTP', 'HTTP ' + pageResp.status + ' (url: ' + pageUrl + ')']};
        }
        return {doc: new DOMParser().parseFromString(await pageResp.text(), 'text/html'), warning: null};
      } catch (e) {
        return {doc: null, warning: ['PAGE_FETCH_FAILED', errText(e) + ' (url: ' + pageUrl + ')']};
      }
    })()
  ]);

  if (rexxarResult.warning) warn(rexxarResult.warning[0], rexxarResult.warning[1]);
  if (pageResult.warning) warn(pageResult.warning[0], pageResult.warning[1]);
  const rich = rexxarResult.rich;
  const doc = pageResult.doc;

  let summary = '', ratingDist = {}, hotComments = [], recommendations = [], votes = null, info = '';

  if (doc) {
    // 简介
    const summaryEl = doc.querySelector('[property="v:summary"]');
    summary = summaryEl ? summaryEl.textContent.trim() : '';

    // 投票数
    const votesEl = doc.querySelector('[property="v:votes"]');
    votes = votesEl ? parseInt(votesEl.textContent) : null;

    // info 区块（IMDb / 又名 / 语言 / 上映日期）
    const infoEl = doc.querySelector('#info');
    info = infoEl ? infoEl.innerText || infoEl.textContent.trim() : '';

    // 评分分布
    doc.querySelectorAll('.ratings-on-weight .item').forEach(function(el) {
      var star = el.querySelector('span:first-child');
      var pct = el.querySelector('.rating_per');
      if (star && pct) ratingDist[star.textContent.trim()] = pct.textContent.trim();
    });

    // 热门短评
    doc.querySelectorAll('#hot-comments .comment-item').forEach(function(el) {
      var author = el.querySelector('.comment-info a');
      var rating = el.querySelector('.comment-info .rating');
      var content = el.querySelector('.short');
      var voteCount = el.querySelector('.vote-count');
      var date = el.querySelector('.comment-time');
      hotComments.push({
        author: author ? author.textContent.trim() : '',
        rating: rating ? rating.title : '',
        content: content ? content.textContent.trim() : '',
        votes: voteCount ? parseInt(voteCount.textContent) || 0 : 0,
        date: date ? date.textContent.trim() : ''
      });
    });

    // 相关推荐
    doc.querySelectorAll('.recommendations-bd dl').forEach(function(dl) {
      var a = dl.querySelector('dd a');
      if (a) {
        var recId = a.href?.match(/subject\/(\d+)/)?.[1];
        recommendations.push({title: a.textContent.trim(), id: recId, url: a.href});
      }
    });
  }

  // 详情页拿不到时，用 rexxar 的 intro / rating.count 顶上简介和投票数。
  if (!summary && rich && rich.intro) summary = String(rich.intro).trim();
  if (votes === null && rich && rich.rating && typeof rich.rating.count === 'number') {
    votes = rich.rating.count;
  }

  // 热门短评兜底：j/subject/<id>/comments 是 JSON 端点，同样不触发 sec 风控。
  if (hotComments.length === 0) {
    const commentsUrl = 'https://movie.douban.com/j/subject/' + safeId + '/comments?start=0&limit=5&status=P&sort=new_score';
    try {
      const commentsResp = await fetch(commentsUrl, {credentials: 'include'});
      if (!commentsResp.ok) {
        warn('COMMENTS_HTTP', 'HTTP ' + commentsResp.status + ' (url: ' + commentsUrl + ')');
      } else {
        const commentsData = await commentsResp.json();
        const normal = (commentsData.result && commentsData.result.normal) || [];
        normal.slice(0, 5).forEach(function(c) {
          hotComments.push({
            author: c.user && c.user.name ? c.user.name : '',
            rating: c.rating_word || '',
            content: c.content || '',
            votes: c.votes || 0,
            date: c.time || ''
          });
        });
      }
    } catch (e) {
      warn('COMMENTS_FETCH_FAILED', errText(e) + ' (url: ' + commentsUrl + ')');
    }
  }

  // 解析 info 区块（IMDb / 又名 / 语言 / 上映日期）
  const parseInfo = function(text) {
    const result = {};
    const lines = text.split('\n').map(function(l) { return l.trim(); }).filter(Boolean);
    lines.forEach(function(line) {
      var m = line.match(/^(.+?):\s*(.+)$/);
      if (m) result[m[1].trim()] = m[2].trim();
    });
    return result;
  };
  const infoFields = parseInfo(info);

  // 到这一步 subject_abstract 一定成功，所以核心字段照常返回；
  // rexxar / 详情页 / 短评接口的失败都只写进 warnings，不让可选增强拖垮整条命令。
  return {
    id: s.id,
    title: s.title,
    subtype: s.subtype,
    is_tv: s.is_tv,
    rating: parseFloat(s.rate) || null,
    votes: votes,
    rating_distribution: ratingDist,
    directors: s.directors,
    actors: s.actors,
    types: s.types,
    region: s.region,
    duration: s.duration,
    release_year: s.release_year,
    episodes_count: s.episodes_count || (rich && rich.episodes_count) || null,
    imdb: infoFields['IMDb'] || null,
    alias: infoFields['又名'] || joinList(rich && rich.aka) || null,
    language: infoFields['语言'] || joinList(rich && rich.languages) || null,
    release_date: infoFields['上映日期'] || infoFields['首播'] || joinList(rich && rich.pubdate) || null,
    summary: summary,
    playable: s.playable,
    url: s.url,
    hot_comments: hotComments,
    recommendations: recommendations,
    warnings: warnings.length ? warnings : undefined
  };
}
