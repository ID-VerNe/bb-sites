/* @meta
{
  "name": "xiaoyuzhoufm/podcast",
  "description": "获取小宇宙播客节目详情 (Get XiaoyuzhouFM podcast details: title, subscribers, episodes, plays, comments)",
  "domain": "www.xiaoyuzhoufm.com",
  "args": {
    "pid": {"required": true, "description": "Podcast ID (URL 中的 ID)", "pattern": "^[a-fA-F0-9]+$"},
    "count": {"required": false, "description": "Number of episodes to enrich and return (default 20, range 0-20)"}
  },
  "max_concurrency": 4,
  "readOnly": true,
  "example": "bb-browser site xiaoyuzhoufm/podcast 626b46ea9cbbf0451cf5a962"
}
*/

async function(args) {
  if (!args.pid) return {error: 'Missing argument: pid'};
  if (!/^[a-fA-F0-9]+$/.test(String(args.pid))) return {error: 'Invalid argument: pid', hint: 'Podcast ID must be hexadecimal'};
  var parsedCount = parseInt(args.count, 10);
  var count = Math.min(Math.max(Number.isFinite(parsedCount) ? parsedCount : 20, 0), 20);

  // Step 1: fetch 播客页面拿 __NEXT_DATA__（含 buildId + 播客基础信息）
  var url = 'https://www.xiaoyuzhoufm.com/podcast/' + encodeURIComponent(args.pid);
  var resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status};
  var html = await resp.text();
  var parser = new DOMParser();
  var doc = parser.parseFromString(html, 'text/html');

  var nextDataEl = doc.querySelector('#__NEXT_DATA__');
  if (!nextDataEl) return {error: 'No __NEXT_DATA__ found'};

  var nextData = JSON.parse(nextDataEl.textContent);
  var podcast = nextData.props && nextData.props.pageProps && nextData.props.pageProps.podcast;
  if (!podcast) return {error: 'No podcast data'};

  var buildId = nextData.buildId;

  // Step 2: 从 HTML 提取 episode IDs + 从 schema.org 拿标题/日期
  var eids = [];
  var eidMatches = html.match(/episode\/([a-f0-9]{24})/g) || [];
  var seen = {};
  for (var i = 0; i < eidMatches.length; i++) {
    var eid = eidMatches[i].replace('episode/', '');
    if (!seen[eid]) { seen[eid] = true; eids.push(eid); }
  }

  // schema.org 拿标题和日期
  var schemaTitles = [];
  var scripts = doc.querySelectorAll('script');
  for (var si = 0; si < scripts.length; si++) {
    var txt = scripts[si].textContent;
    if (txt.indexOf('"@context"') !== -1 && txt.indexOf('workExample') !== -1) {
      try {
        var schema = JSON.parse(txt);
        schemaTitles = (schema.workExample || []).map(function(w) {
          return { title: w.name, date: w.datePublished ? w.datePublished.substring(0, 10) : null,
                   description: (w.description || '').substring(0, 200) };
        });
      } catch(e) {}
      break;
    }
  }

  // 合并 eid + schema 数据（按顺序对应）
  var episodeList = [];
  for (var j = 0; j < eids.length; j++) {
    var meta = schemaTitles[j] || {};
    episodeList.push({
      eid: eids[j],
      title: meta.title || null,
      date: meta.date || null,
      description: meta.description || null,
      playCount: null,
      commentCount: null,
      favoriteCount: null
    });
  }

  // Step 3: 用 _next/data API 批量拿每集的 playCount / commentCount / favoriteCount（限流并发 4）
  if (buildId && count > 0 && episodeList.length > 0) {
    var targets = episodeList.slice(0, count);
    var results = new Array(targets.length);
    var nextIndex = 0;
    var concurrency = Math.min(4, targets.length);
    var workers = [];
    for (var w = 0; w < concurrency; w++) {
      workers.push((async function() {
        while (nextIndex < targets.length) {
          var idx = nextIndex++;
          var ep = targets[idx];
          if (!ep || !ep.eid) {
            results[idx] = null;
            continue;
          }
          var epParams = new URLSearchParams({id: ep.eid});
          var apiUrl = 'https://www.xiaoyuzhoufm.com/_next/data/' + encodeURIComponent(buildId) + '/episode/' + encodeURIComponent(ep.eid) + '.json?' + epParams.toString();
          try {
            var r = await fetch(apiUrl, {credentials: 'include'});
            results[idx] = r.ok ? await r.json() : null;
          } catch (e) {
            results[idx] = null;
          }
        }
      })());
    }
    await Promise.all(workers);
    for (var k = 0; k < results.length; k++) {
      if (results[k] && results[k].pageProps && results[k].pageProps.episode) {
        var epData = results[k].pageProps.episode;
        episodeList[k].playCount = epData.playCount || 0;
        episodeList[k].commentCount = epData.commentCount || 0;
        episodeList[k].favoriteCount = epData.favoriteCount || 0;
        // shownotes: HTML → 纯文本，保留链接
        if (epData.shownotes) {
          var tmp = parser.parseFromString(epData.shownotes, 'text/html');
          // 提取所有链接
          var links = [];
          var anchors = tmp.querySelectorAll('a[href]');
          for (var li = 0; li < anchors.length; li++) {
            var href = anchors[li].getAttribute('href') || anchors[li].getAttribute('data-url') || '';
            if (href && href.indexOf('http') === 0) links.push(href);
          }
          episodeList[k].shownotes = tmp.body.textContent.trim().substring(0, 2000);
          episodeList[k].links = links;
        }
      }
    }
  }

  return {
    pid: args.pid,
    title: podcast.title,
    author: podcast.author,
    description: (podcast.description || '').substring(0, 500),
    subscriptionCount: podcast.subscriptionCount,
    episodeCount: podcast.episodeCount,
    latestEpisodePubDate: podcast.latestEpisodePubDate,
    url: url,
    episodes: episodeList.slice(0, count)
  };
}
