/* @meta
{
  "name": "sohu/user_posts",
  "description": "获取搜狐号用户近期文章列表 (Get Sohu user recent articles list: title, url, time, views)",
  "domain": "mp.sohu.com",
  "args": {
    "xpt": {"required": true, "description": "用户 xpt 标识（从 URL ?xpt= 参数中提取）"},
    "days": {"required": false, "description": "获取最近 N 天内的文章（默认 90）"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site sohu/user_posts MzEwNzhiYTEtYTZjNy00ZjMxLTk4YTUtMmQzYzNlODc0NjA4"
}
*/

async function(args) {
  // 兼容完整 URL 或纯 xpt：bb-browser site sohu/user_posts <url_or_xpt>
  const raw = args.xpt || '';
  const xptFromUrl = raw.match(/[?&]xpt=([^&]+)/)?.[1];
  args.xpt = xptFromUrl ? decodeURIComponent(xptFromUrl) : raw;
  if (!args.xpt) return {error: 'Missing argument: xpt'};
  const days = parseInt(args.days) || 90;

  function isElementHidden(el) {
    if (!el) return true;
    if (el.hidden) return true;
    const style = el.style;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return true;
    return false;
  }

  function hasEndOfFeedMarker(cards) {
    const candidates = [];
    const lastCard = cards.length > 0 ? cards[cards.length - 1] : null;
    if (lastCard) {
      let sib = lastCard.nextElementSibling;
      while (sib) {
        candidates.push(sib);
        sib = sib.nextElementSibling;
      }
      const parent = lastCard.parentElement;
      if (parent && parent.nextElementSibling) {
        candidates.push(parent.nextElementSibling);
      }
    }
    for (const el of candidates) {
      if (!isElementHidden(el) && (el.textContent || '').includes('暂无更多内容')) {
        return true;
      }
    }
    const footers = document.querySelectorAll('.feed-footer, .no-more, .load-more, .loading-more, .list-footer, .empty-tip');
    for (const el of footers) {
      if (!isElementHidden(el) && (el.textContent || '').includes('暂无更多内容')) {
        return true;
      }
    }
    return false;
  }

  async function waitForDomChange(target, predicate, timeoutMs, quietMs) {
    if (predicate() && (!quietMs || quietMs <= 0)) return true;
    let observer = null;
    let maxTimer = null;
    let quietTimer = null;
    let pollTimer = null;
    const clearT = (id) => {
      if (id != null && typeof clearTimeout === 'function') clearTimeout(id);
    };
    try {
      return await new Promise((resolve) => {
        let done = false;
        const finish = (matched) => {
          if (done) return;
          done = true;
          resolve(matched);
        };
        const scheduleQuiet = () => {
          clearT(quietTimer);
          if (!quietMs || quietMs <= 0) {
            finish(true);
          } else {
            quietTimer = setTimeout(() => finish(true), quietMs);
          }
        };
        const check = () => {
          if (done) return;
          if (predicate()) {
            scheduleQuiet();
          }
        };
        maxTimer = setTimeout(() => finish(Boolean(predicate())), timeoutMs);
        if (typeof MutationObserver === 'function' && target) {
          try {
            observer = new MutationObserver(() => {
              if (done) return;
              if (quietTimer != null) {
                scheduleQuiet();
              } else {
                check();
              }
            });
            observer.observe(target, { childList: true, subtree: true });
          } catch {
            observer = null;
          }
        }
        if (predicate()) {
          scheduleQuiet();
          return;
        }
        if (!observer) {
          const poll = () => {
            if (done) return;
            if (predicate()) {
              scheduleQuiet();
              return;
            }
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
      clearT(quietTimer);
      clearT(pollTimer);
    }
  }

  // 等待页面稳定（有文章卡片或已到底部标记时立即继续，最多等待 2500ms），读取当前页面实际 xpt
  const rootTarget = document.body || document.documentElement || null;
  await waitForDomChange(
    rootTarget,
    () => {
      const initialCards = document.querySelectorAll('.TPLImageTextFeedItem');
      return initialCards.length > 0 || hasEndOfFeedMarker(initialCards);
    },
    2500,
    0
  );
  const currentXpt = new URLSearchParams(location.search).get('xpt');
  // 使用当前页面的实际 xpt（collect.js 已通过 bbOpen 确保页面正确）
  // 单独命令行调用时，请先执行 bb-browser open <url> 再执行此命令
  const effectiveXpt = currentXpt || args.xpt;

  // 解析时间文本 → "YYYY-MM-DD"
  function parseDate(text) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const pad = n => String(n).padStart(2, '0');
    const fmt = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
    if (!text) return null;
    if (text.includes('小时前') || text.includes('分钟前') || text.includes('刚刚')) {
      return fmt(today);
    }
    if (text.includes('昨天')) {
      const d = new Date(today); d.setDate(d.getDate() - 1);
      return fmt(d);
    }
    if (text.includes('前天')) {
      const d = new Date(today); d.setDate(d.getDate() - 2);
      return fmt(d);
    }
    const nDays = text.match(/(\d+)天前/);
    if (nDays) {
      const d = new Date(today); d.setDate(d.getDate() - parseInt(nDays[1]));
      return fmt(d);
    }
    const m = text.match(/(\d{4})\.(\d{2})\.(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return null;
  }

  // 计算截止日期字符串（YYYY-MM-DD）
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const pad = n => String(n).padStart(2, '0');
  const cutoffStr = `${cutoff.getFullYear()}-${pad(cutoff.getMonth()+1)}-${pad(cutoff.getDate())}`;

  // 滚动循环：增量解析文章直到停止条件（避免 O(N^2) 重复扫描与 innerText 回流）
  const MAX_SCROLL_STEPS = 200;
  const seenIds = new Set();
  const articles = [];
  let processedIndex = 0;
  let reachedEnd = false;
  let noNewCount = 0;

  for (let step = 0; step < MAX_SCROLL_STEPS; step++) {
    const prevSize = seenIds.size;
    let hitCutoff = false;

    const cards = document.querySelectorAll('.TPLImageTextFeedItem');
    if (cards.length < processedIndex) {
      processedIndex = 0;
    }

    for (let i = processedIndex; i < cards.length; i++) {
      const card = cards[i];
      const a = card.querySelector('a[href*="sohu.com/a/"]');
      if (!a) continue;
      const match = a.href.match(/sohu\.com\/a\/(\d+)_(\d+)/);
      if (!match || seenIds.has(match[1])) continue;

      const extraItems = [...(card.querySelector('.extra-info-list')?.querySelectorAll('.extra-info-item') || [])]
        .map(el => el.textContent.trim());
      const publishedAt = parseDate(extraItems[0] || '');

      if (publishedAt && publishedAt < cutoffStr) { hitCutoff = true; break; }
      seenIds.add(match[1]);

      const title = (card.querySelector('.item-text-content-title')?.textContent || '')
        .replace(/\s+/g, ' ').trim().slice(0, 100);
      const img = a.querySelector('img');
      const cover = (img?.src || img?.dataset?.src || '').replace(/^\/\//, 'https://');
      const reads = parseInt(extraItems[1]) || 0;
      const comments = parseInt(extraItems[2]) || 0;

      articles.push({
        id: match[1],
        title,
        url: 'https://www.sohu.com/a/' + match[1] + '_' + match[2],
        cover,
        published_at: publishedAt,
        reads,
        comments,
      });
    }

    processedIndex = cards.length;

    if (hitCutoff) break;
    if (hasEndOfFeedMarker(cards)) { reachedEnd = true; break; }

    if (seenIds.size === prevSize) {
      noNewCount++;
      if (noNewCount >= 2) { reachedEnd = true; break; }
    } else {
      noNewCount = 0;
    }

    if (step + 1 < MAX_SCROLL_STEPS) {
      const beforeCardCount = cards.length;
      const scrollTarget = document.body || (cards.length > 0 ? cards[cards.length - 1].parentElement : null) || document.documentElement || null;
      window.scrollBy(0, 3000);
      await waitForDomChange(
        scrollTarget,
        () => {
          const nextCards = document.querySelectorAll('.TPLImageTextFeedItem');
          return nextCards.length !== beforeCardCount || hasEndOfFeedMarker(nextCards);
        },
        1500,
        100
      );
    }
  }

  return {
    xpt: effectiveXpt,
    days,
    reached_end: reachedEnd,
    count: articles.length,
    articles,
  };
}
