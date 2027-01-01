import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAdapter, plain, jsonResponse } from '../scripts/vm-test-harness.mjs';

function makeMblog(overrides = {}) {
  return {
    id: '5001',
    mblogid: 'Mb5001',
    text: '<span>Mobile &amp; post</span>',
    user: { id: 10, screen_name: 'Alice' },
    created_at: '1m ago',
    source: '<a>Android&nbsp;App</a>',
    reposts_count: 1,
    comments_count: 2,
    attitudes_count: 3,
    pic_num: 1,
    retweeted_status: {
      id: '6002',
      text: '<p>Quoted &lt;text&gt;</p>',
      user: { screen_name: 'Bob' }
    },
    ...overrides
  };
}

test('m_weibo/comments strips HTML, sends PWA headers, and preserves custom HTTP hint', async () => {
  let capturedInit;
  const fn = await loadAdapter('m_weibo/comments.js', {
    fetch: async (_url, init) => {
      capturedInit = init;
      return jsonResponse({
        ok: 1,
        data: {
          max_id: 99,
          data: [{
            id: 'c1',
            text: '<b>Nice &gt; great</b>',
            user: { id: 2, screen_name: 'Carol' },
            created_at: 'just now',
            like_count: 4,
            total_number: 1
          }]
        }
      });
    }
  });
  const res = plain(await fn({ id: '5001' }));
  assert.equal(capturedInit.headers['MWeibo-Pwa'], '1');
  assert.equal(capturedInit.headers['X-Requested-With'], 'XMLHttpRequest');
  assert.equal(res.comments[0].text, 'Nice > great');

  const fnErr = await loadAdapter('m_weibo/comments.js', {
    fetch: async () => jsonResponse({}, { ok: false, status: 404 })
  });
  assert.deepEqual(plain(await fnErr({ id: '5001' })), {
    error: 'HTTP 404',
    hint: 'Post might not exist or need login'
  });
});

test('m_weibo/feed maps posts with user and retweet, and preserves Not logged in hints', async () => {
  const fn = await loadAdapter('m_weibo/feed.js', {
    fetch: async () => jsonResponse({ ok: 1, data: { statuses: [makeMblog()] } })
  });
  const res = plain(await fn({ page: 2 }));
  assert.equal(res.page, 2);
  assert.equal(res.posts[0].text, 'Mobile & post');
  assert.equal(res.posts[0].user, 'Alice');
  assert.equal(res.posts[0].uid, 10);
  assert.deepEqual(res.posts[0].retweeted, {
    id: '6002',
    text: 'Quoted <text>',
    user: 'Bob'
  });

  const fnApiErr = await loadAdapter('m_weibo/feed.js', {
    fetch: async () => jsonResponse({ ok: 0, msg: 'login required' })
  });
  assert.deepEqual(plain(await fnApiErr({})), {
    error: 'API error: login required',
    hint: 'Not logged in?'
  });
});

test('m_weibo/hot fetches trending items and returns error without hint on failure', async () => {
  const fn = await loadAdapter('m_weibo/hot.js', {
    fetch: async () => jsonResponse({
      ok: 1,
      data: {
        cards: [{
          card_group: [{ desc: 'Hot1', desc_extr: '50000', icon_desc: '热', scheme: 'https://m.weibo.cn/search?q=Hot1' }]
        }]
      }
    })
  });
  const res = plain(await fn({ count: 10 }));
  assert.equal(res.count, 1);
  assert.equal(res.items[0].word, 'Hot1');

  const fnErr = await loadAdapter('m_weibo/hot.js', {
    fetch: async () => jsonResponse({}, { ok: false, status: 500 })
  });
  assert.deepEqual(plain(await fnErr({})), { error: 'HTTP 500' });
});

test('m_weibo/me checks login config and maps user profile', async () => {
  const fn = await loadAdapter('m_weibo/me.js', {
    fetch: async (url) => {
      if (url === '/api/config') {
        return jsonResponse({ ok: 1, data: { login: true, uid: '123' } });
      }
      return jsonResponse({
        ok: 1,
        data: {
          userInfo: {
            id: 123,
            screen_name: 'Me',
            gender: 'm',
            followers_count: 50,
            follow_count: 20,
            statuses_count: 5,
            verified: false,
            profile_image_url: 'https://img.example/me.jpg'
          }
        }
      });
    }
  });
  const res = plain(await fn({}));
  assert.equal(res.id, 123);
  assert.equal(res.gender, 'male');
  assert.equal(res.following_count, 20);
  assert.equal(res.profile_url, 'https://m.weibo.cn/u/123');

  const fnNotLoggedIn = await loadAdapter('m_weibo/me.js', {
    fetch: async () => jsonResponse({ ok: 1, data: { login: false } })
  });
  assert.deepEqual(plain(await fnNotLoggedIn({})), {
    error: 'Not logged in',
    hint: 'Please log in to m.weibo.cn first'
  });

  const fnUserHttpErr = await loadAdapter('m_weibo/me.js', {
    fetch: async (url) => {
      if (url === '/api/config') {
        return jsonResponse({ ok: 1, data: { login: true, uid: '123' } });
      }
      return jsonResponse({}, { ok: false, status: 502 });
    }
  });
  assert.deepEqual(plain(await fnUserHttpErr({})), {
    error: 'HTTP 502 when fetching user info'
  });
});

test('m_weibo/search maps both card_group and direct mblog cards without retweet field', async () => {
  const fn = await loadAdapter('m_weibo/search.js', {
    fetch: async () => jsonResponse({
      ok: 1,
      data: {
        cards: [
          { card_group: [{ mblog: makeMblog({ id: '1' }) }] },
          { mblog: makeMblog({ id: '2' }) }
        ]
      }
    })
  });
  const res = plain(await fn({ query: 'test', count: 5 }));
  assert.equal(res.count, 2);
  assert.equal(res.posts[0].id, '1');
  assert.equal(res.posts[1].id, '2');
  assert.equal(res.posts[0].retweeted, undefined);
});

test('m_weibo/user maps profile with tabs', async () => {
  const fn = await loadAdapter('m_weibo/user.js', {
    fetch: async () => jsonResponse({
      ok: 1,
      data: {
        userInfo: {
          id: 456,
          screen_name: 'Target',
          gender: 'f',
          followers_count: 100,
          follow_count: 10,
          statuses_count: 3,
          verified: true,
          verified_reason: 'Author',
          avatar_hd: 'https://img.example/t.jpg'
        },
        tabsInfo: { tabs: [{ title: 'Weibo', containerid: '107603456' }] }
      }
    })
  });
  const res = plain(await fn({ uid: '456' }));
  assert.equal(res.id, 456);
  assert.equal(res.gender, 'female');
  assert.deepEqual(res.tabs, [{ title: 'Weibo', containerid: '107603456' }]);
});

test('m_weibo/user_posts maps card_type 9 posts without user/uid and with retweet', async () => {
  const fn = await loadAdapter('m_weibo/user_posts.js', {
    fetch: async () => jsonResponse({
      ok: 1,
      data: {
        cards: [
          { card_type: 9, mblog: makeMblog({ id: '99' }) },
          { card_type: 11, mblog: makeMblog({ id: '100' }) }
        ]
      }
    })
  });
  const res = plain(await fn({ uid: '456', page: 1 }));
  assert.equal(res.count, 1);
  assert.equal(res.posts[0].id, '99');
  assert.equal(res.posts[0].user, undefined);
  assert.equal(res.posts[0].uid, undefined);
  assert.deepEqual(res.posts[0].retweeted, {
    id: '6002',
    text: 'Quoted <text>',
    user: 'Bob'
  });
});
