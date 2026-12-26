/* @meta
{
  "name": "xiaoyuzhoufm/episode",
  "description": "获取小宇宙播客单集详情 (Get XiaoyuzhouFM podcast episode details: title, plays, comments, shownotes, guests)",
  "domain": "www.xiaoyuzhoufm.com",
  "args": {
    "eid": {"required": true, "description": "Episode ID (URL 中的 ID)", "pattern": "^[a-fA-F0-9]+$"}
  },
  "readOnly": true,
  "example": "bb-browser site xiaoyuzhoufm/episode 69ba2e32f8b8079bfaef73e5"
}
*/

async function(args) {
  if (!args.eid) return {error: 'Missing argument: eid'};
  if (!/^[a-fA-F0-9]+$/.test(String(args.eid))) return {error: 'Invalid argument: eid', hint: 'Episode ID must be hexadecimal'};

  async function fetchHomepageBuildId() {
    var indexResp = await fetch('https://www.xiaoyuzhoufm.com/', {credentials: 'include'});
    if (!indexResp.ok) return {error: 'Cannot fetch index: HTTP ' + indexResp.status};
    var indexHtml = await indexResp.text();
    var buildMatch = indexHtml.match(/"buildId":"([^"]+)"/);
    if (!buildMatch) return {error: 'Cannot find buildId'};
    return {buildId: buildMatch[1]};
  }

  // 优先复用当前 tab 的 __NEXT_DATA__.buildId，缺失时回退拉取首页 HTML
  var tabBuildId = (typeof window !== 'undefined' && window.__NEXT_DATA__ && window.__NEXT_DATA__.buildId)
    ? String(window.__NEXT_DATA__.buildId)
    : null;
  var usedTabBuildId = Boolean(tabBuildId);
  var buildId = tabBuildId;
  if (!buildId) {
    var buildRes = await fetchHomepageBuildId();
    if (buildRes.error) return buildRes;
    buildId = buildRes.buildId;
  }

  // 调 _next/data API
  var epParams = new URLSearchParams({id: String(args.eid)});
  function buildApiUrl(bid) {
    return 'https://www.xiaoyuzhoufm.com/_next/data/' + encodeURIComponent(bid) + '/episode/' + encodeURIComponent(args.eid) + '.json?' + epParams.toString();
  }
  var resp = await fetch(buildApiUrl(buildId), {credentials: 'include'});
  if (resp.status === 404 && usedTabBuildId) {
    var freshRes = await fetchHomepageBuildId();
    if (freshRes.error) return freshRes;
    if (freshRes.buildId !== buildId) {
      buildId = freshRes.buildId;
      resp = await fetch(buildApiUrl(buildId), {credentials: 'include'});
    }
  }
  if (!resp.ok) return {error: 'API HTTP ' + resp.status};
  var data = await resp.json();
  var ep = data.pageProps && data.pageProps.episode;
  if (!ep) return {error: 'No episode data'};

  // 解析 shownotes HTML
  var shownotes = '';
  var links = [];
  var guests = [];
  if (ep.shownotes) {
    var doc = new DOMParser().parseFromString(ep.shownotes, 'text/html');
    shownotes = doc.body.textContent.trim();

    // 提取所有链接
    var anchors = doc.querySelectorAll('a[href], a[data-url]');
    for (var i = 0; i < anchors.length; i++) {
      var href = anchors[i].getAttribute('href') || anchors[i].getAttribute('data-url') || '';
      var text = anchors[i].textContent.trim();
      if (href && href.indexOf('http') === 0) {
        links.push({text: text, url: href});
      }
    }

    // 尝试提取嘉宾（常见格式："本期嘉宾：" 后面的内容）
    var guestMatch = shownotes.match(/嘉宾[：:]\s*([\s\S]*?)(?:本期|Shownotes|时间线|$)/i);
    if (guestMatch) {
      var guestLines = guestMatch[1].split('\n').filter(function(l) { return l.trim().length > 2; });
      guests = guestLines.slice(0, 5).map(function(l) { return l.trim(); });
    }
  }

  // 播客信息
  var podcastInfo = ep.podcast || {};

  return {
    eid: args.eid,
    title: ep.title,
    podcastTitle: podcastInfo.title || null,
    podcastPid: podcastInfo.pid || null,
    playCount: ep.playCount || 0,
    commentCount: ep.commentCount || 0,
    favoriteCount: ep.favoriteCount || 0,
    duration: ep.duration || 0,
    durationMin: Math.round((ep.duration || 0) / 60),
    pubDate: ep.pubDate,
    guests: guests,
    links: links,
    shownotes: shownotes.substring(0, 3000),
    url: 'https://www.xiaoyuzhoufm.com/episode/' + encodeURIComponent(args.eid)
  };
}
