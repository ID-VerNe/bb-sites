/* @meta
{
  "name": "youtube/feed",
  "description": "获取 YouTube 首页或订阅视频流 (Get YouTube home or subscriptions feed: title, videoId, channel, views, duration)",
  "domain": "www.youtube.com",
  "strictDomain": true,
  "args": {
    "type": {"required": false, "description": "Feed type: 'home' (default) or 'subscriptions'"},
    "count": {"required": false, "description": "Max videos to return (default: 20)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site youtube/feed subscriptions"
}
*/

async function(args) {
  const feedType = (args.type || 'home').toLowerCase();
  const max = Math.min(parseInt(args.count ?? args.max ?? args.limit) || 20, 50);

  if (feedType !== 'home' && feedType !== 'subscriptions') {
    return {error: 'Invalid feed type', hint: 'Use "home" or "subscriptions"'};
  }

  const cfg = ytGetConfig();
  if (cfg.error) return cfg.error;

  // Helper: build SAPISIDHASH for authenticated requests
  async function buildAuth() {
    const cookies = document.cookie.split(';').map(c => c.trim());
    const sapisidCookie = cookies.find(c => c.startsWith('__Secure-3PAPISID='));
    if (!sapisidCookie) return null;
    const sapisidValue = sapisidCookie.split('=')[1];
    const timestamp = Math.floor(Date.now() / 1000);
    const origin = 'https://www.youtube.com';
    const encoder = new TextEncoder();
    const data = encoder.encode(timestamp + ' ' + sapisidValue + ' ' + origin);
    const hashBuffer = await crypto.subtle.digest('SHA-1', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return 'SAPISIDHASH ' + timestamp + '_' + hashHex;
  }

  // For home feed, try ytInitialData first if on home page
  if (feedType === 'home' && location.pathname === '/') {
    const d = window.ytInitialData;
    if (d) {
      const tabs = d.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
      const richGrid = tabs[0]?.tabRenderer?.content?.richGridRenderer;
      if (richGrid) {
        const videos = [];
        for (const item of (richGrid.contents || [])) {
          if (videos.length >= max) break;
          const lvm = item.richItemRenderer?.content?.lockupViewModel;
          const video = ytExtractLockupVideo(lvm, {includeChannel: true});
          if (video) videos.push(video);
        }
        return {feed: 'home', source: 'page', videoCount: videos.length, videos};
      }
    }
  }

  // Use innertube browse API
  const browseId = feedType === 'subscriptions' ? 'FEsubscriptions' : 'FEwhat_to_watch';
  const authHeader = await buildAuth();
  const extraHeaders = {};
  if (authHeader) {
    extraHeaders['Authorization'] = authHeader;
    extraHeaders['X-Goog-AuthUser'] = '0';
    extraHeaders['X-Origin'] = 'https://www.youtube.com';
  }

  const resp = await ytPostInnertube('browse', {browseId}, cfg, extraHeaders);

  if (!resp.ok) return {error: 'Feed API returned HTTP ' + resp.status};
  const data = await resp.json();

  const tabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  const videos = [];

  for (const tab of tabs) {
    // richGridRenderer (home/subs)
    const richGrid = tab.tabRenderer?.content?.richGridRenderer;
    if (richGrid) {
      for (const item of (richGrid.contents || [])) {
        if (videos.length >= max) break;
        const lvm = item.richItemRenderer?.content?.lockupViewModel;
        const video = ytExtractLockupVideo(lvm, {includeChannel: true});
        if (video) videos.push(video);
      }
    }

    // sectionListRenderer (fallback)
    const sectionList = tab.tabRenderer?.content?.sectionListRenderer;
    if (sectionList && videos.length === 0) {
      for (const section of (sectionList.contents || [])) {
        const items = section.itemSectionRenderer?.contents || [];
        for (const item of items) {
          if (item.backgroundPromoRenderer) {
            return {
              error: 'Not logged in for subscriptions',
              hint: item.backgroundPromoRenderer.bodyText?.runs?.[0]?.text || 'Sign in to see subscriptions'
            };
          }
        }
      }
    }
  }

  if (videos.length === 0 && feedType === 'subscriptions') {
    return {error: 'No subscription videos found', hint: 'You may not be logged in or have no subscriptions'};
  }

  return {
    feed: feedType,
    source: 'api',
    videoCount: videos.length,
    videos
  };
}
