/* @meta
{
  "name": "douban/movie",
  "description": "Get detailed movie/TV info with rating, cast, and hot reviews from Douban",
  "domain": "movie.douban.com",
  "args": {
    "id": {"required": true, "description": "Douban subject ID (e.g. 1292052 for The Shawshank Redemption)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site douban/movie 1292052"
}
*/

async function(args) {
  if (!args.id) return {error: 'Missing argument: id'};
  const id = String(args.id).trim();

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
  const abstractUrl = 'https://movie.douban.com/j/subject_abstract?subject_id=' + id;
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

  // 第二步：移动端 rexxar API，补简介 / 投票数 / 语言 / 又名 / 上映日期 / 集数。
  // 它带 Access-Control-Allow-Origin，可以跨域 fetch。
  // 详情页 HTML 则会被豆瓣 sec 风控 302 到 sec.douban.com（跨域、无 CORS 头），
  // 页内 fetch 在 CORS 检查阶段直接抛 TypeError: Failed to fetch，
  // 所以 HTML 只能当可选增强，不能当主数据源。
  const rexxarUrl = 'https://m.douban.com/rexxar/api/v2/' + (s.is_tv ? 'tv' : 'movie') + '/' + id;
  let rich = null;
  try {
    const richResp = await fetch(rexxarUrl, {credentials: 'include'});
    if (!richResp.ok) {
      warn('REXXAR_HTTP', 'HTTP ' + richResp.status + ' (url: ' + rexxarUrl + ')');
    } else {
      rich = await richResp.json();
    }
  } catch (e) {
    warn('REXXAR_FETCH_FAILED', errText(e) + ' (url: ' + rexxarUrl + ')');
  }

  // 第三步：详情页 HTML 只做可选增强（评分分布 / IMDb / 推荐列表）。
  // redirect: 'manual' 让被风控的跨域跳转暴露成 opaqueredirect，而不是直接抛错。
  const pageUrl = 'https://movie.douban.com/subject/' + id + '/';
  let doc = null;
  try {
    const pageResp = await fetch(pageUrl, {credentials: 'include', redirect: 'manual'});
    if (pageResp.type === 'opaqueredirect') {
      warn('PAGE_REDIRECTED', 'Redirected away from ' + pageUrl + ' (Douban sec anti-bot check, cross-origin response without CORS header)');
    } else if (!pageResp.ok) {
      warn('PAGE_HTTP', 'HTTP ' + pageResp.status + ' (url: ' + pageUrl + ')');
    } else {
      doc = new DOMParser().parseFromString(await pageResp.text(), 'text/html');
    }
  } catch (e) {
    warn('PAGE_FETCH_FAILED', errText(e) + ' (url: ' + pageUrl + ')');
  }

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
    const commentsUrl = 'https://movie.douban.com/j/subject/' + id + '/comments?start=0&limit=5&status=P&sort=new_score';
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

  // 除了同源 JSON 之外一个数据源都没拿到：明确失败，并把每个请求 URL 带出去。
  if (!rich && !doc) {
    return {
      error: 'Failed to fetch movie detail: ' + warnings.map(function(w) { return w.message; }).join('; '),
      hint: 'Douban answered with an anti-bot check instead of the detail page (url: ' + pageUrl +
        '). Open that page in the browser once to pass the check, then retry.',
      url: pageUrl
    };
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
