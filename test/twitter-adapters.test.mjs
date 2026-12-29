import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// VM mock tests for twitter/_helper.js and all nine twitter/*.js adapters.
// Run: node --test test/twitter-adapters.test.mjs

const ADAPTER_NAMES = [
  "bookmarks",
  "chat",
  "following",
  "for_you",
  "notifications",
  "search",
  "thread",
  "tweets",
  "user"
];

const EXPECTED_DECODED_BEARER =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

function expectedHeaders(ct0, extra = {}) {
  return {
    Authorization: "Bearer " + EXPECTED_DECODED_BEARER,
    "X-Csrf-Token": ct0,
    "X-Twitter-Auth-Type": "OAuth2Session",
    "X-Twitter-Active-User": "yes",
    ...extra
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function jsonResponse(body, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

async function readTwitterFile(filename) {
  return readFile(new URL("../twitter/" + filename, import.meta.url), "utf8");
}

function parseMetaAndBody(source, filename) {
  const match = source.match(/^\/\*\s*@meta\s*\n([\s\S]*?)\n\*\/\s*\n([\s\S]*)$/);
  assert.ok(match, `${filename} must start with /* @meta ... */`);
  const meta = JSON.parse(match[1]);
  const body = match[2].trim();
  return { meta, body };
}

async function loadTwitterAdapter(name, options = {}) {
  const helperSrc = await readTwitterFile("_helper.js");
  const adapterSrc = await readTwitterFile(name + ".js");
  const { body } = parseMetaAndBody(adapterSrc, `twitter/${name}.js`);

  const cookie = options.cookie !== undefined ? options.cookie : "ct0=test_ct0_token; auth_token=abc";
  const pathname = options.pathname || "/home";
  const webpackModules = options.webpackModules || null;

  const doc = {
    cookie,
    querySelector: options.querySelector || (() => null),
    querySelectorAll: options.querySelectorAll || (() => [])
  };

  const win = {
    location: { pathname },
    ...(webpackModules
      ? {
          webpackChunk_twitter_responsive_web: {
            push(chunk) {
              const cb = chunk[2];
              cb({ m: webpackModules });
            }
          }
        }
      : {})
  };

  const contextObj = {
    document: doc,
    window: win,
    fetch: options.fetch || (async () => { throw new Error("unexpected fetch"); }),
    performance: options.performance || { getEntriesByType: () => [] },
    URL,
    URLSearchParams,
    console,
    setTimeout: options.setTimeout || ((fn) => { fn(); return 0; }),
    atob: globalThis.atob,
    globalThis: {}
  };

  const context = vm.createContext(contextObj);
  vm.runInContext(helperSrc, context, { filename: "twitter/_helper.js" });

  if (options.onContextReady) {
    options.onContextReady(context);
  }

  const adapterFn = vm.runInContext("(" + body + ")", context, { filename: `twitter/${name}.js` });
  assert.equal(typeof adapterFn, "function");
  return { adapter: adapterFn, context };
}

test("all twitter adapters pass @meta JSON parsing and vm.Script / new Function syntax validation", async () => {
  const helperSrc = await readTwitterFile("_helper.js");
  assert.doesNotThrow(() => new vm.Script(helperSrc, { filename: "twitter/_helper.js" }));

  for (const name of ADAPTER_NAMES) {
    const src = await readTwitterFile(name + ".js");
    const { meta, body } = parseMetaAndBody(src, `twitter/${name}.js`);

    assert.equal(meta.name, `twitter/${name}`);
    assert.equal(typeof meta.description, "string");
    assert.equal(meta.domain, "x.com");
    assert.equal(typeof meta.args, "object");
    assert.equal(typeof meta.readOnly, "boolean");
    assert.equal(typeof meta.example, "string");

    assert.doesNotThrow(
      () => new Function("return (" + body + ")"),
      `new Function syntax check failed for twitter/${name}.js`
    );
    assert.doesNotThrow(
      () => new vm.Script("(" + body + ")", { filename: `twitter/${name}.js` }),
      `vm.Script syntax check failed for twitter/${name}.js`
    );

    // No inline bearer token strings in any adapter
    assert.doesNotMatch(
      src,
      /AAAAAAAAAAAAAAAAAAAAANRILg/,
      `twitter/${name}.js should not contain inline bearer token`
    );
  }

  // No local findGraphQLQueryId in following.js or for_you.js
  for (const timelineName of ["following", "for_you"]) {
    const src = await readTwitterFile(timelineName + ".js");
    assert.doesNotMatch(
      src,
      /function\s+findGraphQLQueryId\b/,
      `twitter/${timelineName}.js must not redefine findGraphQLQueryId`
    );
  }
});

function makeTimelinePayload() {
  return {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              entries: [
                // 1. Promoted tweet (must be filtered out)
                {
                  content: {
                    itemContent: {
                      promotedMetadata: { impressionId: "ad-1" },
                      tweet_results: {
                        result: {
                          rest_id: "999",
                          legacy: { full_text: "Buy this ad", favorite_count: 1, retweet_count: 0 },
                          core: { user_results: { result: { legacy: { screen_name: "advertiser", name: "Ad" } } } }
                        }
                      }
                    }
                  }
                },
                // 2. Regular tweet with note_tweet and socialContext
                {
                  content: {
                    itemContent: {
                      socialContext: { text: "Alice liked" },
                      tweet_results: {
                        result: {
                          rest_id: "101",
                          note_tweet: { note_tweet_results: { result: { text: "Full longform note text" } } },
                          legacy: {
                            full_text: "Truncated...",
                            favorite_count: 42,
                            retweet_count: 7,
                            created_at: "Wed Dec 16 03:14:50 +0000 2026"
                          },
                          core: {
                            user_results: {
                              result: { legacy: { screen_name: "alice", name: "Alice" } }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                // 3. Retweet
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          rest_id: "102",
                          legacy: {
                            created_at: "Wed Dec 16 04:00:00 +0000 2026",
                            retweeted_status_result: {
                              result: {
                                tweet: {
                                  legacy: { full_text: "Original RT content", favorite_count: 100, retweet_count: 25 },
                                  core: {
                                    user_results: {
                                      result: { core: { screen_name: "orig_author" } }
                                    }
                                  }
                                }
                              }
                            }
                          },
                          core: {
                            user_results: {
                              result: { legacy: { screen_name: "bob" } }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                // 4. Conversation module with reply + promoted item inside module
                {
                  content: {
                    items: [
                      {
                        item: {
                          itemContent: {
                            promotedMetadata: { impressionId: "ad-2" },
                            tweet_results: { result: { rest_id: "998", legacy: { full_text: "Module ad" } } }
                          }
                        }
                      },
                      {
                        item: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                tweet: {
                                  rest_id: "103",
                                  legacy: {
                                    full_text: "A reply inside conversation module",
                                    favorite_count: 3,
                                    retweet_count: 1,
                                    in_reply_to_status_id_str: "101",
                                    created_at: "Wed Dec 16 05:00:00 +0000 2026"
                                  },
                                  core: {
                                    user_results: {
                                      result: { core: { screen_name: "carol", name: "Carol" } }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    ]
                  }
                }
              ]
            }
          ]
        }
      }
    }
  };
}

for (const cfg of [
  { name: "following", operation: "HomeLatestTimeline", fallbackId: "DiTkXJgLqBBxCs7zaYsbtA", dynamicId: "DynFollowingId123" },
  { name: "for_you", operation: "HomeTimeline", fallbackId: "HJFjzBgCs16TqxewQOeLNg", dynamicId: "DynForYouId456" }
]) {
  test(`twitter/${cfg.name} parses tweets, retweets, replies, conversation modules, and filters ads`, async () => {
    const requests = [];
    const { adapter } = await loadTwitterAdapter(cfg.name, {
      fetch: async (url, init) => {
        requests.push({ url, init });
        return jsonResponse(makeTimelinePayload());
      }
    });

    const result = plain(await adapter({ count: "999" }));
    assert.equal(requests.length, 1);
    assert.ok(requests[0].url.startsWith(`/i/api/graphql/${cfg.fallbackId}/${cfg.operation}?`));
    assert.equal(requests[0].init.credentials, "include");
    assert.deepEqual(plain(requests[0].init.headers), expectedHeaders("test_ct0_token"));

    const varsMatch = requests[0].url.match(/variables=([^&]+)/);
    assert.equal(JSON.parse(decodeURIComponent(varsMatch[1])).count, 50);

    assert.equal(result.count, 3);
    assert.deepEqual(result.tweets, [
      {
        id: "101",
        type: "tweet",
        author: "alice",
        name: "Alice",
        url: "https://x.com/alice/status/101",
        text: "Full longform note text",
        likes: 42,
        retweets: 7,
        created_at: "Wed Dec 16 03:14:50 +0000 2026",
        source: "Alice liked"
      },
      {
        id: "102",
        type: "retweet",
        author: "bob",
        url: "https://x.com/bob/status/102",
        rt_author: "orig_author",
        text: "Original RT content",
        likes: 100,
        retweets: 25,
        created_at: "Wed Dec 16 04:00:00 +0000 2026"
      },
      {
        id: "103",
        type: "reply",
        author: "carol",
        name: "Carol",
        url: "https://x.com/carol/status/103",
        text: "A reply inside conversation module",
        likes: 3,
        retweets: 1,
        in_reply_to: "101",
        created_at: "Wed Dec 16 05:00:00 +0000 2026"
      }
    ]);
  });

  test(`twitter/${cfg.name} uses shared findGraphQLQueryId from webpack when available`, async () => {
    let seenUrl = "";
    const { adapter } = await loadTwitterAdapter(cfg.name, {
      webpackModules: {
        1: new Function(`return {queryId:"${cfg.dynamicId}",operationName:"${cfg.operation}"};`)
      },
      fetch: async (url) => {
        seenUrl = url;
        return jsonResponse({ data: { home: { home_timeline_urt: { instructions: [] } } } });
      }
    });

    const result = plain(await adapter({}));
    assert.ok(seenUrl.startsWith(`/i/api/graphql/${cfg.dynamicId}/${cfg.operation}?`));
    assert.deepEqual(result, { count: 0, tweets: [] });
  });

  test(`twitter/${cfg.name} handles missing ct0 cookie and HTTP errors`, async () => {
    const { adapter: noCookieAdapter } = await loadTwitterAdapter(cfg.name, { cookie: "" });
    assert.deepEqual(plain(await noCookieAdapter({})), {
      error: "No ct0 cookie",
      hint: "Please log in to https://x.com first."
    });

    const { adapter: errAdapter } = await loadTwitterAdapter(cfg.name, {
      fetch: async () => jsonResponse({}, false, 404)
    });
    assert.deepEqual(plain(await errAdapter({})), {
      error: "HTTP 404",
      hint: "queryId may have changed"
    });
  });
}

test("twitter/chat validates ct0 early before DOM scraping and only builds API headers in fallback path", async () => {
  // Missing conversation_id checked before ct0
  const { adapter: missingArg } = await loadTwitterAdapter("chat", { cookie: "" });
  assert.deepEqual(plain(await missingArg({})), {
    error: "Missing argument: conversation_id",
    hint: "Provide conversation ID from URL, e.g. 115897222-2741527221"
  });

  // Missing ct0 fails early even when on conversation page
  const { adapter: missingCt0 } = await loadTwitterAdapter("chat", {
    cookie: "",
    pathname: "/i/chat/111-222"
  });
  assert.deepEqual(plain(await missingCt0({ conversation_id: "111-222" })), {
    error: "No ct0 cookie",
    hint: "Not logged into x.com. Open x.com and log in first."
  });

  // DOM path succeeds without calling buildTwitterHeaders or fetch
  let headerBuilderCalls = 0;
  const fakeMsgEl = {
    dataset: { testid: "message-text-req1" },
    innerText: "Hello E2E 04:4904:49",
    closest: () => null,
    parentElement: null
  };
  const fakeMsgList = {
    querySelector: (sel) => (sel === 'a[href^="/"]' ? { getAttribute: () => "/alice" } : null),
    firstElementChild: null
  };
  const { adapter: domAdapter } = await loadTwitterAdapter("chat", {
    pathname: "/i/chat/111-222",
    querySelector: (sel) => {
      if (sel === '[data-testid="dm-message-list"]') return fakeMsgList;
      if (sel === '[data-testid="dm-conversation-header"]') return { textContent: "Alice", querySelector: () => null };
      return null;
    },
    querySelectorAll: (sel) => (sel === '[data-testid^="message-text-"]' ? [fakeMsgEl] : []),
    onContextReady(ctx) {
      const orig = ctx.buildTwitterHeaders;
      ctx.buildTwitterHeaders = (...a) => {
        headerBuilderCalls++;
        return orig(...a);
      };
    }
  });

  const domResult = plain(await domAdapter({ conversation_id: "111-222" }));
  assert.equal(headerBuilderCalls, 0);
  assert.deepEqual(domResult, {
    conversation_id: "111-222",
    participant: { name: "Alice", screen_name: "alice" },
    encrypted: true,
    count: 1,
    messages: [{ request_id: "req1", text: "Hello E2E", sender: "self" }]
  });

  // API fallback path builds headers and fetches conversation JSON
  let seenHeaders = null;
  const { adapter: apiAdapter } = await loadTwitterAdapter("chat", {
    pathname: "/home",
    fetch: async (url, init) => {
      assert.match(url, /^\/i\/api\/1\.1\/dm\/conversation\/111-222\.json\?/);
      seenHeaders = plain(init.headers);
      return jsonResponse({
        conversation_timeline: {
          users: { "1": { name: "Alice", screen_name: "alice" } },
          entries: [
            {
              message: {
                id: "m1",
                message_data: { sender_id: "1", text: "Hi via API", time: "1700000000000" }
              }
            }
          ]
        }
      });
    }
  });

  const apiResult = plain(await apiAdapter({ conversation_id: "111-222" }));
  assert.deepEqual(seenHeaders, expectedHeaders("test_ct0_token"));
  assert.equal(apiResult.count, 1);
  assert.equal(apiResult.messages[0].text, "Hi via API");
});

test("twitter/search preserves X-Twitter-Client-Language header and parses SearchByRawQuery", async () => {
  const { adapter: noArg } = await loadTwitterAdapter("search", { cookie: "" });
  assert.deepEqual(plain(await noArg({})), {
    error: "Missing argument: query",
    hint: "Provide a search query"
  });

  const { adapter: noCt0 } = await loadTwitterAdapter("search", { cookie: "" });
  assert.deepEqual(plain(await noCt0({ query: "claude" })), {
    error: "No ct0 cookie",
    hint: "Please log in to https://x.com first."
  });

  let seenHeaders = null;
  const { adapter } = await loadTwitterAdapter("search", {
    fetch: async (url, init) => {
      assert.match(url, /^https:\/\/api\.x\.com\/graphql\/r366Do04o3UcgDhSGjgmOg\/SearchByRawQuery\?/);
      seenHeaders = plain(init.headers);
      return jsonResponse({
        data: {
          search_by_raw_query: {
            search_timeline: {
              timeline: {
                instructions: [
                  {
                    entries: [
                      {
                        content: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                rest_id: "555",
                                core: { user_results: { result: { core: { screen_name: "dev", name: "Dev" } } } },
                                details: { full_text: "hello search", created_at_ms: 1797390890000 },
                                counts: { favorite_count: 5, retweet_count: 2 }
                              }
                            }
                          }
                        }
                      }
                    ]
                  }
                ]
              }
            }
          }
        }
      });
    }
  });

  const result = plain(await adapter({ query: "claude", count: "5" }));
  assert.deepEqual(
    seenHeaders,
    expectedHeaders("test_ct0_token", { "X-Twitter-Client-Language": "zh-cn" })
  );
  assert.equal(result.query, "claude");
  assert.equal(result.product, "Latest");
  assert.equal(result.count, 1);
  assert.equal(result.tweets[0].id, "555");
  assert.equal(result.tweets[0].text, "hello search");
});

test("remaining adapters preserve exact missing-ct0 hints, headers, and output shapes", async () => {
  const cases = [
    {
      name: "bookmarks",
      args: {},
      missingHint: "Not logged into x.com. Open x.com and log in first.",
      mockResponse: {
        data: {
          bookmark_timeline_v2: {
            timeline: {
              instructions: [
                {
                  entries: [
                    {
                      content: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              rest_id: "b1",
                              legacy: { full_text: "bookmarked", favorite_count: 1, retweet_count: 0 },
                              core: { user_results: { result: { legacy: { screen_name: "bm_user", name: "BM" } } } }
                            }
                          }
                        }
                      }
                    }
                  ]
                }
              ]
            }
          }
        }
      },
      assertResult(res) {
        assert.equal(res.count, 1);
        assert.equal(res.tweets[0].id, "b1");
      }
    },
    {
      name: "notifications",
      args: {},
      missingHint: "Please log in to https://x.com first.",
      mockResponse: {
        data: {
          viewer_v2: {
            user_results: {
              result: {
                notification_timeline: {
                  timeline: {
                    instructions: [
                      {
                        type: "TimelineAddEntries",
                        entries: [
                          {
                            content: {
                              itemContent: {
                                __typename: "TimelineNotification",
                                id: "n1",
                                notification_icon: "heart_icon",
                                rich_message: { text: "Alice liked your post", entities: [] },
                                notification_url: { url: "https://x.com/i/status/1" }
                              }
                            }
                          }
                        ]
                      }
                    ]
                  }
                }
              }
            }
          }
        }
      },
      assertResult(res) {
        assert.equal(res.count, 1);
        assert.equal(res.notifications[0].id, "n1");
        assert.equal(res.notifications[0].icon, "like");
      }
    },
    {
      name: "thread",
      args: { tweet_id: "12345" },
      missingHint: "Not logged into x.com",
      mockResponse: {
        data: {
          threaded_conversation_with_injections_v2: {
            instructions: [
              {
                entries: [
                  {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            rest_id: "12345",
                            legacy: { full_text: "root tweet", favorite_count: 9, retweet_count: 1 },
                            core: { user_results: { result: { legacy: { screen_name: "op" } } } }
                          }
                        }
                      }
                    }
                  }
                ]
              }
            ]
          }
        }
      },
      assertResult(res) {
        assert.equal(res.tweet_id, "12345");
        assert.equal(res.count, 1);
        assert.equal(res.tweets[0].text, "root tweet");
      }
    },
    {
      name: "user",
      args: { screen_name: "yan5xu" },
      missingHint: "Not logged into x.com. Open x.com and log in first.",
      mockResponse: {
        data: {
          user: {
            result: {
              rest_id: "u1",
              is_blue_verified: true,
              legacy: {
                name: "Yan",
                screen_name: "yan5xu",
                description: "bio",
                followers_count: 10,
                friends_count: 5,
                statuses_count: 20
              }
            }
          }
        }
      },
      assertResult(res) {
        assert.equal(res.id, "u1");
        assert.equal(res.screen_name, "yan5xu");
        assert.equal(res.verified, true);
      }
    }
  ];

  for (const c of cases) {
    const { adapter: noCt0 } = await loadTwitterAdapter(c.name, { cookie: "" });
    assert.deepEqual(plain(await noCt0(c.args)), {
      error: "No ct0 cookie",
      hint: c.missingHint
    });

    let seenHeaders = null;
    const { adapter } = await loadTwitterAdapter(c.name, {
      fetch: async (_url, init) => {
        seenHeaders = plain(init.headers);
        return jsonResponse(c.mockResponse);
      }
    });
    const res = plain(await adapter(c.args));
    assert.deepEqual(seenHeaders, expectedHeaders("test_ct0_token"));
    c.assertResult(res);
  }

  // twitter/tweets makes two GraphQL calls (UserByScreenName + UserTweets)
  const { adapter: tweetsNoCt0 } = await loadTwitterAdapter("tweets", { cookie: "" });
  assert.deepEqual(plain(await tweetsNoCt0({ screen_name: "plantegg" })), {
    error: "No ct0 cookie",
    hint: "Please log in to https://x.com first."
  });

  const tweetHeaders = [];
  const { adapter: tweetsAdapter } = await loadTwitterAdapter("tweets", {
    fetch: async (url, init) => {
      tweetHeaders.push(plain(init.headers));
      if (url.includes("/UserByScreenName?")) {
        return jsonResponse({ data: { user: { result: { rest_id: "u42" } } } });
      }
      if (url.includes("/UserTweets?")) {
        return jsonResponse({
          data: {
            user: {
              result: {
                timeline_v2: {
                  timeline: {
                    instructions: [
                      {
                        entries: [
                          {
                            content: {
                              itemContent: {
                                tweet_results: {
                                  result: {
                                    rest_id: "t1",
                                    legacy: { full_text: "user tweet", favorite_count: 2, retweet_count: 0 },
                                    core: { user_results: { result: { legacy: { screen_name: "plantegg" } } } }
                                  }
                                }
                              }
                            }
                          }
                        ]
                      }
                    ]
                  }
                }
              }
            }
          }
        });
      }
      throw new Error("unexpected url: " + url);
    }
  });
  const tweetsRes = plain(await tweetsAdapter({ screen_name: "plantegg" }));
  assert.equal(tweetHeaders.length, 2);
  assert.deepEqual(tweetHeaders[0], expectedHeaders("test_ct0_token"));
  assert.deepEqual(tweetHeaders[1], expectedHeaders("test_ct0_token"));
  assert.equal(tweetsRes.user_id, "u42");
  assert.equal(tweetsRes.count, 1);
  assert.equal(tweetsRes.tweets[0].text, "user tweet");
});

test("twitter/_helper.js caches webpack require and single-pass queryId index across repeated and double lookups", async () => {
  let pushCount = 0;
  let toStringCounts = Object.create(null);

  const makeMod = (id, body) => ({
    toString() {
      toStringCounts[id] = (toStringCounts[id] || 0) + 1;
      return body;
    }
  });

  const webpackModules = {
    1: makeMod("1", 'function(e){e.exports={queryId:"qid_user_by_sn",operationName:"UserByScreenName"};}'),
    2: makeMod("2", 'function(e){e.exports={operationName:"UserTweets",queryId:"qid_user_tweets"};}'),
    3: makeMod("3", 'function(e){e.exports={queryId:"qid_home_latest",operationName:"HomeLatestTimeline"};}'),
    4: makeMod("4", 'function(e){e.exports={unrelated:true};}')
  };

  const helperSrc = await readTwitterFile("_helper.js");
  const tweetsSrc = await readTwitterFile("tweets.js");
  const followingSrc = await readTwitterFile("following.js");
  const { body: tweetsBody } = parseMetaAndBody(tweetsSrc, "twitter/tweets.js");
  const { body: followingBody } = parseMetaAndBody(followingSrc, "twitter/following.js");

  const seenUrls = [];
  const win = {
    location: { pathname: "/home" },
    webpackChunk_twitter_responsive_web: {
      push(chunk) {
        pushCount++;
        chunk[2]({ m: webpackModules });
      }
    }
  };

  const context = vm.createContext({
    document: { cookie: "ct0=test_ct0_token" },
    window: win,
    fetch: async (url) => {
      seenUrls.push(url);
      if (url.includes("/UserByScreenName?")) {
        return jsonResponse({ data: { user: { result: { rest_id: "u42" } } } });
      }
      if (url.includes("/UserTweets?")) {
        return jsonResponse({ data: { user: { result: { timeline_v2: { timeline: { instructions: [] } } } } } });
      }
      if (url.includes("/HomeLatestTimeline?")) {
        return jsonResponse({ data: { home: { home_timeline_urt: { instructions: [] } } } });
      }
      throw new Error("unexpected url: " + url);
    },
    URL,
    URLSearchParams,
    console,
    setTimeout: (fn) => { fn(); return 0; }
  });

  vm.runInContext(helperSrc, context, { filename: "twitter/_helper.js" });
  const tweetsAdapter = vm.runInContext("(" + tweetsBody + ")", context, { filename: "twitter/tweets.js" });
  const followingAdapter = vm.runInContext("(" + followingBody + ")", context, { filename: "twitter/following.js" });

  // 1. twitter/tweets.js does two lookups (UserByScreenName + UserTweets) -> 1 chunk push, <= 1 scan per module
  await tweetsAdapter({ screen_name: "alice" });
  assert.equal(pushCount, 1);
  assert.deepEqual(plain(toStringCounts), { "1": 1, "2": 1, "3": 1, "4": 1 });
  assert.ok(seenUrls[0].includes("/qid_user_by_sn/UserByScreenName?"));
  assert.ok(seenUrls[1].includes("/qid_user_tweets/UserTweets?"));

  // 2. Subsequent adapter call and repeated miss lookups perform 0 extra chunk pushes and 0 toString calls
  await followingAdapter({});
  assert.ok(seenUrls[2].includes("/qid_home_latest/HomeLatestTimeline?"));
  assert.equal(context.findGraphQLQueryId("MissingRelayOp", "fallback_relay"), "fallback_relay");
  assert.equal(context.findGraphQLQueryId("MissingRelayOp", "fallback_relay"), "fallback_relay");
  assert.equal(pushCount, 1);
  assert.deepEqual(plain(toStringCounts), { "1": 1, "2": 1, "3": 1, "4": 1 });

  // 3. Adding a lazy-loaded module to req.m scans only the new module on the next miss
  webpackModules[5] = makeMod("5", 'function(e){e.exports={queryId:"qid_lazy_op",operationName:"LazyBookmarks"};}');
  assert.equal(context.findGraphQLQueryId("LazyBookmarks", "fallback_lazy"), "qid_lazy_op");
  assert.equal(pushCount, 1);
  assert.deepEqual(plain(toStringCounts), { "1": 1, "2": 1, "3": 1, "4": 1, "5": 1 });

  // 4. invalidateGraphQLQueryId clears cached entry and rescans newly added modules incrementally
  webpackModules[6] = makeMod("6", 'function(e){e.exports={queryId:"qid_user_tweets_v2",operationName:"UserTweets"};}');
  context.invalidateGraphQLQueryId("UserTweets");
  assert.equal(context.findGraphQLQueryId("UserTweets", "fallback_ut"), "qid_user_tweets_v2");
  assert.equal(pushCount, 1);
  assert.deepEqual(plain(toStringCounts), { "1": 1, "2": 1, "3": 1, "4": 1, "5": 1, "6": 1 });

  // 5. Invalidating an operation with no newer module clears it and returns fallbackQueryId
  context.invalidateGraphQLQueryId("UserByScreenName");
  assert.equal(context.findGraphQLQueryId("UserByScreenName", "fallback_ubsn"), "fallback_ubsn");
  assert.equal(pushCount, 1);
});

test("no twitter adapter outside _helper.js duplicates timeline/user features or /i/api/graphql/ assembly", async () => {
  for (const name of ADAPTER_NAMES) {
    const src = (await readTwitterFile(name + ".js"))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\r\n]*/g, "");
    assert.doesNotMatch(
      src,
      /\/i\/api\/graphql\//,
      `twitter/${name}.js should delegate /i/api/graphql/ URL assembly to twitter/_helper.js`
    );
    assert.doesNotMatch(
      src,
      /rweb_video_screen_enabled/,
      `twitter/${name}.js should reuse TWITTER_TIMELINE_FEATURES from twitter/_helper.js`
    );
    assert.doesNotMatch(
      src,
      /hidden_profile_subscriptions_enabled/,
      `twitter/${name}.js should reuse TWITTER_USER_BY_SCREEN_NAME_FEATURES from twitter/_helper.js`
    );
  }
});

test("unified 26-flag timeline features are sent by following, for_you, bookmarks, notifications, and tweets", async () => {
  const cases = [
    { name: "following", args: {}, op: "HomeLatestTimeline", payload: { data: { home: { home_timeline_urt: { instructions: [] } } } } },
    { name: "for_you", args: {}, op: "HomeTimeline", payload: { data: { home: { home_timeline_urt: { instructions: [] } } } } },
    { name: "bookmarks", args: {}, op: "Bookmarks", payload: { data: { bookmark_timeline_v2: { timeline: { instructions: [] } } } } },
    { name: "notifications", args: {}, op: "NotificationsTimeline", payload: { data: { viewer_v2: { user_results: { result: { notification_timeline: { timeline: { instructions: [] } } } } } } } },
    { name: "tweets", args: { screen_name: "alice" }, op: "UserTweets", payload: { data: { user: { result: { timeline_v2: { timeline: { instructions: [] } } } } } } }
  ];

  let referenceFeatures = null;
  for (const c of cases) {
    let opUrl = null;
    const { adapter } = await loadTwitterAdapter(c.name, {
      fetch: async (url) => {
        if (url.includes("/UserByScreenName?")) {
          return jsonResponse({ data: { user: { result: { rest_id: "u1" } } } });
        }
        opUrl = url;
        return jsonResponse(c.payload);
      }
    });

    await adapter(c.args);
    assert.ok(opUrl && opUrl.includes(`/${c.op}?`), `expected ${c.op} request for twitter/${c.name}`);
    const match = opUrl.match(/features=([^&]+)/);
    assert.ok(match, `expected features param for twitter/${c.name}`);
    const features = JSON.parse(decodeURIComponent(match[1]));
    assert.equal(Object.keys(features).length, 26, `expected 26 timeline flags in twitter/${c.name}`);
    assert.equal(features.content_disclosure_indicator_enabled, true);
    assert.equal(features.content_disclosure_ai_generated_indicator_enabled, true);
    if (!referenceFeatures) {
      referenceFeatures = features;
    } else {
      assert.deepEqual(features, referenceFeatures, `feature flags drifted in twitter/${c.name}`);
    }
  }
});

test("twitter/tweets parses tweets and retweets with exact schema (no name field) and handles UserByScreenName errors", async () => {
  const { adapter: httpErrAdapter } = await loadTwitterAdapter("tweets", {
    fetch: async () => jsonResponse({}, false, 503)
  });
  const httpErr = plain(await httpErrAdapter({ screen_name: "plantegg" }));
  assert.deepEqual(httpErr, { error: "Failed to resolve user: HTTP 503" });
  assert.equal("hint" in httpErr, false);

  const { adapter: notFoundAdapter } = await loadTwitterAdapter("tweets", {
    fetch: async () => jsonResponse({ data: { user: { result: {} } } })
  });
  assert.deepEqual(plain(await notFoundAdapter({ screen_name: "nobody" })), {
    error: "User not found",
    hint: "Check spelling: @nobody"
  });

  const { adapter } = await loadTwitterAdapter("tweets", {
    fetch: async (url) => {
      if (url.includes("/UserByScreenName?")) {
        return jsonResponse({ data: { user: { result: { rest_id: "u42" } } } });
      }
      return jsonResponse({
        data: {
          user: {
            result: {
              timeline_v2: {
                timeline: {
                  instructions: [
                    {
                      entries: [
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  rest_id: "t1",
                                  note_tweet: { note_tweet_results: { result: { text: "long user tweet" } } },
                                  legacy: {
                                    full_text: "short...",
                                    favorite_count: 11,
                                    retweet_count: 3,
                                    in_reply_to_status_id_str: "t0",
                                    created_at: "Wed Dec 16 01:00:00 +0000 2026"
                                  },
                                  core: { user_results: { result: { legacy: { screen_name: "plantegg", name: "Plantegg" } } } }
                                }
                              }
                            }
                          }
                        },
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  tweet: {
                                    rest_id: "t2",
                                    legacy: {
                                      created_at: "Wed Dec 16 02:00:00 +0000 2026",
                                      retweeted_status_result: {
                                        result: {
                                          tweet: {
                                            note_tweet: { note_tweet_results: { result: { text: "RT long text" } } },
                                            legacy: { full_text: "RT short", favorite_count: 99, retweet_count: 20 },
                                            core: { user_results: { result: { core: { screen_name: "orig_user" } } } }
                                          }
                                        }
                                      }
                                    },
                                    core: { user_results: { result: { core: { screen_name: "plantegg" } } } }
                                  }
                                }
                              }
                            }
                          }
                        }
                      ]
                    }
                  ]
                }
              }
            }
          }
        }
      });
    }
  });

  const res = plain(await adapter({ screen_name: "plantegg" }));
  assert.deepEqual(res, {
    screen_name: "plantegg",
    user_id: "u42",
    count: 2,
    tweets: [
      {
        id: "t1",
        type: "tweet",
        author: "plantegg",
        url: "https://x.com/plantegg/status/t1",
        text: "long user tweet",
        likes: 11,
        retweets: 3,
        in_reply_to: "t0",
        created_at: "Wed Dec 16 01:00:00 +0000 2026"
      },
      {
        id: "t2",
        type: "retweet",
        author: "plantegg",
        url: "https://x.com/plantegg/status/t2",
        rt_author: "orig_user",
        text: "RT long text",
        likes: 99,
        retweets: 20,
        created_at: "Wed Dec 16 02:00:00 +0000 2026"
      }
    ]
  });
});

test("twitter/user preserves UserByScreenName HTTP error hint and not-found response", async () => {
  const { adapter: httpErrAdapter } = await loadTwitterAdapter("user", {
    fetch: async () => jsonResponse({}, false, 404)
  });
  assert.deepEqual(plain(await httpErrAdapter({ screen_name: "yan5xu" })), {
    error: "HTTP 404",
    hint: "queryId may have changed. Check network tab."
  });

  const { adapter: notFoundAdapter } = await loadTwitterAdapter("user", {
    fetch: async () => jsonResponse({ data: { user: {} } })
  });
  assert.deepEqual(plain(await notFoundAdapter({ screen_name: "missing_user" })), {
    error: "User not found",
    hint: "Check spelling: @missing_user"
  });
});

test("twitter/bookmarks deduplicates by rest_id and preserves name without type", async () => {
  const { adapter } = await loadTwitterAdapter("bookmarks", {
    fetch: async () =>
      jsonResponse({
        data: {
          bookmark_timeline_v2: {
            timeline: {
              instructions: [
                {
                  entries: [
                    {
                      content: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              rest_id: "b1",
                              note_tweet: { note_tweet_results: { result: { text: "first copy" } } },
                              legacy: { full_text: "truncated", favorite_count: 5, retweet_count: 1, created_at: "t1" },
                              core: { user_results: { result: { legacy: { screen_name: "alice", name: "Alice" } } } }
                            }
                          }
                        }
                      }
                    },
                    {
                      content: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              tweet: {
                                rest_id: "b1",
                                legacy: { full_text: "duplicate copy", favorite_count: 99, retweet_count: 99, created_at: "t2" },
                                core: { user_results: { result: { legacy: { screen_name: "alice", name: "Alice" } } } }
                              }
                            }
                          }
                        }
                      }
                    }
                  ]
                }
              ]
            }
          }
        }
      })
  });

  const res = plain(await adapter({}));
  assert.deepEqual(res, {
    count: 1,
    tweets: [
      {
        id: "b1",
        author: "alice",
        name: "Alice",
        url: "https://x.com/alice/status/b1",
        text: "first copy",
        likes: 5,
        retweets: 1,
        created_at: "t1"
      }
    ]
  });
  assert.equal("type" in res.tweets[0], false);
});

test("twitter/thread deduplicates across pages, keeps 9-flag features, and resolves queryId once", async () => {
  let findCalls = 0;
  const seenUrls = [];
  const { adapter } = await loadTwitterAdapter("thread", {
    onContextReady(ctx) {
      const orig = ctx.findGraphQLQueryId;
      ctx.findGraphQLQueryId = (...a) => {
        findCalls++;
        return orig(...a);
      };
    },
    fetch: async (url) => {
      seenUrls.push(url);
      if (seenUrls.length === 1) {
        return jsonResponse({
          data: {
            threaded_conversation_with_injections_v2: {
              instructions: [
                {
                  entries: [
                    {
                      content: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              rest_id: "100",
                              legacy: { full_text: "root", favorite_count: 10, retweet_count: 2, created_at: "t1" },
                              core: { user_results: { result: { legacy: { screen_name: "op", name: "OP" } } } }
                            }
                          }
                        }
                      }
                    },
                    {
                      content: {
                        entryType: "TimelineTimelineCursor",
                        cursorType: "Bottom",
                        value: "cursor-page-2"
                      }
                    }
                  ]
                }
              ]
            }
          }
        });
      }
      return jsonResponse({
        data: {
          threaded_conversation_with_injections_v2: {
            instructions: [
              {
                entries: [
                  {
                    content: {
                      items: [
                        {
                          item: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  rest_id: "100",
                                  legacy: { full_text: "duplicate root", favorite_count: 10, retweet_count: 2, created_at: "t1" },
                                  core: { user_results: { result: { legacy: { screen_name: "op" } } } }
                                }
                              }
                            }
                          }
                        },
                        {
                          item: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  tweet: {
                                    rest_id: "101",
                                    legacy: {
                                      full_text: "reply",
                                      favorite_count: 3,
                                      retweet_count: 0,
                                      in_reply_to_status_id_str: "100",
                                      created_at: "t2"
                                    },
                                    core: { user_results: { result: { core: { screen_name: "replier" } } } }
                                  }
                                }
                              }
                            }
                          }
                        }
                      ]
                    }
                  }
                ]
              }
            ]
          }
        }
      });
    }
  });

  const res = plain(await adapter({ tweet_id: "https://x.com/op/status/100" }));
  assert.equal(seenUrls.length, 2);
  assert.equal(findCalls, 1, "TweetDetail pagination must resolve queryId only once");
  const featsMatch = seenUrls[0].match(/features=([^&]+)/);
  const feats = JSON.parse(decodeURIComponent(featsMatch[1]));
  assert.equal(Object.keys(feats).length, 9);
  assert.equal(feats.longform_notetweets_inline_media_enabled, true);
  assert.equal(feats.responsive_web_graphql_exclude_directive_enabled, true);

  assert.deepEqual(res, {
    tweet_id: "100",
    count: 2,
    tweets: [
      {
        id: "100",
        author: "op",
        text: "root",
        url: "https://x.com/op/status/100",
        likes: 10,
        retweets: 2,
        created_at: "t1"
      },
      {
        id: "101",
        author: "replier",
        text: "reply",
        url: "https://x.com/replier/status/101",
        likes: 3,
        retweets: 0,
        in_reply_to: "100",
        created_at: "t2"
      }
    ]
  });
});

test("twitter/chat removes fixed 300ms polling and 500ms sleep and settles via MutationObserver", async () => {
  const chatSrc = await readTwitterFile("chat.js");
  assert.doesNotMatch(chatSrc, /setTimeout\s*\(\s*r\s*,\s*300\s*\)/, "chat.js must not poll every 300ms");
  assert.doesNotMatch(chatSrc, /setTimeout\s*\(\s*r\s*,\s*500\s*\)/, "chat.js must not unconditionally sleep 500ms");

  let activeObservers = 0;
  const observers = new Set();
  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._connected = false;
    }
    observe() {
      if (!this._connected) {
        this._connected = true;
        activeObservers++;
        observers.add(this);
      }
    }
    disconnect() {
      if (this._connected) {
        this._connected = false;
        activeObservers--;
        observers.delete(this);
      }
    }
  }
  const triggerMutation = () => {
    for (const obs of Array.from(observers)) {
      obs._cb([{ type: "childList" }], obs);
    }
  };

  // 1. Warm chat: dm-message-list and message-text already rendered -> settles < 150ms
  const warmMsgEl = {
    dataset: { testid: "message-text-warm1" },
    innerText: "Already decrypted",
    closest: () => null,
    parentElement: null
  };
  const warmMsgList = {
    querySelector: (sel) => (sel === 'a[href^="/"]' ? { getAttribute: () => "/bob" } : null),
    querySelectorAll: (sel) => (sel === '[data-testid^="message-text-"]' ? [warmMsgEl] : []),
    firstElementChild: null
  };

  const helperSrc = await readTwitterFile("_helper.js");
  const { body: chatBody } = parseMetaAndBody(chatSrc, "twitter/chat.js");

  const warmCtx = vm.createContext({
    document: {
      cookie: "ct0=test_ct0_token",
      body: {},
      querySelector: (sel) => {
        if (sel === '[data-testid="dm-message-list"]') return warmMsgList;
        if (sel === '[data-testid="dm-conversation-header"]') return { textContent: "Bob", querySelector: () => null };
        return null;
      },
      querySelectorAll: (sel) => (sel === '[data-testid^="message-text-"]' ? [warmMsgEl] : [])
    },
    window: { location: { pathname: "/i/chat/111-222" } },
    MutationObserver: MockMutationObserver,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    console
  });
  vm.runInContext(helperSrc, warmCtx, { filename: "twitter/_helper.js" });
  const warmChat = vm.runInContext("(" + chatBody + ")", warmCtx, { filename: "twitter/chat.js" });

  const tWarm = Date.now();
  const warmRes = plain(await warmChat({ conversation_id: "111-222" }));
  const warmElapsed = Date.now() - tWarm;
  assert.equal(warmRes.count, 1);
  assert.equal(warmRes.messages[0].text, "Already decrypted");
  assert.equal(activeObservers, 0, "Warm chat must disconnect all MutationObservers");
  assert.ok(warmElapsed < 150, `Expected warm twitter/chat < 150ms, got ${warmElapsed}ms`);

  // 2. Decrypting chat: container arrives at 20ms, message text mutates at 40ms -> captures decrypted text and disconnects
  let msgListReady = false;
  const decryptMsgEl = {
    dataset: { testid: "message-text-dec1" },
    innerText: "",
    closest: () => null,
    parentElement: null
  };
  const decryptMsgList = {
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '[data-testid^="message-text-"]' && decryptMsgEl.innerText ? [decryptMsgEl] : []),
    firstElementChild: null
  };
  const decCtx = vm.createContext({
    document: {
      cookie: "ct0=test_ct0_token",
      body: {},
      querySelector: (sel) => {
        if (sel === '[data-testid="dm-message-list"]') return msgListReady ? decryptMsgList : null;
        if (sel === '[data-testid="dm-conversation-header"]') return { textContent: "Carol", querySelector: () => null };
        return null;
      },
      querySelectorAll: (sel) => (sel === '[data-testid^="message-text-"]' && decryptMsgEl.innerText ? [decryptMsgEl] : [])
    },
    window: { location: { pathname: "/i/chat/333-444" } },
    MutationObserver: MockMutationObserver,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    console
  });
  vm.runInContext(helperSrc, decCtx, { filename: "twitter/_helper.js" });
  const decChat = vm.runInContext("(" + chatBody + ")", decCtx, { filename: "twitter/chat.js" });

  setTimeout(() => {
    msgListReady = true;
    triggerMutation();
  }, 20);
  setTimeout(() => {
    decryptMsgEl.innerText = "Decrypted secret";
    triggerMutation();
  }, 40);

  const tDec = Date.now();
  const decRes = plain(await decChat({ conversation_id: "333-444" }));
  const decElapsed = Date.now() - tDec;
  assert.equal(decRes.count, 1);
  assert.equal(decRes.messages[0].text, "Decrypted secret");
  assert.equal(activeObservers, 0, "Decrypting chat must disconnect all MutationObservers");
  assert.ok(decElapsed < 400, `Expected decrypting twitter/chat < 400ms, got ${decElapsed}ms`);
});

test("twitter/search caches Relay query IDs in window.__bbTwitterQueryCache, invalidates stale IDs on 404, and handles discovery failure", async () => {
  const makeSearchPayload = (id, text) => ({
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [
              {
                entries: [
                  {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            rest_id: id,
                            core: { user_results: { result: { core: { screen_name: "dev", name: "Dev" } } } },
                            details: { full_text: text, created_at_ms: 1797390890000 },
                            counts: { favorite_count: 1, retweet_count: 0 }
                          }
                        }
                      }
                    }
                  }
                ]
              }
            ]
          }
        }
      }
    }
  });

  // 1. 5 sequential post-rotation searches: bundle fetches drop from 5*3 to 1*3 and 404s drop from 5 to 1
  const BUNDLE_URLS = [
    "https://abs.twimg.com/responsive-web/client-web/chunk1.js",
    "https://abs.twimg.com/responsive-web/client-web/chunk2.js",
    "https://abs.twimg.com/responsive-web/client-web/chunk3.js"
  ];
  let activeQueryId = "NewRotatedId1234567890";
  let bundleFetches = 0;
  let gql404Count = 0;
  let gql200Count = 0;

  const { adapter, context } = await loadTwitterAdapter("search", {
    performance: {
      getEntriesByType: () => BUNDLE_URLS.map((name) => ({ name }))
    },
    fetch: async (url) => {
      if (url.startsWith("https://abs.twimg.com/")) {
        bundleFetches++;
        if (url.endsWith("chunk3.js")) {
          return {
            ok: true,
            status: 200,
            text: async () => "params:{id:`" + activeQueryId + "`,metadata:{},name:`SearchByRawQuery`}"
          };
        }
        return { ok: true, status: 200, text: async () => "/* unrelated chunk */" };
      }
      if (url.includes("/" + activeQueryId + "/SearchByRawQuery")) {
        gql200Count++;
        return jsonResponse(makeSearchPayload("t-" + gql200Count, "ok-" + gql200Count));
      }
      gql404Count++;
      return jsonResponse({}, false, 404);
    }
  });

  for (let i = 0; i < 5; i++) {
    const res = plain(await adapter({ query: "q" + i, count: "5" }));
    assert.equal(res.count, 1);
  }
  assert.equal(bundleFetches, 3, "5 sequential post-rotation searches must fetch bundles only once (1 * N)");
  assert.equal(gql404Count, 1, "5 sequential post-rotation searches must hit 404 only once");
  assert.equal(gql200Count, 5);
  assert.equal(context.window.__bbTwitterQueryCache.queryIds.SearchByRawQuery, "NewRotatedId1234567890");

  // 2. Mid-session rotation: cached ID returns 404 -> invalidates stale entry, rediscovers once, succeeds on retry
  activeQueryId = "SecondRotatedId9876543";
  const resRotated = plain(await adapter({ query: "rotated", count: "5" }));
  assert.equal(resRotated.count, 1);
  assert.equal(bundleFetches, 6, "Stale cache invalidation must rescan bundles once");
  assert.equal(gql404Count, 2, "Stale cache invalidation must hit 404 once before retrying");
  assert.equal(context.window.__bbTwitterQueryCache.queryIds.SearchByRawQuery, "SecondRotatedId9876543");

  // Subsequent search reuses the newly cached ID with 0 extra bundle fetches or 404s
  const resCachedAgain = plain(await adapter({ query: "after-rotate", count: "5" }));
  assert.equal(resCachedAgain.count, 1);
  assert.equal(bundleFetches, 6);
  assert.equal(gql404Count, 2);

  // 3. Discovery failure when performance.getEntriesByType is unavailable returns exact 404 error
  const { adapter: failAdapter } = await loadTwitterAdapter("search", {
    performance: {},
    fetch: async () => jsonResponse({}, false, 404)
  });
  const failRes = plain(await failAdapter({ query: "missing" }));
  assert.equal(failRes.error, "HTTP 404: x.com 的搜索查询已失效（SearchByRawQuery queryId 过期）");
  assert.match(failRes.hint, /请升级 bb-sites/);
});
