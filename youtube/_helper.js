// Shared helpers for youtube/* adapters.
// Auto-loaded by bb-browser site runtime before each youtube/* adapter.

function ytGetConfig() {
  const cfg = window.ytcfg?.data_ || {};
  const apiKey = cfg.INNERTUBE_API_KEY;
  const context = cfg.INNERTUBE_CONTEXT;
  if (!apiKey || !context) {
    return { error: { error: 'YouTube config not found', hint: 'Make sure you are on youtube.com' } };
  }
  return { apiKey, context };
}

async function ytPostInnertube(endpoint, payload, cfg, extraHeaders) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, extraHeaders || {});
  return await fetch('/youtubei/v1/' + endpoint + '?key=' + cfg.apiKey + '&prettyPrint=false', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(Object.assign({ context: cfg.context }, payload || {}))
  });
}

function ytExtractVideoId(url, explicitId) {
  if (explicitId) return explicitId;
  const match = String(url || '').match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

function ytExtractDurationBadge(lvm) {
  let duration = '';
  const overlays = lvm?.contentImage?.thumbnailViewModel?.overlays || [];
  for (const ov of overlays) {
    for (const b of (ov.thumbnailBottomOverlayViewModel?.badges || [])) {
      if (b.thumbnailBadgeViewModel?.text) duration = b.thumbnailBadgeViewModel.text;
    }
  }
  return duration;
}

function ytExtractLockupVideo(lvm, options) {
  if (!lvm || lvm.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
  const includeChannel = !!(options && options.includeChannel);
  const meta = lvm.metadata?.lockupMetadataViewModel;
  const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
  const duration = ytExtractDurationBadge(lvm);

  if (includeChannel) {
    let channel = '';
    let viewsAndTime = '';
    if (rows[0]?.metadataParts?.[0]) channel = rows[0].metadataParts[0].text?.content || '';
    if (rows[1]?.metadataParts) {
      viewsAndTime = rows[1].metadataParts.map(p => p.text?.content).filter(Boolean).join(' | ');
    }
    if (!viewsAndTime && rows[0]?.metadataParts?.length > 1) {
      viewsAndTime = rows[0].metadataParts.slice(1).map(p => p.text?.content).filter(Boolean).join(' | ');
    }
    return {
      videoId: lvm.contentId,
      title: meta?.title?.content || '',
      channel,
      duration,
      viewsAndTime,
      url: 'https://www.youtube.com/watch?v=' + lvm.contentId
    };
  }

  const viewsAndTime = (rows[0]?.metadataParts || []).map(p => p.text?.content).filter(Boolean).join(' | ');
  return {
    videoId: lvm.contentId,
    title: meta?.title?.content || '',
    duration,
    viewsAndTime,
    url: 'https://www.youtube.com/watch?v=' + lvm.contentId
  };
}

function ytExtractCommentToken(watchNextData) {
  const results = watchNextData?.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
  const commentSection = results.find(i => i.itemSectionRenderer?.targetId === 'comments-section');
  return commentSection?.itemSectionRenderer?.contents?.[0]?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token || null;
}

function ytExtractLikeCount(primaryInfo) {
  let likeCount = '';
  const menuRenderer = primaryInfo?.videoActions?.menuRenderer;
  if (menuRenderer?.topLevelButtons) {
    for (const btn of menuRenderer.topLevelButtons) {
      const seg = btn.segmentedLikeDislikeButtonViewModel;
      if (seg) {
        likeCount = seg.likeButtonViewModel?.likeButtonViewModel?.toggleButtonViewModel?.toggleButtonViewModel?.defaultButtonViewModel?.buttonViewModel?.title || '';
      }
    }
  }
  return likeCount;
}
