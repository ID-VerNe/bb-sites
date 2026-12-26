/* @meta
{
  "name": "weibo/likes",
  "description": "获取微博用户点赞列表 (Get posts liked by a Weibo user: author, text, stats, time)",
  "domain": "weibo.com",
  "args": {
    "uid": {"required": false, "description": "User ID (default: current logged-in user)", "pattern": "^\\d+$"},
    "page": {"required": false, "description": "Page number (default: 1)", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site weibo/likes"
}
*/

async function(args) {
  let uid = args.uid !== undefined && args.uid !== null && args.uid !== ''
    ? String(args.uid).trim()
    : '';
  if (uid) {
    if (!/^\d+$/.test(uid)) return {error: 'Invalid argument: uid must be numeric'};
  } else {
    const app = document.querySelector('#app');
    const store = app?.__vue_app__?.config?.globalProperties?.$store;
    const cfg = store?.state?.config?.config;
    uid = cfg?.uid !== undefined && cfg?.uid !== null ? String(cfg.uid).trim() : '';
    if (!uid) return {error: 'Not logged in', hint: 'Please log in to weibo.com first'};
    if (!/^\d+$/.test(uid)) return {error: 'Invalid uid'};
  }

  const rawPage = args.page !== undefined && args.page !== null && args.page !== ''
    ? String(args.page).trim()
    : '';
  if (rawPage && !/^\d+$/.test(rawPage)) return {error: 'Invalid argument: page must be numeric'};
  const parsedPage = parseInt(rawPage, 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const params = new URLSearchParams({uid, page: String(page)});
  const resp = await fetch('/ajax/statuses/likelist?' + params.toString(), {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'Not logged in?'};
  const data = await resp.json();
  if (!data.ok) return {error: 'API error: ' + (data.msg || 'unknown'), hint: 'Not logged in?'};

  const strip = (html) => (html || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

  const list = (data.data?.list || []).map(s => {
    const item = {
      id: s.idstr || String(s.id),
      mblogid: s.mblogid,
      text: s.text_raw || strip(s.text || ''),
      created_at: s.created_at,
      source: strip(s.source || ''),
      reposts_count: s.reposts_count || 0,
      comments_count: s.comments_count || 0,
      likes_count: s.attitudes_count || 0,
      is_long_text: !!s.isLongText,
      pic_count: s.pic_num || 0,
      user: {
        id: s.user?.id,
        screen_name: s.user?.screen_name,
        verified: s.user?.verified || false
      },
      url: 'https://weibo.com/' + (s.user?.id || '') + '/' + (s.mblogid || '')
    };

    if (s.retweeted_status) {
      const rt = s.retweeted_status;
      item.retweeted = {
        id: rt.idstr || String(rt.id),
        text: rt.text_raw || strip(rt.text || ''),
        user: rt.user?.screen_name || '[deleted]',
        likes_count: rt.attitudes_count || 0
      };
    }

    return item;
  });

  return {
    uid,
    page,
    count: list.length,
    posts: list
  };
}
