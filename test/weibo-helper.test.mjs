import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAdapter, plain, jsonResponse } from '../scripts/vm-test-harness.mjs';

function makeStatus(overrides = {}) {
  return {
    id: 1001,
    idstr: '1001',
    mblogid: 'Mb1001',
    text_raw: 'Raw post text',
    text: '<p>HTML &amp; text</p>',
    created_at: 'Mon Jan 01 00:00:00 +0800 2026',
    source: '<a href="#">iPhone&nbsp;16</a>',
    reposts_count: 2,
    comments_count: 3,
    attitudes_count: 4,
    isLongText: false,
    pic_num: 1,
    pic_ids: ['p1'],
    pic_infos: { p1: { large: { url: 'https://img.example/p1.jpg' } } },
    user: {
      id: 42,
      screen_name: 'Alice',
      verified: true,
      verified_reason: 'Engineer',
      followers_count: 999
    },
    retweeted_status: {
      id: 2002,
      idstr: '2002',
      mblogid: 'Mb2002',
      text_raw: 'Retweet raw',
      reposts_count: 5,
      comments_count: 6,
      attitudes_count: 7,
      user: { id: 99, screen_name: 'Bob' }
    },
    ...overrides
  };
}

test('weibo/comments strips HTML and preserves custom 404/API hints', async () => {
  const fn = await loadAdapter('weibo/comments.js', {
    fetch: async () => jsonResponse({
      ok: 1,
      total_number: 1,
      max_id: 555,
      data: [{
        id: 1,
        idstr: 'c1',
        text: '<span>Hello &lt;world&gt;</span>',
        user: { id: 7, screen_name: 'Carol' },
        created_at: 'now',
        like_count: 9,
        total_number: 2
      }]
    })
  });
  const res = plain(await fn({ id: '12345' }));
  assert.equal(res.count, 1);
  assert.equal(res.comments[0].text, 'Hello <world>');
  assert.equal(res.comments[0].likes_count, 9);

  const fn404 = await loadAdapter('weibo/comments.js', {
    fetch: async () => jsonResponse({}, { ok: false, status: 404 })
  });
  assert.deepEqual(plain(await fn404({ id: '12345' })), {
    error: 'HTTP 404',
    hint: 'Post not found'
  });
});

test('weibo/favorites maps statuses in JSON and markdown format', async () => {
  const fn = await loadAdapter('weibo/favorites.js', {
    fetch: async () => jsonResponse({ ok: 1, data: [makeStatus()] })
  });
  const jsonRes = plain(await fn({ page: 1 }));
  assert.equal(jsonRes.count, 1);
  assert.equal(jsonRes.posts[0].source, 'iPhone 16');
  assert.deepEqual(jsonRes.posts[0].retweeted, {
    id: '2002',
    text: 'Retweet raw',
    user: 'Bob',
    likes_count: 7
  });

  const mdRes = await fn({ page: 1, format: 'md' });
  assert.equal(typeof mdRes, 'string');
  assert.match(mdRes, /Alice/);
  assert.match(mdRes, /Retweet raw/);
});

test('weibo/feed maps statuses with counts retweet variant', async () => {
  const fn = await loadAdapter('weibo/feed.js', {
    globals: {
      document: {
        querySelector: () => ({
          __vue_app__: {
            config: { globalProperties: { $store: { state: { config: { config: { uid: '42' } } } } } }
          }
        })
      }
    },
    fetch: async () => jsonResponse({ ok: 1, statuses: [makeStatus()] })
  });
  const res = plain(await fn({}));
  assert.equal(res.count, 1);
  assert.deepEqual(res.statuses[0].retweeted, {
    id: '2002',
    text: 'Retweet raw',
    user: 'Bob',
    reposts_count: 5,
    comments_count: 6,
    likes_count: 7
  });
});

test('weibo/hot returns trending items and preserves HTTP error hint', async () => {
  const fn = await loadAdapter('weibo/hot.js', {
    fetch: async () => jsonResponse({
      ok: 1,
      data: {
        band_list: [{ word: 'TopicA', num: 12345, label_name: '热', category: 'Tech', realpos: 1 }]
      }
    })
  });
  const res = plain(await fn({ count: 5 }));
  assert.equal(res.count, 1);
  assert.equal(res.items[0].word, 'TopicA');
  assert.equal(res.items[0].rank, 1);

  const fnErr = await loadAdapter('weibo/hot.js', {
    fetch: async () => jsonResponse({}, { ok: false, status: 403 })
  });
  assert.deepEqual(plain(await fnErr({})), { error: 'HTTP 403', hint: 'Not logged in?' });
});

test('weibo/likes extracts UID from Vuex config and maps likes', async () => {
  const urls = [];
  const fn = await loadAdapter('weibo/likes.js', {
    globals: {
      document: {
        querySelector: () => ({
          __vue_app__: {
            config: { globalProperties: { $store: { state: { config: { config: { uid: '777' } } } } } }
          }
        })
      }
    },
    fetch: async (url) => {
      urls.push(url);
      return jsonResponse({ ok: 1, data: { list: [makeStatus()] } });
    }
  });
  const res = plain(await fn({}));
  assert.equal(res.uid, '777');
  assert.equal(res.count, 1);
  assert.match(urls[0], /uid=777/);
});

test('weibo/me reads Vuex config and maps user profile + detail', async () => {
  const fn = await loadAdapter('weibo/me.js', {
    globals: {
      document: {
        querySelector: () => ({
          __vue_app__: {
            config: {
              globalProperties: {
                $store: {
                  state: {
                    config: {
                      config: {
                        uid: '42',
                        user: {
                          id: 42,
                          screen_name: 'Alice',
                          gender: 'f',
                          followers_count: 100,
                          friends_count: 50,
                          statuses_count: 10,
                          verified: true,
                          avatar_hd: 'https://img.example/a.jpg'
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        })
      }
    },
    fetch: async () => jsonResponse({
      ok: 1,
      data: { ip_location: 'Beijing', birthday: '2000-01-01', sunshine_credit: { level: '信用极好' } }
    })
  });
  const res = plain(await fn({}));
  assert.equal(res.id, 42);
  assert.equal(res.gender, 'female');
  assert.equal(res.ip_location, 'Beijing');
  assert.equal(res.credit, '信用极好');
});

test('weibo/post fetches longtext and maps full retweet + extended user', async () => {
  const fn = await loadAdapter('weibo/post.js', {
    fetch: async (url) => {
      if (url.includes('/statuses/show')) {
        return jsonResponse(makeStatus({ isLongText: true }));
      }
      return jsonResponse({ ok: 1, data: { longTextContent: 'Full long text!' } });
    }
  });
  const res = plain(await fn({ id: 'Mb1001' }));
  assert.equal(res.text, 'Full long text!');
  assert.deepEqual(res.pics, ['https://img.example/p1.jpg']);
  assert.equal(res.user.followers_count, 999);
  assert.equal(res.retweeted.mblogid, 'Mb2002');
  assert.equal(res.retweeted.user.screen_name, 'Bob');
});

test('weibo/user fetches profile by uid and maps verified_reason', async () => {
  const fn = await loadAdapter('weibo/user.js', {
    fetch: async (url) => {
      if (url.includes('/profile/info')) {
        return jsonResponse({
          ok: 1,
          data: {
            user: {
              id: 123,
              screen_name: 'Dev',
              gender: 'm',
              followers_count: 10,
              friends_count: 5,
              statuses_count: 2,
              verified: true,
              verified_reason: 'Tech'
            }
          }
        });
      }
      return jsonResponse({ ok: 1, data: { company: 'Acme' } });
    }
  });
  const res = plain(await fn({ id: '123' }));
  assert.equal(res.id, 123);
  assert.equal(res.gender, 'male');
  assert.equal(res.verified_reason, 'Tech');
  assert.equal(res.company, 'Acme');
});

test('weibo/user_posts maps posts without user object and with basic retweet', async () => {
  const fn = await loadAdapter('weibo/user_posts.js', {
    fetch: async () => jsonResponse({ ok: 1, data: { list: [makeStatus()], total: 1 } })
  });
  const res = plain(await fn({ uid: '42', page: 1 }));
  assert.equal(res.count, 1);
  assert.equal(res.posts[0].user, undefined);
  assert.equal(res.posts[0].url, 'https://weibo.com/42/Mb1001');
  assert.deepEqual(res.posts[0].retweeted, {
    id: '2002',
    text: 'Retweet raw',
    user: 'Bob'
  });
});
