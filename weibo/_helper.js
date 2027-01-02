// Shared helpers for weibo/* adapters.
// Auto-loaded by bb-browser site runtime before each weibo/* adapter.

function weiboStripHtml(html) {
  return (html || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

function weiboGetVuexConfig() {
  const app = document.querySelector('#app')?.__vue_app__;
  const store = app?.config?.globalProperties?.$store;
  return store?.state?.config?.config || null;
}

async function weiboFetchAjax(url, options) {
  const opts = options || {};
  const resp = await fetch(url, { credentials: 'include' });
  if (!resp.ok) {
    const hint = resp.status === 404 && opts.notFoundHint
      ? opts.notFoundHint
      : (opts.httpHint || 'Not logged in?');
    return { ok: false, error: { error: 'HTTP ' + resp.status, hint } };
  }
  const data = await resp.json();
  if (opts.checkOk === false) {
    return { ok: true, data };
  }
  const isOk = typeof opts.isOk === 'function' ? opts.isOk(data) : !!data.ok;
  if (!isOk) {
    const errMsg = typeof opts.apiError === 'function'
      ? opts.apiError(data)
      : (opts.apiError || ('API error: ' + (data.msg || 'unknown')));
    const hint = opts.apiHint !== undefined ? opts.apiHint : 'Not logged in?';
    return { ok: false, error: { error: errMsg, hint } };
  }
  return { ok: true, data };
}

function weiboMapStatus(s, options) {
  const opts = options || {};
  const includeUser = opts.includeUser !== false;
  const item = {
    id: s.idstr || String(s.id),
    mblogid: s.mblogid,
    text: opts.text !== undefined ? opts.text : (s.text_raw || weiboStripHtml(s.text || '')),
    created_at: s.created_at,
    source: weiboStripHtml(s.source || ''),
    reposts_count: s.reposts_count || 0,
    comments_count: s.comments_count || 0,
    likes_count: s.attitudes_count || 0,
    is_long_text: !!s.isLongText,
    pic_count: s.pic_num || 0
  };

  if (opts.includePics) {
    item.pics = (s.pic_ids || []).map(pid => {
      const info = s.pic_infos?.[pid];
      return info?.large?.url || info?.original?.url || null;
    }).filter(Boolean);
  }

  if (includeUser) {
    if (opts.extendedUser) {
      item.user = {
        id: s.user?.id,
        screen_name: s.user?.screen_name,
        verified: s.user?.verified || false,
        verified_reason: s.user?.verified_reason || '',
        followers_count: s.user?.followers_count
      };
    } else {
      item.user = {
        id: s.user?.id,
        screen_name: s.user?.screen_name,
        verified: s.user?.verified || false
      };
    }
  }

  item.url = opts.urlUid !== undefined
    ? 'https://weibo.com/' + encodeURIComponent(opts.urlUid) + '/' + encodeURIComponent(s.mblogid || '')
    : 'https://weibo.com/' + (s.user?.id || '') + '/' + (s.mblogid || '');

  if (s.retweeted_status) {
    const rt = s.retweeted_status;
    const rtText = rt.text_raw || weiboStripHtml(rt.text || '');
    const variant = opts.retweetVariant || 'likes';
    if (variant === 'full') {
      item.retweeted = {
        id: rt.idstr || String(rt.id),
        mblogid: rt.mblogid,
        text: rtText,
        user: {
          id: rt.user?.id,
          screen_name: rt.user?.screen_name || '[deleted]'
        },
        reposts_count: rt.reposts_count || 0,
        comments_count: rt.comments_count || 0,
        likes_count: rt.attitudes_count || 0,
        url: 'https://weibo.com/' + (rt.user?.id || '') + '/' + (rt.mblogid || '')
      };
    } else if (variant === 'counts') {
      item.retweeted = {
        id: rt.idstr || String(rt.id),
        text: rtText,
        user: rt.user?.screen_name || '[deleted]',
        reposts_count: rt.reposts_count || 0,
        comments_count: rt.comments_count || 0,
        likes_count: rt.attitudes_count || 0
      };
    } else if (variant === 'basic') {
      item.retweeted = {
        id: rt.idstr || String(rt.id),
        text: rtText,
        user: rt.user?.screen_name || '[deleted]'
      };
    } else {
      item.retweeted = {
        id: rt.idstr || String(rt.id),
        text: rtText,
        user: rt.user?.screen_name || '[deleted]',
        likes_count: rt.attitudes_count || 0
      };
    }
  }

  return item;
}

function weiboMapUserProfile(u, detailData, extra) {
  const d = detailData || {};
  const profile = {
    id: u.id,
    screen_name: u.screen_name,
    description: u.description || d.description || '',
    location: u.location || '',
    gender: u.gender === 'm' ? 'male' : u.gender === 'f' ? 'female' : 'unknown',
    followers_count: u.followers_count,
    following_count: u.friends_count,
    statuses_count: u.statuses_count,
    verified: u.verified || false,
    domain: u.domain || '',
    url: u.url || '',
    avatar: u.avatar_hd || u.avatar_large || '',
    profile_url: 'https://weibo.com' + (u.profile_url || '/u/' + u.id),
    birthday: d.birthday || '',
    created_at: d.created_at || '',
    ip_location: d.ip_location || '',
    company: d.company || '',
    credit: d.sunshine_credit?.level || ''
  };
  return extra ? Object.assign(profile, extra) : profile;
}
