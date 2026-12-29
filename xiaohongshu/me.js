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

  const readStoreUser = () =>
    helper.normalizeUser(userStore.userInfo) || helper.normalizeUser(userStore.userPageData?.basicInfo);
  const directUser = readStoreUser();
  if (directUser) return directUser;

  const capture = helper.createResponseCapture("/user/me");

  try {
    if (userStore.getUserInfo) {
      try { await helper.withTimeout(userStore.getUserInfo(), 6000, "User info load timed out"); } catch {}
    } else {
      const feedStore = helper.getStore("feed");
      if (feedStore?.fetchFeeds) {
        try { await helper.withTimeout(feedStore.fetchFeeds(), 6000, "Feed preload timed out"); } catch {}
      }
    }
    if (!readStoreUser() && !capture.getValue()) {
      let settled = false;
      capture.promise.then(() => { settled = true; });
      try {
        await helper.withTimeout(
          Promise.race([
            capture.promise,
            helper.waitForStoreReady(() => settled || readStoreUser() || capture.getValue(), 500, 50)
          ]),
          500,
          "User info settle timed out"
        );
      } catch {}
      settled = true;
    }
  } finally {
    capture.restore();
  }

  const captured = capture.getValue();
  const refreshedUser = readStoreUser();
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
