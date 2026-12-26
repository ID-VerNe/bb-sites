// Shared Instagram adapter helpers.
// Auto-loaded by bb-browser site runtime before each instagram/* adapter.

var INSTAGRAM_APP_ID = '936619743392459';

function getInstagramCsrfToken() {
  var match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return match ? match[1] : null;
}

function buildInstagramHeaders(csrfToken, options) {
  var opts = options || {};
  var headers = {};
  if (opts.contentType) {
    headers['Content-Type'] = opts.contentType;
  }
  headers['X-CSRFToken'] = csrfToken;
  headers['X-IG-App-ID'] = opts.appId || INSTAGRAM_APP_ID;
  headers['X-Requested-With'] = 'XMLHttpRequest';
  if (opts.friendlyName) {
    headers['X-FB-Friendly-Name'] = opts.friendlyName;
  }
  if (opts.lsd) {
    headers['X-FB-LSD'] = opts.lsd;
  }
  return headers;
}

function getInstagramAuth(options) {
  var opts = options || {};
  var csrftoken = getInstagramCsrfToken();
  if (!csrftoken) {
    return {
      error: {
        error: 'Not logged in',
        hint: opts.missingCookieHint || '请先在浏览器中登录 Instagram',
        action: 'bb-browser open https://www.instagram.com/accounts/login/'
      }
    };
  }
  return {
    csrftoken: csrftoken,
    headers: buildInstagramHeaders(csrftoken, opts)
  };
}

function resolveInstagramDocId(queryNames, fallbackDocId) {
  var names = Array.isArray(queryNames) ? queryNames : [queryNames];
  var suffixes = ['', '.graphql'];
  for (var i = 0; i < names.length; i++) {
    for (var j = 0; j < suffixes.length; j++) {
      try {
        var mod = require(names[i] + suffixes[j]);
        if (mod && mod.params && mod.params.id) {
          return mod.params.id;
        }
      } catch (e) {}
    }
  }
  return fallbackDocId || null;
}

async function fetchInstagramPolarisGraphQL(csrftoken, queryName, variables, options) {
  var opts = options || {};
  var docId = resolveInstagramDocId(queryName, opts.fallbackDocId);
  if (!docId) {
    return {
      ok: false,
      error: {error: 'Query module not found: ' + queryName, hint: '刷新页面后重试'}
    };
  }

  var body = new URLSearchParams({
    doc_id: docId,
    variables: JSON.stringify(variables),
    fb_api_req_friendly_name: queryName
  });

  var resp = await fetch('/graphql/query', {
    method: 'POST',
    credentials: 'include',
    headers: buildInstagramHeaders(csrftoken, {
      contentType: 'application/x-www-form-urlencoded'
    }),
    body: body.toString()
  });

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      error: {error: 'HTTP ' + resp.status, hint: opts.errorHint || '请求失败，可能需要重新登录'}
    };
  }

  return {ok: true, status: resp.status, docId: docId, data: await resp.json()};
}

function getInstagramRelayTokens() {
  var fbDtsg = null;
  try { fbDtsg = require('DTSGInitialData').token; } catch (e) {}
  if (!fbDtsg) {
    return {
      error: {error: 'No fb_dtsg token', hint: '请刷新页面后重试', action: 'bb-browser refresh'}
    };
  }
  var lsd = null;
  try { lsd = require('LSD').token; } catch (e) {}
  if (!lsd) {
    try { lsd = require('LSDToken').token; } catch (e) {}
  }
  return {fbDtsg: fbDtsg, lsd: lsd};
}

async function fetchInstagramRelayGraphQL(options) {
  var opts = options || {};
  var tokens = opts.tokens || getInstagramRelayTokens();
  if (tokens.error) return {ok: false, error: tokens.error};

  var docId = opts.docId || resolveInstagramDocId(opts.queryNames, opts.fallbackDocId);
  if (!docId) {
    return {
      ok: false,
      error: opts.missingModuleError || {error: 'Query module not loaded', hint: '请刷新页面后重试'}
    };
  }

  var friendlyName = typeof opts.friendlyName === 'function'
    ? opts.friendlyName(docId)
    : opts.friendlyName;

  var body = new URLSearchParams();
  body.append('__d', 'www');
  body.append('__user', '0');
  body.append('__a', '1');
  body.append('__comet_req', '7');
  body.append('fb_dtsg', tokens.fbDtsg);
  if (tokens.lsd) body.append('lsd', tokens.lsd);
  body.append('fb_api_caller_class', 'RelayModern');
  body.append('fb_api_req_friendly_name', friendlyName);
  body.append('server_timestamps', 'true');
  body.append('variables', JSON.stringify(opts.variables));
  body.append('doc_id', docId);

  var headers = buildInstagramHeaders(opts.csrftoken, {
    contentType: 'application/x-www-form-urlencoded',
    appId: opts.appId,
    friendlyName: opts.includeFriendlyNameHeader ? friendlyName : null,
    lsd: tokens.lsd
  });

  var resp = await fetch('/api/graphql', {
    method: 'POST',
    credentials: 'include',
    headers: headers,
    body: body.toString()
  });

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      error: {error: 'HTTP ' + resp.status, hint: opts.errorHint || '请求失败'}
    };
  }

  return {ok: true, status: resp.status, docId: docId, data: await resp.json()};
}

async function fetchInstagramFriendshipList(args, edge) {
  if (!args.user_id) return {error: 'Missing argument: user_id', hint: '请提供用户 pk ID'};
  if (!/^\d+$/.test(String(args.user_id))) return {error: 'Invalid argument: user_id', hint: '用户 pk ID 必须为纯数字'};

  var auth = getInstagramAuth({missingCookieHint: '请先登录 Instagram'});
  if (auth.error) return auth.error;

  var count = parseInt(args.count, 10) || 20;
  var params = new URLSearchParams({count: String(count)});
  var resp = await fetch('/api/v1/friendships/' + encodeURIComponent(args.user_id) + '/' + edge + '/?' + params.toString(), {
    credentials: 'include',
    headers: auth.headers
  });

  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: '用户不存在或为私密账号'};

  var d = await resp.json();
  var users = (d.users || []).map(function(u) {
    return {
      pk: u.pk,
      username: u.username,
      full_name: u.full_name,
      is_verified: u.is_verified || false,
      is_private: u.is_private || false,
      profile_pic_url: u.profile_pic_url || null
    };
  });

  return {
    user_id: args.user_id,
    count: users.length,
    has_more: d.has_more || false,
    next_max_id: d.next_max_id || null,
    users: users
  };
}

async function mutateInstagramFriendship(args, action, options) {
  if (!args.user_id) return {error: 'Missing argument: user_id', hint: '请提供用户 pk ID'};
  if (!/^\d+$/.test(String(args.user_id))) return {error: 'Invalid argument: user_id', hint: '用户 pk ID 必须为纯数字'};

  var auth = getInstagramAuth({
    missingCookieHint: '请先登录 Instagram',
    contentType: 'application/x-www-form-urlencoded'
  });
  if (auth.error) return auth.error;

  var opts = options || {};
  var resp = await fetch('/api/v1/friendships/' + action + '/' + encodeURIComponent(args.user_id) + '/', {
    method: 'POST',
    credentials: 'include',
    headers: auth.headers,
    body: ''
  });

  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: opts.errorHint || '操作失败'};
  var d = await resp.json();
  var res = {
    user_id: args.user_id,
    status: d.status,
    friendship_status: d.friendship_status || null
  };
  if (opts.includeResult) {
    res.result = d.result || null;
  }
  return res;
}
