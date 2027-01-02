import test from "node:test";
import assert from "node:assert/strict";
import { loadAdapter, plain, jsonResponse } from "../scripts/vm-test-harness.mjs";

const YT_CFG = {
  INNERTUBE_API_KEY: "test-key",
  INNERTUBE_CONTEXT: { client: { clientName: "WEB", clientVersion: "2.20260101" } },
};

function makeLockup(id, title, rows, duration) {
  return {
    contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
    contentId: id,
    metadata: {
      lockupMetadataViewModel: {
        title: { content: title },
        metadata: {
          contentMetadataViewModel: {
            metadataRows: rows.map((parts) => ({
              metadataParts: parts.map((content) => ({ text: { content } })),
            })),
          },
        },
      },
    },
    contentImage: {
      thumbnailViewModel: {
        overlays: [
          {
            thumbnailBottomOverlayViewModel: {
              badges: [{ thumbnailBadgeViewModel: { text: duration } }],
            },
          },
        ],
      },
    },
  };
}

test("youtube/channel resolves handle, fetches browse API, and extracts lockupViewModel videos", async () => {
  const requests = [];
  const adapter = await loadAdapter("youtube/channel.js", {
    fetch: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      if (url.includes("/youtubei/v1/navigation/resolve_url")) {
        return jsonResponse({ endpoint: { browseEndpoint: { browseId: "UC123" } } });
      }
      return jsonResponse({
        metadata: {
          channelMetadataRenderer: {
            externalId: "UC123",
            title: "Test Channel",
            vanityChannelUrl: "https://www.youtube.com/@testchan",
            description: "Channel bio",
            channelUrl: "https://www.youtube.com/channel/UC123",
            keywords: "tech",
            isFamilySafe: true,
          },
        },
        header: {
          pageHeaderRenderer: {
            content: {
              pageHeaderViewModel: {
                metadata: {
                  contentMetadataViewModel: {
                    metadataRows: [{ metadataParts: [{ text: { content: "100K subscribers" } }] }],
                  },
                },
              },
            },
          },
        },
        contents: {
          twoColumnBrowseResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  title: "Home",
                  selected: true,
                  content: {
                    sectionListRenderer: {
                      contents: [
                        {
                          itemSectionRenderer: {
                            contents: [
                              {
                                shelfRenderer: {
                                  content: {
                                    horizontalListRenderer: {
                                      items: [
                                        {
                                          lockupViewModel: makeLockup(
                                            "vid12345678",
                                            "Demo Video",
                                            [["10K views", "2 days ago"]],
                                            "12:34"
                                          ),
                                        },
                                      ],
                                    },
                                  },
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      });
    },
    globals: {
      window: { ytcfg: { data_: YT_CFG } },
      location: { href: "https://www.youtube.com/" },
    },
  });

  const res = plain(await adapter({ id: "@testchan", count: "5" }));
  assert.equal(requests.length, 2);
  assert.equal(res.channelId, "UC123");
  assert.equal(res.subscriberCount, "100K subscribers");
  assert.equal(res.recentVideoCount, 1);
  assert.deepEqual(res.recentVideos[0], {
    videoId: "vid12345678",
    title: "Demo Video",
    duration: "12:34",
    viewsAndTime: "10K views | 2 days ago",
    url: "https://www.youtube.com/watch?v=vid12345678",
  });
});

test("youtube/comments extracts continuation token from ytInitialData or next API and maps comments", async () => {
  const commentPayload = {
    onResponseReceivedEndpoints: [
      {
        reloadContinuationItemsCommand: {
          continuationItems: [
            { commentsHeaderRenderer: { countText: { runs: [{ text: "42 Comments" }] } } },
          ],
        },
      },
    ],
    frameworkUpdates: {
      entityBatchUpdate: {
        mutations: [
          {
            payload: {
              commentEntityPayload: {
                properties: { content: { content: "Great video!" }, publishedTime: "1 day ago" },
                author: { displayName: "Alice", channelId: "UCa" },
                toolbar: { likeCountNotliked: "5", replyCount: "1" },
              },
            },
          },
        ],
      },
    },
  };

  const watchNext = {
    contents: {
      twoColumnWatchNextResults: {
        results: {
          results: {
            contents: [
              {
                itemSectionRenderer: {
                  targetId: "comments-section",
                  contents: [
                    {
                      continuationItemRenderer: {
                        continuationEndpoint: { continuationCommand: { token: "tok-123" } },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };

  // Path 1: ytInitialData on current watch page
  const pageCalls = [];
  const adapterOnPage = await loadAdapter("youtube/comments.js", {
    fetch: async (url, init) => {
      pageCalls.push(JSON.parse(init.body));
      return jsonResponse(commentPayload);
    },
    globals: {
      window: { ytcfg: { data_: YT_CFG }, ytInitialData: watchNext },
      location: { href: "https://www.youtube.com/watch?v=d56mG7DezGs" },
    },
  });
  const res1 = plain(await adapterOnPage({}));
  assert.equal(pageCalls.length, 1);
  assert.equal(pageCalls[0].continuation, "tok-123");
  assert.equal(res1.videoId, "d56mG7DezGs");
  assert.equal(res1.fetchedCount, 1);
  assert.equal(res1.comments[0].author, "Alice");

  // Path 2: API lookup when not on page
  const apiCalls = [];
  const adapterViaApi = await loadAdapter("youtube/comments.js", {
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      apiCalls.push(body);
      if (body.videoId) return jsonResponse(watchNext);
      return jsonResponse(commentPayload);
    },
    globals: {
      window: { ytcfg: { data_: YT_CFG } },
      location: { href: "https://www.youtube.com/" },
    },
  });
  const res2 = plain(await adapterViaApi({ id: "d56mG7DezGs" }));
  assert.equal(apiCalls.length, 2);
  assert.equal(res2.fetchedCount, 1);
  assert.equal(res2.commentCountText, "42 Comments");
});

test("youtube/feed parses ytInitialData home feed and Innertube API subscriptions feed", async () => {
  const lockup = makeLockup("abc12345678", "Feed Video", [["ChannelOne"], ["5K views", "3 hours ago"]], "8:15");
  const feedData = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                richGridRenderer: {
                  contents: [{ richItemRenderer: { content: { lockupViewModel: lockup } } }],
                },
              },
            },
          },
        ],
      },
    },
  };

  // Home page ytInitialData path
  const homeAdapter = await loadAdapter("youtube/feed.js", {
    fetch: async () => {
      throw new Error("should not fetch on home page");
    },
    globals: {
      window: { ytcfg: { data_: YT_CFG }, ytInitialData: feedData },
      location: { pathname: "/", href: "https://www.youtube.com/" },
      document: { cookie: "" },
    },
  });
  const homeRes = plain(await homeAdapter({ type: "home" }));
  assert.equal(homeRes.source, "page");
  assert.equal(homeRes.videoCount, 1);
  assert.equal(homeRes.videos[0].channel, "ChannelOne");
  assert.equal(homeRes.videos[0].duration, "8:15");

  // Subscriptions API path
  let seenBrowseId = null;
  const subsAdapter = await loadAdapter("youtube/feed.js", {
    fetch: async (url, init) => {
      seenBrowseId = JSON.parse(init.body).browseId;
      return jsonResponse(feedData);
    },
    globals: {
      window: { ytcfg: { data_: YT_CFG } },
      location: { pathname: "/feed/subscriptions", href: "https://www.youtube.com/feed/subscriptions" },
      document: { cookie: "" },
    },
  });
  const subsRes = plain(await subsAdapter({ type: "subscriptions" }));
  assert.equal(seenBrowseId, "FEsubscriptions");
  assert.equal(subsRes.source, "api");
  assert.equal(subsRes.videoCount, 1);
});

test("youtube/video extracts like count and comment token on both ytInitialData and API paths", async () => {
  const watchNext = {
    contents: {
      twoColumnWatchNextResults: {
        results: {
          results: {
            contents: [
              {
                videoPrimaryInfoRenderer: {
                  title: { runs: [{ text: "Video Title" }] },
                  viewCount: { videoViewCountRenderer: { viewCount: { simpleText: "1,000 views" } } },
                  dateText: { simpleText: "Jan 1, 2026" },
                  videoActions: {
                    menuRenderer: {
                      topLevelButtons: [
                        {
                          segmentedLikeDislikeButtonViewModel: {
                            likeButtonViewModel: {
                              likeButtonViewModel: {
                                toggleButtonViewModel: {
                                  toggleButtonViewModel: {
                                    defaultButtonViewModel: {
                                      buttonViewModel: { title: "1.2K" },
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      ],
                    },
                  },
                },
              },
              {
                videoSecondaryInfoRenderer: {
                  owner: {
                    videoOwnerRenderer: {
                      title: { runs: [{ text: "Creator" }] },
                      subscriberCountText: { simpleText: "50K subscribers" },
                      navigationEndpoint: { browseEndpoint: { browseId: "UC9", canonicalBaseUrl: "/@creator" } },
                    },
                  },
                },
              },
              {
                itemSectionRenderer: {
                  targetId: "comments-section",
                  contents: [
                    {
                      continuationItemRenderer: {
                        continuationEndpoint: { continuationCommand: { token: "ctok-9" } },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };

  // Path 1: On video page
  const onPageAdapter = await loadAdapter("youtube/video.js", {
    fetch: async () => {
      throw new Error("should not fetch on video page");
    },
    globals: {
      window: {
        ytcfg: { data_: YT_CFG },
        ytInitialData: watchNext,
        ytInitialPlayerResponse: {
          videoDetails: {
            videoId: "d56mG7DezGs",
            title: "Video Title",
            author: "Creator",
            channelId: "UC9",
            lengthSeconds: "125",
            viewCount: "1000",
          },
        },
      },
      location: { href: "https://www.youtube.com/watch?v=d56mG7DezGs" },
    },
  });
  const res1 = plain(await onPageAdapter({}));
  assert.equal(res1.likes, "1.2K");
  assert.equal(res1._commentContinuationToken, "ctok-9");
  assert.equal(res1.durationFormatted, "2:05");

  // Path 2: Via next API
  const apiAdapter = await loadAdapter("youtube/video.js", {
    fetch: async () => jsonResponse(watchNext),
    globals: {
      window: { ytcfg: { data_: YT_CFG } },
      location: { href: "https://www.youtube.com/" },
    },
  });
  const res2 = plain(await apiAdapter({ id: "d56mG7DezGs" }));
  assert.equal(res2.likes, "1.2K");
  assert.equal(res2.title, "Video Title");
  assert.equal(res2.channel, "Creator");
});
