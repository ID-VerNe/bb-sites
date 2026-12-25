/* @meta
{
  "name": "xiaohongshu/me",
  "description": "获取当前登录小红书用户信息 (Get current Xiaohongshu logged-in user info: user_id, nickname, red_id)",
  "domain": "www.xiaohongshu.com",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site xiaohongshu/me"
}
*/

async function(args) {
  const pinia = helper.getPinia();
  if (!pinia?._s) {
    return { error: "Page not ready", hint: "Ensure xiaohongshu.com is fully loaded" };
  }

  const userStore = helper.getStore("user");
  if (!userStore) {
    return { error: "User store not found", hint: "Ensure xiaohongshu.com is fully loaded" };
  }
  if (!userStore.loggedIn) return { error: "Not logged in", hint: "Run: bb-browser open https://www.xiaohongshu.com/explore — then log in manually" };

  const directUser = helper.normalizeUser(userStore.userInfo) || helper.normalizeUser(userStore.userPageData?.basicInfo);
  if (directUser) return directUser;

  let captured = null;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origFetch = globalThis.fetch;

  XMLHttpRequest.prototype.open = function(method, url) {
    this.__bbUrl = url;
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function(body) {
    if (String(this.__bbUrl || "").includes("/user/me")) {
      const request = this;
      const orig = request.onreadystatechange;
      request.onreadystatechange = function() {
        if (request.readyState === 4 && !captured) {
          try { captured = JSON.parse(request.responseText); } catch {}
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
      if (!captured && url && String(url).includes("/user/me")) {
        captured = await response.clone().json();
      }
    } catch {}
    return response;
  };

  try {
    if (userStore.getUserInfo) {
      try { await helper.withTimeout(userStore.getUserInfo(), 6000, "User info load timed out"); } catch {}
    } else {
      const feedStore = helper.getStore("feed");
      if (feedStore?.fetchFeeds) {
        try { await helper.withTimeout(feedStore.fetchFeeds(), 6000, "Feed preload timed out"); } catch {}
      }
    }
    await helper.sleep(500);
  } finally {
    XMLHttpRequest.prototype.open = origOpen;
    XMLHttpRequest.prototype.send = origSend;
    globalThis.fetch = origFetch;
  }

  const refreshedUser = helper.normalizeUser(userStore.userInfo) || helper.normalizeUser(userStore.userPageData?.basicInfo);
  if (refreshedUser) return refreshedUser;

  const networkUser = helper.normalizeUser(captured?.data ?? captured);
  if (networkUser) return networkUser;

  return {
    error: captured?.msg || "Failed to get user info",
    hint: userStore.loggedIn
      ? "User store is logged in but profile data is not populated yet"
      : "Not logged in?"
  };
}
