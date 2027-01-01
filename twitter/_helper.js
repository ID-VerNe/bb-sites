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

function getCachedTwitterQueryId(operationName) {
  try {
    const cache = _twitterGetQueryCache();
    return (cache && cache.queryIds[operationName]) || null;
  } catch {
    return null;
  }
}

function setCachedTwitterQueryId(operationName, queryId) {
  try {
    const cache = _twitterGetQueryCache();
    if (cache && operationName && queryId) {
      cache.queryIds[operationName] = queryId;
    }
  } catch {}
}

function invalidateCachedTwitterQueryId(operationName) {
  try {
    const cache = _twitterGetQueryCache();
    if (!cache) return;
    if (operationName) {
      delete cache.queryIds[operationName];
    } else {
      cache.queryIds = Object.create(null);
    }
  } catch {}
}

async function discoverRelayQueryId(operationName, options) {
  const opts = options || {};
  if (!opts.forceRefresh) {
    const cached = getCachedTwitterQueryId(operationName);
    if (cached) return cached;
  }
  try {
    if (typeof performance === 'undefined' || !performance || typeof performance.getEntriesByType !== 'function') {
      return null;
    }
    const urls = Array.from(new Set(
      performance.getEntriesByType('resource')
        .map(e => e && e.name)
        .filter(u => typeof u === 'string' && /abs\.twimg\.com\/.*\.js(\?|$)/.test(u))
    ));
    const escapedOp = String(operationName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('params:\\{id:`([A-Za-z0-9_-]{10,})`,metadata:\\{[^}]*\\},name:`' + escapedOp + '`');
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
      if (hit) {
        setCachedTwitterQueryId(operationName, hit);
        return hit;
      }
    }
  } catch {}
  return null;
}

async function waitForTwitterElement(selector, timeoutMs, root) {
  const maxWait = timeoutMs === undefined ? 6000 : timeoutMs;
  const existing = document.querySelector(selector);
  if (existing) return existing;
  let observer = null;
  let maxTimer = null;
  let pollTimer = null;
  const clearT = (id) => {
    if (id != null && typeof clearTimeout === 'function') clearTimeout(id);
  };
  try {
    return await new Promise((resolve) => {
      let done = false;
      const finish = (el) => {
        if (done) return;
        done = true;
        resolve(el || null);
      };
      const check = () => {
        if (done) return false;
        const found = document.querySelector(selector);
        if (found) {
          finish(found);
          return true;
        }
        return false;
      };
      maxTimer = setTimeout(() => finish(document.querySelector(selector)), maxWait);
      const target = root || document.body || document.documentElement || null;
      if (typeof MutationObserver === 'function' && target) {
        try {
          observer = new MutationObserver(() => { check(); });
          observer.observe(target, { childList: true, subtree: true });
        } catch {
          observer = null;
        }
      }
      if (check()) return;
      if (!observer) {
        const poll = () => {
          if (done) return;
          if (check()) return;
          pollTimer = setTimeout(poll, 50);
        };
        pollTimer = setTimeout(poll, 50);
      }
    });
  } finally {
    try {
      if (observer) observer.disconnect();
    } catch {}
    clearT(maxTimer);
    clearT(pollTimer);
  }
}

async function waitForTwitterDomSettle(target, options) {
  const opts = options || {};
  const quietMs = opts.quietMs === undefined ? 120 : opts.quietMs;
  const timeoutMs = opts.timeoutMs === undefined ? 500 : opts.timeoutMs;
  const selector = opts.selector || null;
  const characterData = opts.characterData !== false;
  let observer = null;
  let maxTimer = null;
  let quietTimer = null;
  const clearT = (id) => {
    if (id != null && typeof clearTimeout === 'function') clearTimeout(id);
  };
  const hasMatches = () => {
    if (!selector) return true;
    try {
      if (target && typeof target.querySelectorAll === 'function' && target.querySelectorAll(selector).length > 0) {
        return true;
      }
      return document.querySelectorAll(selector).length > 0;
    } catch {
      return false;
    }
  };
  try {
    return await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const scheduleQuiet = () => {
        clearT(quietTimer);
        if (quietMs <= 0) {
          finish();
        } else {
          quietTimer = setTimeout(finish, quietMs);
        }
      };
      maxTimer = setTimeout(finish, timeoutMs);
      if (typeof MutationObserver === 'function' && target) {
        try {
          observer = new MutationObserver(() => {
            if (done) return;
            scheduleQuiet();
          });
          observer.observe(target, { childList: true, subtree: true, characterData });
        } catch {
          observer = null;
        }
      }
      if (hasMatches()) {
        scheduleQuiet();
      }
    });
  } finally {
    try {
      if (observer) observer.disconnect();
    } catch {}
    clearT(maxTimer);
    clearT(quietTimer);
  }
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

const TWITTER_TIMELINE_FEATURES = {
  rweb_video_screen_enabled: false,
  profile_label_improvements_pcf_label_in_post_enabled: true,
  responsive_web_profile_redirect_enabled: false,
  rweb_tipjar_consumption_enabled: false,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  premium_content_api_read_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  tweet_awards_web_tipping_enabled: false,
  content_disclosure_indicator_enabled: true,
  content_disclosure_ai_generated_indicator_enabled: true,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: false,
  responsive_web_enhance_cards_enabled: false
};

const TWITTER_USER_BY_SCREEN_NAME_FEATURES = {
  hidden_profile_subscriptions_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true
};

async function fetchTwitterGraphQL(options) {
  const queryId = options.queryId || findGraphQLQueryId(options.operationName, options.fallbackQueryId);
  const variablesStr = typeof options.variables === 'string'
    ? options.variables
    : JSON.stringify(options.variables);
  const featuresObj = options.features !== undefined ? options.features : TWITTER_TIMELINE_FEATURES;
  const featuresStr = typeof featuresObj === 'string'
    ? featuresObj
    : JSON.stringify(featuresObj);
  let url = '/i/api/graphql/' + queryId + '/' + options.operationName +
    '?variables=' + encodeURIComponent(variablesStr) +
    '&features=' + encodeURIComponent(featuresStr);
  if (options.fieldToggles !== undefined) {
    const fieldTogglesStr = typeof options.fieldToggles === 'string'
      ? options.fieldToggles
      : JSON.stringify(options.fieldToggles);
    url += '&fieldToggles=' + encodeURIComponent(fieldTogglesStr);
  }
  const resp = await fetch(url, {headers: options.headers, credentials: 'include'});
  if (!resp.ok) {
    const err = {error: (options.errorPrefix || '') + 'HTTP ' + resp.status};
    if (options.errorHint !== null) {
      err.hint = options.errorHint || 'queryId may have changed';
    }
    return {ok: false, status: resp.status, error: err};
  }
  return {ok: true, status: resp.status, data: await resp.json()};
}

async function fetchTwitterUserByScreenName(screenName, headers, options) {
  const opts = options || {};
  const res = await fetchTwitterGraphQL({
    operationName: 'UserByScreenName',
    fallbackQueryId: 'pLsOiyHJ1eFwPJlNmLp4Bg',
    variables: {screen_name: screenName, withSafetyModeUserFields: true},
    features: TWITTER_USER_BY_SCREEN_NAME_FEATURES,
    headers,
    errorPrefix: opts.errorPrefix,
    errorHint: opts.errorHint
  });
  if (!res.ok) return res;
  const user = res.data?.data?.user?.result;
  if (!user || (opts.requireRestId && !user.rest_id)) {
    return {ok: false, error: {error: 'User not found', hint: 'Check spelling: @' + screenName}};
  }
  return {ok: true, user, data: res.data};
}

function unwrapTwitterTweet(r, options) {
  if (!r) return null;
  const tw = r.tweet || r;
  const l = tw.legacy || {};
  if (!tw.rest_id) return null;
  const u = tw.core?.user_results?.result;
  const nt = tw.note_tweet?.note_tweet_results?.result?.text;
  const screenName = u?.legacy?.screen_name || u?.core?.screen_name;
  const parsed = {
    id: tw.rest_id,
    author: screenName,
    name: u?.legacy?.name || u?.core?.name,
    url: 'https://x.com/' + (screenName || '_') + '/status/' + tw.rest_id,
    text: nt || l.full_text || '',
    likes: l.favorite_count,
    retweets: l.retweet_count,
    in_reply_to: l.in_reply_to_status_id_str || undefined,
    created_at: l.created_at,
    retweet: null
  };
  if (options && options.includeRetweet) {
    const rt = l.retweeted_status_result?.result;
    if (rt) {
      const rtw = rt.tweet || rt;
      const rl = rtw.legacy || {};
      const ru = rtw.core?.user_results?.result;
      const rnt = rtw.note_tweet?.note_tweet_results?.result?.text;
      parsed.retweet = {
        rt_author: ru?.legacy?.screen_name || ru?.core?.screen_name,
        text: rnt || rl.full_text || '',
        likes: rl.favorite_count,
        retweets: rl.retweet_count
      };
    }
  }
  return parsed;
}

async function fetchTwitterHomeTimeline(args, operationName, fallbackQueryId) {
  const auth = getTwitterAuth();
  if (auth.error) return auth.error;

  const count = Math.min(parseInt(args.count) || 20, 50);
  const res = await fetchTwitterGraphQL({
    operationName,
    fallbackQueryId,
    variables: {
      count,
      includePromotedContent: false,
      latestControlAvailable: true,
      requestContext: 'launch',
      withCommunity: true
    },
    features: TWITTER_TIMELINE_FEATURES,
    headers: auth.headers
  });
  if (!res.ok) return res.error;
  const d = res.data;

  const instructions = d.data?.home?.home_timeline_urt?.instructions || [];
  let tweets = [];

  function extractTweet(itemContent, source) {
    if (!itemContent) return;
    if (itemContent.promotedMetadata) return;

    const parsed = unwrapTwitterTweet(itemContent.tweet_results?.result, {includeRetweet: true});
    if (!parsed) return;

    const socialContext = itemContent.socialContext;
    const src = source || socialContext?.text || null;

    if (parsed.retweet) {
      const tweet = {
        id: parsed.id, type: 'retweet', author: parsed.author,
        url: parsed.url,
        rt_author: parsed.retweet.rt_author, text: parsed.retweet.text,
        likes: parsed.retweet.likes, retweets: parsed.retweet.retweets,
        created_at: parsed.created_at
      };
      if (src) tweet.source = src;
      tweets.push(tweet);
    } else {
      const tweet = {
        id: parsed.id, type: parsed.in_reply_to ? 'reply' : 'tweet',
        author: parsed.author, name: parsed.name,
        url: parsed.url,
        text: parsed.text, likes: parsed.likes, retweets: parsed.retweets,
        in_reply_to: parsed.in_reply_to, created_at: parsed.created_at
      };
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

/**
 * POST a GraphQL mutation (e.g. CreateTweet) to x.com's internal API.
 * Normalizes network errors, non-2xx responses, HTML challenge pages and invalid JSON.
 */
async function postTwitterGraphQLMutation(options) {
  const queryId = options.queryId || findGraphQLQueryId(options.operationName, options.fallbackQueryId);
  const url = '/i/api/graphql/' + encodeURIComponent(queryId) + '/' + encodeURIComponent(options.operationName);
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: options.headers,
      credentials: 'include',
      body: JSON.stringify(options.body)
    });
  } catch (e) {
    return {
      ok: false,
      error: {
        error: 'Network error: ' + ((e && e.message) || String(e)),
        hint: options.networkErrorHint || 'Check network/proxy and retry',
        retrySafe: false,
        ambiguousWrite: true
      }
    };
  }
  if (!resp.ok) {
    let detail = '';
    try { detail = await resp.text(); } catch {}
    const hint = resp.status === 429
      ? 'Rate limited by x.com; wait a moment and retry'
      : (options.errorHint || 'Request failed (HTTP ' + resp.status + '); retry');
    const error = {error: 'HTTP ' + resp.status, hint: hint};
    if (detail) error.detail = String(detail).slice(0, 500);
    return {ok: false, status: resp.status, error: error};
  }
  let text = '';
  try {
    text = await resp.text();
  } catch (e) {
    return {
      ok: false,
      error: {
        error: 'Failed to read response body',
        hint: options.readErrorHint || 'Retry',
        retrySafe: false,
        ambiguousWrite: true
      }
    };
  }
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) {
    return {
      ok: false,
      error: {
        error: 'Empty response body',
        hint: options.readErrorHint || 'Retry',
        retrySafe: false,
        ambiguousWrite: true
      }
    };
  }
  if (trimmed.charAt(0) === '<') {
    return {
      ok: false,
      error: {
        error: 'Unexpected HTML response (possible challenge page)',
        hint: options.challengeHint || 'Open https://x.com in the browser tab, complete any verification, then retry',
        retrySafe: false,
        ambiguousWrite: true
      }
    };
  }
  try {
    return {ok: true, status: resp.status, data: JSON.parse(trimmed)};
  } catch (e) {
    return {
      ok: false,
      error: {
        error: 'Invalid JSON response',
        hint: options.invalidJsonHint || 'Check the x.com timeline before retrying',
        retrySafe: false,
        ambiguousWrite: true
      }
    };
  }
}
