// Shared Twitter adapter helpers.
// Auto-loaded by bb-browser site runtime before each twitter/* adapter.

function _twitterGetQueryCache() {
  try {
    if (typeof window === 'undefined' || !window) return null;
    if (!window.__bbTwitterQueryCache || typeof window.__bbTwitterQueryCache !== 'object') {
      window.__bbTwitterQueryCache = {
        webpackRequire: null,
        queryIds: Object.create(null),
        scannedModuleIds: new Set()
      };
    }
    return window.__bbTwitterQueryCache;
  } catch {
    return null;
  }
}

function _twitterGetWebpackRequire() {
  const cache = _twitterGetQueryCache();
  if (cache && cache.webpackRequire) return cache.webpackRequire;
  let __webpack_require__;
  window.webpackChunk_twitter_responsive_web.push(
    [['__bb_h_' + Date.now()], {}, (req) => { __webpack_require__ = req; }]
  );
  if (cache && __webpack_require__) {
    cache.webpackRequire = __webpack_require__;
  }
  return __webpack_require__;
}

function _twitterIndexWebpackModules(req, cache) {
  if (!req || !req.m) return;
  const keys = Object.keys(req.m);
  if (keys.length === cache.scannedModuleIds.size) return;
  const queryFirstRe = /queryId:\s*"([^"]+)"\s*,\s*operationName:\s*"([^"]+)"/g;
  const opFirstRe = /operationName:\s*"([^"]+)"\s*,\s*queryId:\s*"([^"]+)"/g;
  for (let i = 0; i < keys.length; i++) {
    const id = keys[i];
    if (cache.scannedModuleIds.has(id)) continue;
    cache.scannedModuleIds.add(id);
    try {
      const mod = req.m[id];
      if (!mod) continue;
      const src = mod.toString();
      if (!src.includes('queryId') || !src.includes('operationName')) continue;
      let m;
      queryFirstRe.lastIndex = 0;
      while ((m = queryFirstRe.exec(src)) !== null) {
        if (!cache.queryIds[m[2]]) cache.queryIds[m[2]] = m[1];
      }
      opFirstRe.lastIndex = 0;
      while ((m = opFirstRe.exec(src)) !== null) {
        if (!cache.queryIds[m[1]]) cache.queryIds[m[1]] = m[2];
      }
    } catch {}
  }
}

function findGraphQLQueryId(operationName, fallbackQueryId) {
  try {
    const cache = _twitterGetQueryCache();
    if (cache && cache.queryIds[operationName]) {
      return cache.queryIds[operationName];
    }
    const req = _twitterGetWebpackRequire();
    if (!req || !req.m) return fallbackQueryId;
    if (cache) {
      _twitterIndexWebpackModules(req, cache);
      if (cache.queryIds[operationName]) {
        return cache.queryIds[operationName];
      }
      return fallbackQueryId;
    }
    const op = operationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
      new RegExp('queryId:\\s*"([^"]+)"\\s*,\\s*operationName:\\s*"' + op + '"'),
      new RegExp('operationName:\\s*"' + op + '"\\s*,\\s*queryId:\\s*"([^"]+)"')
    ];
    for (const id of Object.keys(req.m)) {
      try {
        const src = req.m[id].toString();
        if (!src.includes(operationName)) continue;
        for (const pattern of patterns) {
          const m = src.match(pattern);
          if (m) return m[1];
        }
      } catch {}
    }
  } catch {}
  return fallbackQueryId;
}

function invalidateGraphQLQueryId(operationName) {
  try {
    const cache = _twitterGetQueryCache();
    if (!cache) return;
    if (operationName) {
      delete cache.queryIds[operationName];
    } else {
      cache.queryIds = Object.create(null);
      cache.scannedModuleIds.clear();
    }
    const req = _twitterGetWebpackRequire();
    if (req && req.m) {
      _twitterIndexWebpackModules(req, cache);
    }
  } catch {}
}

function getTwitterCt0() {
  return document.cookie.split(';').map(c => c.trim()).find(c => c.startsWith('ct0='))?.split('=')[1];
}

function buildTwitterHeaders(ct0, extraHeaders) {
  const bearer = decodeURIComponent('AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA');
  const headers = {
    'Authorization': 'Bearer ' + bearer,
    'X-Csrf-Token': ct0,
    'X-Twitter-Auth-Type': 'OAuth2Session',
    'X-Twitter-Active-User': 'yes'
  };
  if (extraHeaders) Object.assign(headers, extraHeaders);
  return headers;
}

function getTwitterAuth(options) {
  const opts = options || {};
  const ct0 = getTwitterCt0();
  if (!ct0) {
    return {
      error: {
        error: 'No ct0 cookie',
        hint: opts.missingCookieHint || 'Please log in to https://x.com first.'
      }
    };
  }
  const auth = {ct0};
  if (opts.includeHeaders !== false) {
    auth.headers = buildTwitterHeaders(ct0, opts.extraHeaders);
  }
  return auth;
}

async function fetchTwitterHomeTimeline(args, operationName, fallbackQueryId) {
  const auth = getTwitterAuth();
  if (auth.error) return auth.error;
  const _h = auth.headers;

  const count = Math.min(parseInt(args.count) || 20, 50);
  const variables = JSON.stringify({
    count,
    includePromotedContent: false,
    latestControlAvailable: true,
    requestContext: 'launch',
    withCommunity: true
  });
  const features = JSON.stringify({
    rweb_video_screen_enabled: false, profile_label_improvements_pcf_label_in_post_enabled: true,
    responsive_web_profile_redirect_enabled: false, rweb_tipjar_consumption_enabled: false,
    verified_phone_label_enabled: false, creator_subscriptions_tweet_preview_api_enabled: true,
    responsive_web_graphql_timeline_navigation_enabled: true,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    premium_content_api_read_enabled: false, communities_web_enable_tweet_community_results_fetch: true,
    c9s_tweet_anatomy_moderator_badge_enabled: true,
    articles_preview_enabled: true, responsive_web_edit_tweet_api_enabled: true,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    view_counts_everywhere_api_enabled: true, longform_notetweets_consumption_enabled: true,
    responsive_web_twitter_article_tweet_consumption_enabled: true,
    tweet_awards_web_tipping_enabled: false,
    content_disclosure_indicator_enabled: true, content_disclosure_ai_generated_indicator_enabled: true,
    freedom_of_speech_not_reach_fetch_enabled: true, standardized_nudges_misinfo: true,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
    longform_notetweets_rich_text_read_enabled: true, longform_notetweets_inline_media_enabled: false,
    responsive_web_enhance_cards_enabled: false
  });

  const queryId = findGraphQLQueryId(operationName, fallbackQueryId);
  const url = '/i/api/graphql/' + queryId + '/' + operationName + '?variables=' + encodeURIComponent(variables) + '&features=' + encodeURIComponent(features);
  const resp = await fetch(url, {headers: _h, credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'queryId may have changed'};
  const d = await resp.json();

  const instructions = d.data?.home?.home_timeline_urt?.instructions || [];
  let tweets = [];

  function extractTweet(itemContent, source) {
    if (!itemContent) return;
    if (itemContent.promotedMetadata) return;

    const r = itemContent.tweet_results?.result;
    if (!r) return;
    const tw = r.tweet || r;
    const l = tw.legacy || {};
    if (!tw.rest_id) return;
    const u = tw.core?.user_results?.result;
    const nt = tw.note_tweet?.note_tweet_results?.result?.text;
    const screenName = u?.legacy?.screen_name || u?.core?.screen_name;

    const socialContext = itemContent.socialContext;
    const src = source || socialContext?.text || null;

    const rt = l.retweeted_status_result?.result;
    if (rt) {
      const rtw = rt.tweet || rt; const rl = rtw.legacy || {};
      const ru = rtw.core?.user_results?.result;
      const rnt = rtw.note_tweet?.note_tweet_results?.result?.text;
      const tweet = {id: tw.rest_id, type: 'retweet', author: screenName,
        url: 'https://x.com/' + (screenName || '_') + '/status/' + tw.rest_id,
        rt_author: ru?.legacy?.screen_name || ru?.core?.screen_name, text: rnt || rl.full_text || '',
        likes: rl.favorite_count, retweets: rl.retweet_count, created_at: l.created_at};
      if (src) tweet.source = src;
      tweets.push(tweet);
    } else {
      const tweet = {id: tw.rest_id, type: l.in_reply_to_status_id_str ? 'reply' : 'tweet', author: screenName,
        name: u?.legacy?.name || u?.core?.name,
        url: 'https://x.com/' + (screenName || '_') + '/status/' + tw.rest_id,
        text: nt || l.full_text || '', likes: l.favorite_count, retweets: l.retweet_count,
        in_reply_to: l.in_reply_to_status_id_str || undefined, created_at: l.created_at};
      if (src) tweet.source = src;
      tweets.push(tweet);
    }
  }

  for (const inst of instructions) {
    for (const entry of (inst.entries || [])) {
      const content = entry.content;

      // Handle conversation modules (items array)
      if (content?.items) {
        for (const item of content.items) {
          extractTweet(item.item?.itemContent, null);
        }
        continue;
      }

      // Handle single tweets
      extractTweet(content?.itemContent, null);
    }
  }

  return {count: tweets.length, tweets};
}
