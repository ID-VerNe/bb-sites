/* @meta
{
  "name": "youtube/transcript",
  "description": "获取 YouTube 视频字幕文稿 (Get YouTube video transcript and captions: language, segments, full_text)",
  "domain": "www.youtube.com",
  "args": {
    "lang": {"required": false, "description": "Language code (default: first available, e.g. 'en', 'ja')"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site youtube/transcript"
}
*/

async function(args) {
  const currentUrl = location.href;
  const match = currentUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (!match) return {error: 'Not on a video page', hint: 'Navigate to a YouTube video page first (youtube.com/watch?v=...)'};

  const videoId = match[1];

  // Get available tracks from ytInitialPlayerResponse
  const playerResp = window.ytInitialPlayerResponse;
  const trackList = playerResp?.captions?.playerCaptionsTracklistRenderer;
  const tracks = trackList?.captionTracks || [];
  const availableTracks = tracks.map(t => ({lang: t.languageCode, name: t.name?.simpleText, kind: t.kind}));

  // Find the transcript engagement panel
  const panel = document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]');
  if (!panel) return {
    error: 'No transcript panel found',
    hint: 'This video may not have captions/subtitles available.',
    videoId,
    availableTracks
  };

  // If a specific language is requested, try to select it
  if (args.lang && tracks.length > 1) {
    const langTrack = tracks.find(t => t.languageCode === args.lang);
    if (!langTrack) return {
      error: 'Language "' + args.lang + '" not found',
      hint: 'Available: ' + availableTracks.map(t => t.lang + ' (' + (t.name || t.kind || '') + ')').join(', '),
      videoId
    };
  }

  async function waitForCondition(predicate, timeoutMs, intervalMs = 50) {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const result = predicate();
      if (result) return result;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      await new Promise(r => setTimeout(r, Math.min(intervalMs, remaining)));
    }
  }

  // Expand the transcript panel if hidden
  const wasHidden = panel.getAttribute('visibility') !== 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
  if (wasHidden) {
    panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
    await waitForCondition(
      () => panel.querySelectorAll('ytd-transcript-segment-renderer').length > 0,
      2000,
      50
    );
  }

  // If language selection needed, click the language dropdown
  if (args.lang && tracks.length > 1) {
    const menuBtn = panel.querySelector('yt-sort-filter-sub-menu-renderer button, #menu button');
    if (menuBtn) {
      const getSegmentSnapshot = () => {
        const els = panel.querySelectorAll('ytd-transcript-segment-renderer');
        if (!els.length) return '';
        const first = els[0].textContent || '';
        const last = els[els.length - 1].textContent || '';
        return els.length + '|' + first + '|' + last;
      };
      const prevSnapshot = getSegmentSnapshot();
      menuBtn.click();
      const menuItems = await waitForCondition(() => {
        const items = panel.querySelectorAll('tp-yt-paper-listbox tp-yt-paper-item, yt-dropdown-menu tp-yt-paper-item');
        return items.length > 0 ? items : null;
      }, 500, 50) || [];
      const trackMatch = tracks.find(t => t.languageCode === args.lang);
      for (const item of menuItems) {
        const txt = item.textContent?.trim().toLowerCase() || '';
        if (trackMatch && txt.includes(trackMatch.name?.simpleText?.toLowerCase() || args.lang)) {
          const alreadySelected = item.getAttribute?.('aria-selected') === 'true';
          item.click();
          if (!alreadySelected) {
            await waitForCondition(() => {
              const snap = getSegmentSnapshot();
              return snap && snap !== prevSnapshot;
            }, 2000, 50);
          }
          break;
        }
      }
    }
  }

  // Extract transcript segments from DOM
  const segmentEls = panel.querySelectorAll('ytd-transcript-segment-renderer');

  if (!segmentEls.length) {
    // Restore panel state
    if (wasHidden) panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    return {
      error: 'No transcript segments loaded',
      hint: 'The transcript panel is present but empty. Try refreshing the page.',
      videoId,
      availableTracks
    };
  }

  const segments = Array.from(segmentEls).map(seg => {
    const timeText = seg.querySelector('.segment-timestamp')?.textContent?.trim() || '';
    const text = seg.querySelector('.segment-text')?.textContent?.trim() || '';

    // Parse time string (e.g. "1:23" or "1:02:34") to seconds
    const parts = timeText.split(':').map(Number);
    let startSec = 0;
    if (parts.length === 3) startSec = parts[0] * 3600 + parts[1] * 60 + parts[2];
    else if (parts.length === 2) startSec = parts[0] * 60 + parts[1];
    else if (parts.length === 1) startSec = parts[0];

    return {
      start: startSec,
      startFormatted: timeText,
      text
    };
  }).filter(s => s.text);

  // Restore panel state if we opened it
  if (wasHidden) {
    panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  }

  // Determine language from available info
  let language = tracks[0]?.languageCode || 'unknown';
  let languageName = tracks[0]?.name?.simpleText || '';
  let kind = tracks[0]?.kind || 'manual';
  if (args.lang) {
    const langTrack = tracks.find(t => t.languageCode === args.lang);
    if (langTrack) {
      language = langTrack.languageCode;
      languageName = langTrack.name?.simpleText || '';
      kind = langTrack.kind || 'manual';
    }
  }

  // Build full text version
  const fullText = segments.map(s => s.text).join(' ');

  // Estimate total duration from last segment
  const lastSeg = segments[segments.length - 1];
  const totalDuration = lastSeg ? lastSeg.start + 10 : 0;

  return {
    videoId,
    language,
    languageName,
    kind,
    segmentCount: segments.length,
    totalDuration,
    availableTracks,
    segments,
    fullText: fullText.substring(0, 5000)
  };
}
