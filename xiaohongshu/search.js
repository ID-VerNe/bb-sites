/* @meta
{
  "name": "xiaohongshu/search",
  "description": "搜索小红书笔记 (Search Xiaohongshu notes: note_id, title, author, likes, xsec_token)",
  "domain": "www.xiaohongshu.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "sort": {"required": false, "description": "Sort: general (default), latest, likes, comments, collects"},
    "count": {"required": false, "description": "Max results to return"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site xiaohongshu/search fashion --sort likes"
}
*/

async function(args) {
  const searchKeyword = args.query || args.keyword;
  if (!searchKeyword) return { error: "Missing argument: query" };
  const rawCount = parseInt(args.count ?? args.max ?? args.limit, 10);
  const limit = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : null;

  const sortAliases = {
    general: "general",
    default: "general",
    comprehensive: "general",
    "\u7efc\u5408": "general",
    latest: "time_descending",
    newest: "time_descending",
    time: "time_descending",
    time_descending: "time_descending",
    "\u6700\u65b0": "time_descending",
    likes: "popularity_descending",
    popular: "popularity_descending",
    popularity: "popularity_descending",
    popularity_descending: "popularity_descending",
    most_likes: "popularity_descending",
    "\u6700\u591a\u70b9\u8d5e": "popularity_descending",
    comments: "comment_descending",
    comment_descending: "comment_descending",
    most_comments: "comment_descending",
    "\u6700\u591a\u8bc4\u8bba": "comment_descending",
    collects: "collect_descending",
    favorites: "collect_descending",
    favourite: "collect_descending",
    collect_descending: "collect_descending",
    most_collects: "collect_descending",
    "\u6700\u591a\u6536\u85cf": "collect_descending"
  };
  const sortLabelFallbacks = {
    general: "Comprehensive",
    time_descending: "Newest",
    popularity_descending: "Most Likes",
    comment_descending: "Most Comments",
    collect_descending: "Most Collects"
  };
  const filterOrder = [
    "sort_type",
    "filter_note_type",
    "filter_note_time",
    "filter_note_range",
    "filter_pos_distance"
  ];
  const requestedSortInput = String(args.sort ?? "general").trim();
  const requestedSortKey = requestedSortInput.toLowerCase();
  const requestedSort = sortAliases[requestedSortKey] || sortAliases[requestedSortInput] || null;
  if (!requestedSort) {
    return {
      error: `Invalid sort: ${requestedSortInput}`,
      hint: "Supported sort: general, latest, likes, comments, collects"
    };
  }

  function buildSearchFilters(filterGroups, sortId) {
    const groups = Array.isArray(filterGroups) ? filterGroups : [];
    return filterOrder.map((groupId) => {
      const group = groups.find((item) => item?.id === groupId);
      const tags = Array.isArray(group?.filterTags) ? group.filterTags : [];
      let tagId = groupId === "sort_type" ? sortId : "\u4e0d\u9650";
      if (groupId === "sort_type") {
        const matched = tags.find((tag) => tag?.id === sortId);
        if (matched?.id) tagId = matched.id;
      } else if (tags[0]?.id) {
        tagId = tags[0].id;
      }
      return { tags: [tagId], type: groupId };
    });
  }

  function buildActiveFilters(filterGroups, filterParams) {
    const groups = Array.isArray(filterGroups) ? filterGroups : [];
    return filterOrder.map((groupId) => {
      const group = groups.find((item) => item?.id === groupId);
      const tags = Array.isArray(group?.filterTags) ? group.filterTags : [];
      const selected = filterParams.find((item) => item?.type === groupId)?.tags?.[0];
      const index = tags.findIndex((tag) => tag?.id === selected);
      return index >= 0 ? index : 0;
    });
  }

  function resolveSortLabel(filterGroups, sortId) {
    const groups = Array.isArray(filterGroups) ? filterGroups : [];
    const sortGroup = groups.find((item) => item?.id === "sort_type");
    const matched = Array.isArray(sortGroup?.filterTags)
      ? sortGroup.filterTags.find((tag) => tag?.id === sortId)
      : null;
    return matched?.name || sortLabelFallbacks[sortId] || sortId;
  }

  const pinia = helper.getPinia();
  const userStore = helper.getStore("user");
  if (!userStore?.loggedIn) return { error: "Not logged in", hint: "Run: bb-browser open https://www.xiaohongshu.com/explore — then log in manually" };
  if (!pinia?._s) {
    return { error: "Page not ready", hint: "Ensure xiaohongshu.com is fully loaded" };
  }

  const searchStore = helper.getStore("search");
  if (!searchStore) {
    return { error: "Search store not found", hint: "Ensure xiaohongshu.com is fully loaded" };
  }

  let availableFilters = [];
  let appliedFilterParams = buildSearchFilters([], requestedSort);

  let captured = null;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origFetch = globalThis.fetch;

  XMLHttpRequest.prototype.open = function(method, url) {
    this.__bbUrl = url;
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function(body) {
    if (String(this.__bbUrl || "").includes("search/notes")) {
      const request = this;
      const orig = request.onreadystatechange;
      request.onreadystatechange = function() {
        if (request.readyState === 4 && !captured) {
          try {
            const parsed = JSON.parse(request.responseText);
            if (parsed?.data?.items) captured = parsed;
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
      if (!captured && url && String(url).includes("search/notes")) {
        const parsed = await response.clone().json();
        if (parsed?.data?.items) captured = parsed;
      }
    } catch {}
    return response;
  };

  try {
    const router = helper.getRouter();
    if (!router) {
      return { error: "Router not found", hint: "Refresh the page and retry" };
    }

    router.push({
      path: "/search_result",
      query: { keyword: searchKeyword, source: "web_search_result_notes" }
    }).catch(() => {});

    const routeReady = await helper.waitFor(() => {
      const route = router.currentRoute?.value;
      if (!route) return null;
      return route.path === "/search_result" ? route : null;
    }, 10000, 250);

    if (!routeReady) {
      return { error: "Search page did not load", hint: "Retry from an open Xiaohongshu tab" };
    }

    await helper.sleep(1200);

    availableFilters = await helper.waitFor(() => {
      const filters = helper.toPlain(searchStore.filters || []);
      return Array.isArray(filters) && filters.length > 0 ? filters : null;
    }, 5000, 200) || helper.toPlain(searchStore.filters || []);

    appliedFilterParams = buildSearchFilters(availableFilters, requestedSort);
    const activeFilters = buildActiveFilters(availableFilters, appliedFilterParams);

    searchStore.mutateSearchValue?.(searchKeyword);
    if (searchStore.searchContext) {
      searchStore.searchContext.keyword = searchKeyword;
      searchStore.searchContext.page = 1;
      searchStore.searchContext.pageSize = searchStore.searchContext.pageSize || 20;
      searchStore.searchContext.searchId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      searchStore.searchContext.sort = requestedSort;
      searchStore.searchContext.noteType = searchStore.searchContext.noteType ?? 0;
      searchStore.searchContext.extFlags = Array.isArray(searchStore.searchContext.extFlags) ? searchStore.searchContext.extFlags : [];
      searchStore.searchContext.filters = appliedFilterParams;
      searchStore.searchContext.geo = searchStore.searchContext.geo || "";
      searchStore.searchContext.imageFormats = Array.isArray(searchStore.searchContext.imageFormats) && searchStore.searchContext.imageFormats.length
        ? searchStore.searchContext.imageFormats
        : ["jpg", "webp", "avif"];
    }
    searchStore.filterParams = appliedFilterParams;
    searchStore.activeFilters = activeFilters;

    searchStore.resetSearchNoteStore?.();
    if (searchStore.feeds) searchStore.feeds = [];
    captured = null;
    try {
      if (searchStore.searchNotes) {
        searchStore.searchNotes();
      } else if (searchStore.loadMore) {
        searchStore.loadMore();
      }
    } catch {}

    await helper.waitFor(() => captured, 12000, 200);
    await helper.sleep(300);
  } finally {
    XMLHttpRequest.prototype.open = origOpen;
    XMLHttpRequest.prototype.send = origSend;
    globalThis.fetch = origFetch;
  }

  const rawItems = Array.isArray(captured?.data?.items)
    ? captured.data.items
    : helper.toPlain(searchStore.feeds || []);

  helper.rememberNoteTokens(rawItems);

  const allNotes = (Array.isArray(rawItems) ? rawItems : [])
    .map(helper.mapNoteCardItem)
    .filter((note) => note && /^[a-f0-9]+$/i.test(String(note.note_id)))
    .map((note) => ({
      note_id: note.note_id,
      xsec_token: note.xsec_token,
      title: note.title,
      type: note.type,
      url: note.url,
      author: note.author,
      author_id: note.author_id,
      likes: note.likes,
      time: note.time
    }));
  const notes = limit !== null ? allNotes.slice(0, limit) : allNotes;

  if (captured && captured.success === false) {
    return {
      error: captured.msg || "Search failed",
      hint: "Search request reached Xiaohongshu but did not return usable results"
    };
  }

  return {
    query: searchKeyword,
    keyword: searchKeyword,
    sort: requestedSort,
    sort_label: resolveSortLabel(availableFilters, requestedSort),
    count: notes.length,
    has_more: captured?.data?.has_more ?? searchStore?.hasMore ?? false,
    notes
  };
}
