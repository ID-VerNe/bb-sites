// Shared helpers for m_weibo/* adapters.
// Auto-loaded by bb-browser site runtime before each m_weibo/* adapter.

function mweiboStripHtml(html) {
  return (html || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

async function mweiboFetchJson(url, options) {
  const opts = options || {};
  const resp = await fetch(url, {
    credentials: 'include',
    headers: {
      'MWeibo-Pwa': '1',
      'X-Requested-With': 'XMLHttpRequest'
    }
  });
  if (!resp.ok) {
    const err = {
      error: typeof opts.httpError === 'function'
        ? opts.httpError(resp.status)
        : (opts.httpError || ('HTTP ' + resp.status))
    };
    if (opts.httpHint) err.hint = opts.httpHint;
    return { ok: false, error: err };
  }
  const data = await resp.json();
  const isOk = typeof opts.isOk === 'function' ? opts.isOk(data) : !!data.ok;
  if (!isOk) {
    const err = {
      error: typeof opts.apiError === 'function'
        ? opts.apiError(data)
        : (opts.apiError || ('API error: ' + (data.msg || 'unknown')))
    };
    if (opts.apiHint) err.hint = opts.apiHint;
    return { ok: false, error: err };
  }
  return { ok: true, data };
}

function mweiboMapPost(s, options) {
  const opts = options || {};
  const item = {
    id: s.id,
    mblogid: s.mblogid,
    text: mweiboStripHtml(s.text || '')
  };
  if (opts.includeUser !== false) {
    item.user = s.user?.screen_name || '[unknown]';
    item.uid = s.user?.id;
  }
  item.created_at = s.created_at;
  item.source = mweiboStripHtml(s.source || '');
  item.reposts_count = s.reposts_count || 0;
  item.comments_count = s.comments_count || 0;
  item.likes_count = s.attitudes_count || 0;
  item.pic_count = s.pic_num || 0;
  item.url = 'https://m.weibo.cn/status/' + (s.id || '');

  if (opts.includeRetweet && s.retweeted_status) {
    const rt = s.retweeted_status;
    item.retweeted = {
      id: rt.id,
      text: mweiboStripHtml(rt.text || ''),
      user: rt.user?.screen_name || '[deleted]'
    };
  }
  return item;
}

function mweiboMapUserProfile(u, extra) {
  const profile = {
    id: u.id,
    screen_name: u.screen_name,
    description: u.description || '',
    gender: u.gender === 'm' ? 'male' : u.gender === 'f' ? 'female' : 'unknown',
    followers_count: u.followers_count,
    following_count: u.follow_count,
    statuses_count: u.statuses_count,
    verified: u.verified || false,
    verified_reason: u.verified_reason || '',
    avatar: u.avatar_hd || u.profile_image_url || '',
    profile_url: 'https://m.weibo.cn/u/' + u.id
  };
  return extra ? Object.assign(profile, extra) : profile;
}
