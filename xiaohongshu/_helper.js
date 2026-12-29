// Shared Xiaohongshu adapter helpers.
// Auto-loaded by bb-browser site runtime before each xiaohongshu/* adapter.

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function getApp() { return document.querySelector("#app")?.__vue_app__ || null; }
function getGlobals() { return getApp()?.config?.globalProperties || null; }
function getPinia() { return getGlobals()?.$pinia || null; }
function getRouter() { return getGlobals()?.$router || null; }
function getStore(name) { return getPinia()?._s?.get(name) || null; }
function toPlain(value) { try { return JSON.parse(JSON.stringify(value)); } catch { return value ?? null; } }

async function waitFor(predicate, timeoutMs = 8000, intervalMs = 50) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await predicate();
      if (result) return result;
    } catch {}
    await sleep(intervalMs);
  }
  return null;
}

async function waitForStoreReady(predicate, timeoutMs = 5000, intervalMs = 50) {
  try {
    const immediate = await predicate();
    if (immediate) return immediate;
  } catch {}
  if (timeoutMs <= 0) return null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
    try {
      const result = await predicate();
      if (result) return result;
    } catch {}
  }
  return null;
}

function createResponseCapture(urlPattern, validator) {
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origFetch = globalThis.fetch;
  let captured = null;
  let restored = false;
  let resolvePromise;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });

  function matchesUrl(url) {
    if (!url) return false;
    const str = String(url);
    if (typeof urlPattern === "string") return str.includes(urlPattern);
    if (urlPattern instanceof RegExp) return urlPattern.test(str);
    if (typeof urlPattern === "function") return Boolean(urlPattern(str));
    return false;
  }

  function tryAccept(parsed) {
    if (captured) return;
    if (validator && !validator(parsed)) return;
    captured = parsed;
    resolvePromise(parsed);
  }

  XMLHttpRequest.prototype.open = function(method, url) {
    this.__bbUrl = url;
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function(body) {
    if (matchesUrl(this.__bbUrl)) {
      const request = this;
      const orig = request.onreadystatechange;
      request.onreadystatechange = function() {
        if (request.readyState === 4 && !captured) {
          try {
            tryAccept(JSON.parse(request.responseText));
          } catch {}
        }
        if (orig) return orig.apply(this, arguments);
      };
    }
    return origSend.apply(this, arguments);
  };

  globalThis.fetch = async function(resource, init) {
    const response = await origFetch.apply(this, arguments);
    try {
      const url = typeof resource === "string" ? resource : resource?.url;
      if (!captured && matchesUrl(url)) {
        const parsed = await response.clone().json();
        tryAccept(parsed);
      }
    } catch {}
    return response;
  };

  function restore() {
    if (restored) return;
    restored = true;
    XMLHttpRequest.prototype.open = origOpen;
    XMLHttpRequest.prototype.send = origSend;
    globalThis.fetch = origFetch;
  }

  return {
    promise,
    getValue: () => captured,
    restore
  };
}

function withTimeout(promise, timeoutMs, message) {
  let timerId;
  const timeout = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timerId));
}

function normalizeUser(user) {
  if (!user || typeof user !== "object") return null;
  const nickname = user.nickname ?? user.name ?? user.nickName ?? null;
  const userId = user.userId ?? user.user_id ?? user.userid ?? user.id ?? null;
  const redId = user.redId ?? user.red_id ?? user.redid ?? null;
  const desc = user.desc ?? user.description ?? null;
  const gender = user.gender ?? null;
  if (!nickname && !userId && !redId) return null;
  return {
    nickname,
    red_id: redId,
    desc,
    gender,
    userid: userId,
    url: userId ? `https://www.xiaohongshu.com/user/profile/${userId}` : null
  };
}

function mapNoteCardItem(item) {
  const card = item?.noteCard || item?.note_card || item;
  if (!card || typeof card !== "object") return null;
  const noteId = item?.id ?? card.noteId ?? card.note_id ?? null;
  const xsecToken = item?.xsecToken ?? item?.xsec_token ?? card.xsecToken ?? card.xsec_token ?? null;
  const user = card.user || {};
  if (!noteId || !/^[a-f0-9]+$/i.test(String(noteId))) return null;
  return {
    id: noteId,
    note_id: noteId,
    xsec_token: xsecToken,
    title: card.displayTitle ?? card.display_title ?? card.title ?? null,
    type: card.type ?? null,
    url: xsecToken
      ? `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=${encodeURIComponent(xsecToken)}&xsec_source=`
      : `https://www.xiaohongshu.com/explore/${noteId}`,
    author: user.nickname ?? user.nickName ?? null,
    author_id: user.userId ?? user.user_id ?? null,
    likes: card.interactInfo?.likedCount ?? card.interact_info?.liked_count ?? null,
    cover: card.cover?.urlDefault ?? card.cover?.urlPre ?? card.cover?.url ?? card.imageList?.[0]?.urlDefault ?? null,
    time: card.lastUpdateTime ?? card.last_update_time ?? card.time ?? null
  };
}

function flattenNoteGroups(groups) {
  const result = [];
  if (!Array.isArray(groups)) return result;
  for (const group of groups) {
    if (Array.isArray(group)) result.push(...group);
    else if (group) result.push(group);
  }
  return result;
}

const NOTE_ID_RE = /^[a-z0-9]+$/i;
const NOTE_PATH_RE = /^\/(?:explore|search_result)\/([a-z0-9]+)\/?$/i;
const ALLOWED_XHS_HOSTS = new Set(["www.xiaohongshu.com", "xiaohongshu.com"]);

function isValidNoteId(noteId) {
  return typeof noteId === "string" && NOTE_ID_RE.test(noteId);
}

function extractBalancedJsonObject(text, startIndex) {
  if (text[startIndex] !== "{") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(startIndex, i + 1);
    }
  }
  return null;
}

function replaceUndefinedTokens(jsonLike) {
  let out = "";
  let inString = false;
  let escaped = false;
  const isIdentChar = (ch) => ch !== undefined && /[A-Za-z0-9_$]/.test(ch);
  for (let i = 0; i < jsonLike.length; ) {
    const ch = jsonLike[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (
      jsonLike.startsWith("undefined", i) &&
      !isIdentChar(jsonLike[i - 1]) &&
      !isIdentChar(jsonLike[i + 9])
    ) {
      out += "null";
      i += 9;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function parseInitialState(html) {
  const doc = new DOMParser().parseFromString(String(html ?? ""), "text/html");
  const scripts = doc?.querySelectorAll ? doc.querySelectorAll("script") : [];
  for (const script of scripts) {
    const text = script?.textContent || "";
    const match = /\bwindow\.__INITIAL_STATE__\s*=\s*/.exec(text);
    if (!match) continue;
    const startIndex = match.index + match[0].length;
    const rawObject = extractBalancedJsonObject(text, startIndex);
    if (!rawObject) continue;
    return JSON.parse(replaceUndefinedTokens(rawObject));
  }
  throw new Error("SSR state not found");
}

async function fetchHtml(url) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return await response.text();
}

function parseNoteInput(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return { noteId: "", xsecToken: null };
  if (isValidNoteId(raw)) {
    return { noteId: raw, xsecToken: null };
  }
  const isHttpsUrl = /^https:\/\//i.test(raw);
  const isRelativeNotePath = /^\/(?:explore|search_result)\//i.test(raw);
  if (!isHttpsUrl && !isRelativeNotePath) {
    return { noteId: "", xsecToken: null };
  }
  const rawBeforeQuery = raw.split(/[?#]/, 1)[0];
  if (/(?:^|\/)\.\.(?:\/|$)/.test(rawBeforeQuery)) {
    return { noteId: "", xsecToken: null };
  }
  try {
    const url = isHttpsUrl ? new URL(raw) : new URL(raw, "https://www.xiaohongshu.com");
    if (url.protocol !== "https:" || !ALLOWED_XHS_HOSTS.has(url.hostname.toLowerCase())) {
      return { noteId: "", xsecToken: null };
    }
    const match = url.pathname.match(NOTE_PATH_RE);
    if (!match || !isValidNoteId(match[1])) {
      return { noteId: "", xsecToken: null };
    }
    const xsecToken = url.searchParams.get("xsec_token") || null;
    return { noteId: match[1], xsecToken };
  } catch {
    return { noteId: "", xsecToken: null };
  }
}

function buildNoteUrl(noteId, xsecToken) {
  if (!isValidNoteId(noteId)) throw new Error("Invalid note id");
  return `https://www.xiaohongshu.com/explore/${encodeURIComponent(noteId)}?xsec_token=${encodeURIComponent(xsecToken)}&xsec_source=`;
}

function getTokenCache() {
  if (!globalThis.__bbBrowserXhsTokenCache) globalThis.__bbBrowserXhsTokenCache = {};
  return globalThis.__bbBrowserXhsTokenCache;
}

function rememberNoteTokens(items) {
  const cache = getTokenCache();
  if (!Array.isArray(items)) return cache;
  for (const item of items) {
    const mapped = mapNoteCardItem(item);
    if (mapped?.id && mapped.xsec_token) cache[mapped.id] = mapped.xsec_token;
  }
  return cache;
}

function findTokenInCollection(items, noteId) {
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    const mapped = mapNoteCardItem(item);
    if (mapped?.id === noteId && mapped.xsec_token) return mapped.xsec_token;
  }
  return null;
}

function resolveNoteToken(noteId) {
  if (!isValidNoteId(noteId)) return null;
  const cached = getTokenCache()[noteId];
  if (cached) return cached;
  const detail = getStore("note")?.noteDetailMap?.[noteId];
  const direct = detail?.note?.xsecToken ?? detail?.note?.xsec_token ?? null;
  if (direct) return direct;
  const searchToken = findTokenInCollection(getStore("search")?.feeds, noteId);
  if (searchToken) return searchToken;
  const feedToken = findTokenInCollection(getStore("feed")?.feeds, noteId);
  if (feedToken) return feedToken;
  const userToken = findTokenInCollection(flattenNoteGroups(getStore("user")?.notes), noteId);
  if (userToken) return userToken;
  const anchors = document.querySelectorAll("a[href]");
  for (const anchor of anchors) {
    const href = anchor.href || anchor.getAttribute?.("href") || "";
    const parsed = parseNoteInput(href);
    if (parsed.noteId === noteId && parsed.xsecToken) return parsed.xsecToken;
  }
  return null;
}

function resolveNoteIdentity(input) {
  const parsed = parseNoteInput(input);
  if (!parsed.noteId) {
    return { noteId: "", xsecToken: null, url: null };
  }
  const xsecToken = parsed.xsecToken || resolveNoteToken(parsed.noteId);
  return {
    noteId: parsed.noteId,
    xsecToken,
    url: xsecToken ? buildNoteUrl(parsed.noteId, xsecToken) : null
  };
}

async function navigate(path, query, waitMs = 1500) {
  const router = getRouter();
  if (!router) throw new Error("Router not found");
  const start = Date.now();
  try {
    await withTimeout(Promise.resolve(router.push({ path, query })), waitMs, "Navigation timed out");
  } catch {}
  if (router.currentRoute?.value?.path !== path) {
    const remaining = Math.max(0, waitMs - (Date.now() - start));
    if (remaining > 0) {
      await waitFor(() => router.currentRoute?.value?.path === path, remaining, 50);
    }
  }
  return router.currentRoute?.value || null;
}

async function openNoteAndWait(noteId, xsecToken, requireComments = false) {
  if (!noteId || !xsecToken) throw new Error("Missing note id or xsec token");
  if (!isValidNoteId(noteId)) throw new Error("Invalid note id");
  const noteStore = getStore("note");
  if (!noteStore) throw new Error("Note store not found");
  await navigate(`/explore/${encodeURIComponent(noteId)}`, { xsec_token: xsecToken, xsec_source: "" }, 1800);
  if (noteStore.setCurrentNoteId) noteStore.setCurrentNoteId(noteId);
  if (noteStore.getNoteDetailByNoteId) {
    try {
      await withTimeout(noteStore.getNoteDetailByNoteId(noteId), 6000, "Note detail load timed out");
    } catch {}
  }
  const detail = await waitFor(() => {
    const current = noteStore.noteDetailMap?.[noteId];
    if (!current?.note || current.note.noteId !== noteId) return null;
    if (!requireComments) return toPlain(current);
    const list = current.comments?.list;
    if (Array.isArray(list) && (list.length > 0 || current.comments?.firstRequestFinish)) return toPlain(current);
    return null;
  }, requireComments ? 12000 : 8000, 50);
  if (!detail) throw new Error(requireComments ? "Note comments not loaded" : "Note detail not loaded");
  return detail;
}

const LOGIN_REQUIRED_ERROR = {
  error: "Not logged in",
  hint: "Run: bb-browser open https://www.xiaohongshu.com/explore — then log in manually"
};
const PAGE_NOT_READY_ERROR = {
  error: "Page not ready",
  hint: "Ensure xiaohongshu.com is fully loaded"
};

function requirePiniaAndLogin(options = {}) {
  if (options.allowMissingUserStore) {
    const userStore = getStore("user");
    if (userStore && !userStore.loggedIn) return { ...LOGIN_REQUIRED_ERROR };
    return { pinia: getPinia(), userStore, store: null };
  }

  const pinia = getPinia();
  const userStore = getStore("user");

  if (options.piniaFirst) {
    if (!pinia?._s) return { ...PAGE_NOT_READY_ERROR };
    if (!userStore) {
      return { error: "User store not found", hint: "Ensure xiaohongshu.com is fully loaded" };
    }
    if (!userStore.loggedIn) return { ...LOGIN_REQUIRED_ERROR };
    return { pinia, userStore, store: null };
  }

  if (!userStore?.loggedIn) return { ...LOGIN_REQUIRED_ERROR };
  if (!pinia?._s) return { ...PAGE_NOT_READY_ERROR };

  let store = null;
  if (options.storeName) {
    store = getStore(options.storeName);
    if (!store) {
      return {
        error: options.storeMissingError || `${options.storeName} store not found`,
        hint: "Ensure xiaohongshu.com is fully loaded"
      };
    }
  }
  return { pinia, userStore, store };
}

async function loadNoteDetail(noteIdInput, { requireComments = false, fallbackError = "Note fetch failed" } = {}) {
  if (!noteIdInput) return { error: "Missing argument: note_id" };

  const auth = requirePiniaAndLogin();
  if (auth.error) return auth;

  const resolved = resolveNoteIdentity(noteIdInput);
  if (!resolved.noteId) {
    return { error: "Invalid note_id", hint: "Pass a note ID or a full note URL" };
  }
  if (!resolved.xsecToken) {
    return {
      error: "Missing xsec token for note",
      hint: "Pass a full note URL, or search/feed that note first so its token is available in the current page data"
    };
  }

  try {
    const detail = await openNoteAndWait(resolved.noteId, resolved.xsecToken, requireComments);
    return { resolved, detail };
  } catch (error) {
    return {
      error: error?.message || fallbackError,
      hint: "The note may be unavailable, deleted, or restricted"
    };
  }
}

function projectNoteCards(rawItems, { includeCover = false, limit = null } = {}) {
  const notes = [];
  for (const item of (Array.isArray(rawItems) ? rawItems : [])) {
    if (limit !== null && notes.length >= limit) break;
    const note = helper.mapNoteCardItem(item);
    if (!note) continue;
    const projected = {
      note_id: note.note_id,
      xsec_token: note.xsec_token,
      title: note.title,
      type: note.type,
      url: note.url,
      author: note.author,
      author_id: note.author_id,
      likes: note.likes,
      time: note.time
    };
    if (includeCover) projected.cover = note.cover;
    notes.push(projected);
  }
  return notes;
}

const helper = {
  sleep,
  getPinia,
  getRouter,
  getStore,
  toPlain,
  waitFor,
  waitForStoreReady,
  createResponseCapture,
  withTimeout,
  normalizeUser,
  mapNoteCardItem,
  flattenNoteGroups,
  parseInitialState,
  fetchHtml,
  parseNoteInput,
  buildNoteUrl,
  getTokenCache,
  rememberNoteTokens,
  findTokenInCollection,
  resolveNoteToken,
  resolveNoteIdentity,
  navigate,
  openNoteAndWait,
  requirePiniaAndLogin,
  loadNoteDetail,
  projectNoteCards
};
