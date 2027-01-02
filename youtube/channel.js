/* @meta
{
  "name": "youtube/channel",
  "description": "获取 YouTube 频道信息及近期视频 (Get YouTube channel info and recent videos: name, subscribers, videos)",
  "domain": "www.youtube.com",
  "strictDomain": true,
  "args": {
    "id": {"required": false, "description": "Channel ID (UCxxxx) or handle (@name). Defaults to current page channel."},
    "count": {"required": false, "description": "Max recent videos to return (default: 10)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site youtube/channel '@programmingwithmosh'"
}
*/

async function(args) {
  const cfg = ytGetConfig();
  if (cfg.error) return cfg.error;

  const max = Math.min(parseInt(args.count ?? args.max ?? args.limit) || 10, 30);
  let browseId = args.id || '';

  // Detect from current page
  if (!browseId) {
    const match = location.href.match(/youtube\.com\/(channel\/|c\/|@)([^/?]+)/);
    if (match) {
      browseId = match[1] === 'channel/' ? match[2] : '@' + match[2].replace(/^@/, '');
    }
  }
  if (!browseId) return {error: 'No channel ID or handle', hint: 'Provide a channel ID (UCxxxx) or handle (@name)'};

  // If it's a handle, need to resolve it
  let resolvedBrowseId = browseId;
  if (browseId.startsWith('@')) {
    const resolveResp = await ytPostInnertube('navigation/resolve_url', {url: 'https://www.youtube.com/@' + encodeURIComponent(browseId.slice(1))}, cfg);
    if (resolveResp.ok) {
      const resolveData = await resolveResp.json();
      resolvedBrowseId = resolveData.endpoint?.browseEndpoint?.browseId || browseId;
    }
  }

  // Fetch channel data
  const resp = await ytPostInnertube('browse', {browseId: resolvedBrowseId}, cfg);

  if (!resp.ok) return {error: 'Channel API returned HTTP ' + resp.status, hint: resp.status === 404 ? 'Channel not found' : 'API error'};
  const data = await resp.json();

  // Channel metadata
  const metadata = data.metadata?.channelMetadataRenderer || {};
  const header = data.header?.pageHeaderRenderer || data.header?.c4TabbedHeaderRenderer || {};

  // Try to get subscriber count from header
  let subscriberCount = '';
  if (header.content?.pageHeaderViewModel?.metadata?.contentMetadataViewModel?.metadataRows) {
    const rows = header.content.pageHeaderViewModel.metadata.contentMetadataViewModel.metadataRows;
    for (const row of rows) {
      for (const part of (row.metadataParts || [])) {
        const text = part.text?.content || '';
        if (text.includes('subscriber')) subscriberCount = text;
      }
    }
  }

  // Get tabs to find Videos tab
  const tabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  const tabNames = tabs.map(t => t.tabRenderer?.title || t.expandableTabRenderer?.title).filter(Boolean);

  // Extract recent videos from the Home or Videos tab
  let recentVideos = [];

  // Try Home tab first
  const homeTab = tabs.find(t => t.tabRenderer?.selected);
  if (homeTab) {
    const sections = homeTab.tabRenderer?.content?.sectionListRenderer?.contents || [];
    for (const section of sections) {
      const shelfItems = section.itemSectionRenderer?.contents || [];
      for (const shelf of shelfItems) {
        const items = shelf.shelfRenderer?.content?.horizontalListRenderer?.items || [];
        for (const item of items) {
          if (recentVideos.length < max) {
            const lockupVideo = ytExtractLockupVideo(item.lockupViewModel);
            if (lockupVideo) recentVideos.push(lockupVideo);
          }
          // Also handle gridVideoRenderer (older format)
          if (item.gridVideoRenderer && recentVideos.length < max) {
            const v = item.gridVideoRenderer;
            recentVideos.push({
              videoId: v.videoId,
              title: v.title?.runs?.[0]?.text || v.title?.simpleText || '',
              duration: v.thumbnailOverlays?.[0]?.thumbnailOverlayTimeStatusRenderer?.text?.simpleText || '',
              viewsAndTime: (v.shortViewCountText?.simpleText || '') + (v.publishedTimeText?.simpleText ? ' | ' + v.publishedTimeText.simpleText : ''),
              url: 'https://www.youtube.com/watch?v=' + v.videoId
            });
          }
        }
      }
    }
  }

  return {
    channelId: metadata.externalId || resolvedBrowseId,
    name: metadata.title || '',
    handle: metadata.vanityChannelUrl?.split('/').pop() || '',
    description: (metadata.description || '').substring(0, 500),
    subscriberCount,
    channelUrl: metadata.channelUrl || 'https://www.youtube.com/channel/' + resolvedBrowseId,
    keywords: metadata.keywords || '',
    isFamilySafe: metadata.isFamilySafe,
    tabs: tabNames,
    recentVideoCount: recentVideos.length,
    recentVideos
  };
}
