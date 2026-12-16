/* @meta
{
  "name": "twitter/search",
  "description": "搜索推文",
  "domain": "x.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Number of results (default 20, max 50)"},
    "type": {"required": false, "description": "Result type: latest (default) or top"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/search \"claude code\""
}
*/

async function(args) {
  if (!args.query) return {error: 'Missing argument: query', hint: 'Provide a search query'};
  const ct0 = document.cookie.split(';').map(c=>c.trim()).find(c=>c.startsWith('ct0='))?.split('=')[1];
  if (!ct0) return {error: 'No ct0 cookie', hint: 'Please log in to https://x.com first.'};

  // x.com 2026-12 起前端换成新的 x-web 客户端（Relay + 持久化查询），
  // 老的 x.com/i/api/graphql/<queryId>/SearchTimeline 已下线（404），改走 api.x.com/graphql。
  const OPERATION = 'SearchByRawQuery';
  // 内置 queryId：2026-12-16 取自 x.com chunk c2d1180c74dcd.js 的
  // params:{id:`r366Do04o3UcgDhSGjgmOg`, name:`SearchByRawQuery`}。
  // 失效时下面的发现逻辑会从页面已加载的 chunk 里重新取。
  const FALLBACK_QUERY_ID = 'r366Do04o3UcgDhSGjgmOg';
  const API_BASE = 'https://api.x.com/graphql/';
  const PAGE_SIZE = 20;

  const bearer = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const headers = {
    'Authorization': 'Bearer ' + bearer, 'X-Csrf-Token': ct0,
    'X-Twitter-Auth-Type': 'OAuth2Session', 'X-Twitter-Active-User': 'yes',
    'X-Twitter-Client-Language': 'zh-cn'
  };

  // 新客户端把 feature flag 作为 `__relay_internal__pv__*` 变量内联进 variables，
  // 缺字段服务端会以 "missing variable" 拒绝，所以原样带上（取值取自同一时刻页面的实际请求）。
  const featureFlags = {
    __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: true,
    __relay_internal__pv__replydownvoteenabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetcomponentspostctapostctafetchenabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetcomponentsgrokanalyzepostrelayprovider: true,
    __relay_internal__pv__xclientsfeaturestranslationgroktranslatedpostenabledrelayprovider: true,
    __relay_internal__pv__xclientsfeaturestranslationnoteautotranslationenabledrelayprovider: true,
    __relay_internal__pv__brandpartnerlabelenabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetcomponentsmediavideochaptersfetchenabledrelayprovider: false,
    __relay_internal__pv__composerv2enabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetliveeventpostcontextliveeventpostcontextenabledrelayprovider: true,
    __relay_internal__pv__xclientsfeaturestweetsportspostcontextenabledrelayprovider: true,
    __relay_internal__pv__timelineuserbioautotranslationrelayprovider: true
  };

  const count = Math.min(parseInt(args.count) || 20, 50);
  const product = (args.type === 'top') ? 'Top' : 'Latest';

  // created_at_ms → 与旧响应一致的 "Wed Dec 16 03:14:50 +0000 2026" 形式
  function formatTwitterTime(ms) {
    if (!ms) return undefined;
    const d = new Date(ms);
    if (isNaN(d.getTime())) return undefined;
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const p = (n) => String(n).padStart(2, '0');
    return days[d.getUTCDay()] + ' ' + months[d.getUTCMonth()] + ' ' + p(d.getUTCDate()) + ' ' +
      p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) +
      ' +0000 ' + d.getUTCFullYear();
  }

  // 从页面已加载的 chunk 里找当前 queryId（新客户端把持久化查询 id 写在
  // params:{id:`...`,metadata:{},name:`<Operation>`} 里）。只在内置 id 失效时调用。
  async function findSearchQueryId() {
    const urls = Array.from(new Set(
      performance.getEntriesByType('resource')
        .map(e => e.name)
        .filter(u => /abs\.twimg\.com\/.*\.js(\?|$)/.test(u))
    ));
    const pattern = new RegExp('params:\\{id:`([A-Za-z0-9_-]{10,})`,metadata:\\{[^}]*\\},name:`' + OPERATION + '`');
    for (let i = 0; i < urls.length; i += 8) {
      const batch = urls.slice(i, i + 8);
      const found = await Promise.all(batch.map(async (u) => {
        try {
          const r = await fetch(u, {credentials: 'omit'});
          if (!r.ok) return null;
          const m = (await r.text()).match(pattern);
          return m ? m[1] : null;
        } catch { return null; }
      }));
      const hit = found.find(Boolean);
      if (hit) return hit;
    }
    return null;
  }

  async function requestPage(queryId, cursor) {
    const variables = {
      rawQuery: args.query, product, querySource: 'typed_query',
      count: PAGE_SIZE, cursor: cursor || null, withMediaGridTweet: false
    };
    Object.assign(variables, featureFlags);
    const url = API_BASE + queryId + '/' + OPERATION + '?variables=' + encodeURIComponent(JSON.stringify(variables));
    let resp;
    try {
      resp = await fetch(url, {headers, credentials: 'include'});
    } catch (e) {
      // 连接被断开（代理/网络抖动）时 fetch 直接抛错，返回 status 0 交给调用方统一报错
      return {status: 0, json: null, url, networkError: String((e && e.message) || e)};
    }
    let json = null;
    if (resp.ok) { try { json = await resp.json(); } catch {} }
    return {status: resp.status, json, url};
  }

  // 解析一页 instructions，返回本页新推文与 Bottom 游标
  const seen = new Set();
  const tweets = [];
  function collect(json) {
    const instructions = json?.data?.search_by_raw_query?.search_timeline?.timeline?.instructions || [];
    let cursor = null;
    for (const inst of instructions) {
      for (const entry of (inst.entries || [])) {
        const content = entry.content || {};
        if (content.__typename === 'TimelineTimelineCursor' && content.cursor_type === 'Bottom') {
          cursor = content.value || null;
        }
        const r = content.itemContent?.tweet_results?.result;
        if (!r) continue;
        const tw = r.tweet || r;
        const id = tw.rest_id || r.rest_id;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const u = tw.core?.user_results?.result;
        const screenName = u?.core?.screen_name || u?.legacy?.screen_name;
        const noteText = tw.note_tweet?.note_tweet_results?.result?.text;
        const details = tw.details || {};
        const legacy = tw.legacy || {};
        const counts = tw.counts || {};
        tweets.push({
          id, author: screenName,
          name: u?.core?.name || u?.legacy?.name,
          url: 'https://x.com/' + (screenName || '_') + '/status/' + id,
          text: noteText || details.full_text || legacy.full_text || '',
          likes: counts.favorite_count ?? legacy.favorite_count,
          retweets: counts.retweet_count ?? legacy.retweet_count,
          in_reply_to: tw.reply_to_results?.rest_id || legacy.in_reply_to_status_id_str || undefined,
          created_at: formatTwitterTime(details.created_at_ms) || legacy.created_at
        });
      }
    }
    return cursor;
  }

  function httpError(page) {
    if (page.status === 0) {
      return {error: 'Network error: 请求 api.x.com 失败（' + (page.networkError || 'connection closed') + '）',
        hint: '检查网络或代理后重试；请求: ' + page.url};
    }
    if (page.status === 404) {
      return {error: 'HTTP 404: x.com 的搜索查询已失效（SearchByRawQuery queryId 过期）',
        hint: '请升级 bb-sites、或在浏览器打开一次 x.com 搜索页后重试；请求: ' + page.url};
    }
    if (page.status === 429) {
      return {error: 'HTTP 429: x.com 搜索被限流', hint: '稍等几分钟再试，或降低 --count'};
    }
    if (page.status === 403) {
      return {error: 'HTTP 403: x.com 拒绝了搜索请求', hint: '检查 x.com 登录态（ct0/auth_token），或稍后重试'};
    }
    return {error: 'HTTP ' + page.status, hint: '请求: ' + page.url};
  }

  let queryId = FALLBACK_QUERY_ID;
  let page = await requestPage(queryId, null);
  if (page.status === 404) {
    // 内置 id 过期：从页面 chunk 里重新发现一次再重试
    const discovered = await findSearchQueryId();
    if (discovered && discovered !== queryId) {
      queryId = discovered;
      page = await requestPage(queryId, null);
    }
  }
  if (!page.json) return httpError(page);
  if (page.json.errors?.length) {
    return {error: 'GraphQL error: ' + page.json.errors[0].message, hint: '请求: ' + page.url};
  }

  let cursor = collect(page.json);
  let prevCursor = null;
  const maxPages = Math.ceil(count / PAGE_SIZE);
  let pages = 1;
  while (tweets.length < count && cursor && cursor !== prevCursor && pages < maxPages) {
    prevCursor = cursor;
    const next = await requestPage(queryId, cursor);
    if (!next.json) break; // 后续页失败就返回已拿到的部分结果
    pages++;
    const before = tweets.length;
    cursor = collect(next.json);
    if (tweets.length === before) break;
  }

  const finalTweets = tweets.slice(0, count);
  return {query: args.query, product, count: finalTweets.length, tweets: finalTweets};
}
