# bb-sites

Community site adapters for [bb-browser](https://github.com/ID-VerNe/bb-browser) — turning websites into CLI commands.

Each site adapter is a JS function that runs inside your browser via `bb-browser eval`. The browser is already logged in — no API keys, no cookie extraction, no anti-bot bypass.

[English](README.md) · [中文](README.zh-CN.md)

<!-- BEGIN:CATALOG_SUMMARY -->
> **152 adapters** across **51 platforms** — and growing.
<!-- END:CATALOG_SUMMARY -->

## Quick Start

```bash
bb-browser site update                     # install/update site adapters
bb-browser site list                       # list available commands
bb-browser site reddit/me                  # run a command
bb-browser site reddit/thread <url>        # run with args
```

## Available Adapters

<!-- BEGIN:CATALOG_TABLES -->
### 🔍 Search Engines

| Platform | Commands | Description |
|----------|----------|-------------|
| Google | `google/search` | Google web search |
| Baidu | `baidu/search` | Baidu web search |
| Bing | `bing/search` | Bing web search |
| DuckDuckGo | `duckduckgo/search` | DuckDuckGo search (HTML lite) |
| Sogou | `sogou/weixin` | Sogou WeChat article search |

### 📰 News & Media

| Platform | Commands | Description |
|----------|----------|-------------|
| BBC | `bbc/news` | BBC News headlines (RSS) or search |
| Reuters | `reuters/search` | Reuters news search |
| Toutiao | `toutiao/hot`, `toutiao/search` | Toutiao (今日头条) search & trending |
| 36Kr | `36kr/newsflash` | 36Kr tech & startup newsflash |
| Sohu | `sohu/user`, `sohu/user_posts` | Sohu (搜狐号) author profile & recent articles |

### 💬 Social Media

| Platform | Commands | Description |
|----------|----------|-------------|
| Twitter/X | `twitter/bookmarks`, `twitter/chat`, `twitter/following`, `twitter/for_you`, `twitter/notifications`, `twitter/reply`, `twitter/search`, `twitter/thread`, `twitter/tweets`, `twitter/user` | Profile, timelines, threads, search, bookmarks, DMs, notifications & reply |
| Reddit | `reddit/context`, `reddit/hot`, `reddit/me`, `reddit/posts`, `reddit/search`, `reddit/thread` | User info, hot posts, search, user posts, discussion trees, comment chains |
| Instagram | `instagram/comment`, `instagram/comments`, `instagram/follow`, `instagram/followers`, `instagram/following`, `instagram/like`, `instagram/messages`, `instagram/notifications`, `instagram/post`, `instagram/profile`, `instagram/search`, `instagram/send-message`, `instagram/thread`, `instagram/unfollow`, `instagram/user-posts` | Profile, posts, comments, likes, follows, DMs, search, notifications |
| Weibo | `weibo/comments`, `weibo/favorites`, `weibo/feed`, `weibo/hot`, `weibo/likes`, `weibo/me`, `weibo/post`, `weibo/user`, `weibo/user_posts` | Full Weibo (微博) support — profile, trending, timeline, posts, comments, likes, favorites |
| Mobile Weibo | `m_weibo/comments`, `m_weibo/feed`, `m_weibo/hot`, `m_weibo/me`, `m_weibo/search`, `m_weibo/user`, `m_weibo/user_posts` | Mobile-optimized Weibo (微博手机版) — resilient JSON APIs |
| Hupu | `hupu/hot` | Hupu (虎扑) hot posts |

### 💻 Tech & Dev

| Platform | Commands | Description |
|----------|----------|-------------|
| GitHub | `github/fork`, `github/issue-create`, `github/issues`, `github/me`, `github/pr-create`, `github/repo` | User info, repos, issues, PRs, forks |
| Hacker News | `hackernews/thread`, `hackernews/top` | Top stories, post + comment tree |
| Stack Overflow | `stackoverflow/search` | Search questions |
| CSDN | `csdn/search` | CSDN tech article search |
| cnblogs | `cnblogs/search` | cnblogs (博客园) tech article search |
| npm | `npm/search` | Search npm packages |
| PyPI | `pypi/package`, `pypi/search` | Search & get Python package details |
| arXiv | `arxiv/search` | Search academic papers |
| Dev.to | `devto/search` | Search Dev.to articles |
| V2EX | `v2ex/hot`, `v2ex/latest`, `v2ex/topic` | Hot/latest topics, topic detail + replies |
| Linux.do | `linuxdo/hot`, `linuxdo/latest`, `linuxdo/topic` | Linux.do hot/latest topics and topic details |
| OpenRouter | `openrouter/model`, `openrouter/models` | AI model catalog search & provider pricing/performance |

### 🎬 Entertainment

| Platform | Commands | Description |
|----------|----------|-------------|
| YouTube | `youtube/channel`, `youtube/comments`, `youtube/feed`, `youtube/search`, `youtube/transcript`, `youtube/video` | Search, video details, comments, channels, feed, transcripts |
| Bilibili | `bilibili/comments`, `bilibili/feed`, `bilibili/history`, `bilibili/me`, `bilibili/opus`, `bilibili/popular`, `bilibili/ranking`, `bilibili/search`, `bilibili/trending`, `bilibili/user-opus`, `bilibili/video` | Full Bilibili (B站) support — profile, search, videos, comments, feed, opus, rankings |
| IMDb | `imdb/search` | IMDb movie & TV search |
| Genius | `genius/search` | Song & lyrics search |
| Douban | `douban/comments`, `douban/movie`, `douban/movie-hot`, `douban/movie-top`, `douban/search`, `douban/top250` | Douban (豆瓣) movies — search, details, rankings, Top 250, reviews |
| Qidian | `qidian/search` | Qidian (起点中文网) novel search |
| XiaoyuzhouFM | `xiaoyuzhoufm/episode`, `xiaoyuzhoufm/podcast` | XiaoyuzhouFM (小宇宙) podcast & episode details |

### 💼 Jobs & Career

| Platform | Commands | Description |
|----------|----------|-------------|
| BOSS Zhipin | `boss/detail`, `boss/search` | BOSS直聘 job search & JD details |
| LinkedIn | `linkedin/profile`, `linkedin/search` | LinkedIn profile & post search |

### 💰 Finance

| Platform | Commands | Description |
|----------|----------|-------------|
| Eastmoney | `eastmoney/news`, `eastmoney/stock` | Eastmoney (东方财富) stock quotes & financial news |
| Xueqiu | `xueqiu/feed`, `xueqiu/hot`, `xueqiu/hot-stock`, `xueqiu/search`, `xueqiu/stock`, `xueqiu/watchlist` | Xueqiu (雪球) stock quotes, search, watchlist, hot stocks & feed |
| Yahoo Finance | `yahoo-finance/quote` | Stock quotes (AAPL, TSLA, etc.) |
| Investing.com | `investing/chart`, `investing/earnings`, `investing/gainers`, `investing/history`, `investing/losers`, `investing/revenue`, `investing/search` | Investing.com (英为财情) charts, history, earnings calendar, movers & instrument search |

### 📱 Digital & Products

| Platform | Commands | Description |
|----------|----------|-------------|
| GSMArena | `gsmarena/search` | Phone specs search |
| Product Hunt | `producthunt/today` | Today's top products |
| SMZDM | `smzdm/search` | SMZDM (什么值得买) deals & discounts search |

### 📚 Knowledge & Reference

| Platform | Commands | Description |
|----------|----------|-------------|
| Wikipedia | `wikipedia/search`, `wikipedia/summary` | Search & page summaries |
| Zhihu | `zhihu/hot`, `zhihu/me`, `zhihu/question`, `zhihu/search` | Zhihu (知乎) — user info, trending, Q&A, search |
| Open Library | `openlibrary/search` | Book search |

### 🌐 Lifestyle & Travel

| Platform | Commands | Description |
|----------|----------|-------------|
| Youdao | `youdao/translate` | Youdao (有道翻译) translation & dictionary |
| Ctrip | `ctrip/search` | Ctrip (携程) destination & attraction search |

### 🗨️ Social Apps

| Platform | Commands | Description |
|----------|----------|-------------|
| Jike | `jike/feed`, `jike/search` | Jike (即刻) recommended feed & search |
| Xiaohongshu | `xiaohongshu/comments`, `xiaohongshu/feed`, `xiaohongshu/me`, `xiaohongshu/note`, `xiaohongshu/search`, `xiaohongshu/user_posts` | Profile, feed, search, note details, comments, and user posts |
<!-- END:CATALOG_TABLES -->

> Xiaohongshu adapters now use a mix of current Pinia store state, in-page routing, and SSR state parsing. This avoids relying on stale XHR paths that no longer fire consistently on the live site.

## Usage Examples

```bash
# Search the web
bb-browser site google/search "bb-browser"
bb-browser site duckduckgo/search "Claude Code"

# Social media
bb-browser site twitter/search "claude code"
bb-browser site twitter/tweets plantegg
bb-browser site reddit/thread https://reddit.com/r/programming/comments/...
bb-browser site weibo/hot

# Tech research
bb-browser site github/repo ID-VerNe/bb-browser
bb-browser site hackernews/top 10
bb-browser site stackoverflow/search "python async await"
bb-browser site arxiv/search "large language model"
bb-browser site npm/search "react state management"

# Entertainment
bb-browser site youtube/transcript dQw4w9WgXcQ
bb-browser site bilibili/search 编程
bb-browser site douban/top250

# Finance
bb-browser site yahoo-finance/quote AAPL
bb-browser site eastmoney/stock 贵州茅台

# Jobs
bb-browser site boss/search "AI agent"
bb-browser site linkedin/search "AI agent"

# Translate
bb-browser site youdao/translate hello
```

## Xiaohongshu Notes

Open a logged-in `https://www.xiaohongshu.com` tab before running these commands.

- `xiaohongshu/me` reads the current user store instead of assuming `/user/me` will always fire.
- `xiaohongshu/feed` reads the live home feed store and caches `note_id -> xsec_token` pairs for follow-up commands.
- `xiaohongshu/search` navigates to the real search route, waits for the current `search/notes` response, and supports the site's native sort options such as `latest`, `likes`, `comments`, and `collects`.
- `xiaohongshu/note` and `xiaohongshu/comments` need a valid `xsec_token`. Pass a full note URL, or call `feed`, `search`, or `user_posts` first so the current browser session has the token cached.
- `xiaohongshu/user_posts` parses the profile page SSR state instead of depending on old request assumptions.

Typical validation flow:

```bash
bb-browser site xiaohongshu/me
bb-browser site xiaohongshu/feed
bb-browser site xiaohongshu/search "穿搭"
bb-browser site xiaohongshu/note 6932814d000000001e034e67
bb-browser site xiaohongshu/comments 6932814d000000001e034e67
bb-browser site xiaohongshu/user_posts 67c99deb00000000070013e9
```

## Writing a Site Adapter

Run `bb-browser guide` for the full development workflow, or read [SKILL.md](SKILL.md), [CONTRIBUTING.md](CONTRIBUTING.md), and [DESIGN.md](DESIGN.md).

```javascript
/* @meta
{
  "name": "platform/search",
  "description": "搜索示例内容 (Search example items: title, url)",
  "domain": "www.example.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Max results (default 10)"}
  },
  "readOnly": true,
  "example": "bb-browser site platform/search \"test\" 10"
}
*/

async function(args) {
  const query = (args.query || '').trim();
  if (!query) return {error: 'Missing argument: query'};
  const count = Math.min(Math.max(parseInt(args.count, 10) || 10, 1), 50);
  const params = new URLSearchParams({q: query, limit: String(count)});
  const resp = await fetch('/api/search?' + params.toString(), {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'Not logged in?'};
  return await resp.json();
}
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for adapter conventions (`@meta` fields, canonical `query`/`count` args, shared `_helper.js` modules, URL/HTML security hardening, and performance budgets).

Before opening a PR, run the local CI checks and sync the README catalog if you added or renamed adapters:

```bash
node scripts/validate-adapters.mjs   # validate @meta, JS syntax, and _helper.js wrappers
node scripts/catalog.mjs             # regenerate README.md & README.zh-CN.md catalog tables
node scripts/catalog.mjs --check     # verify bilingual descriptions and README sync
node --test                          # run contract, helper, URL-security, and adapter unit tests
```

```bash
# Option A: with gh CLI
gh repo fork ID-VerNe/bb-sites --clone
cd bb-sites && git checkout -b feat-mysite
# add adapter files, then run validation & catalog sync above
git push -u origin feat-mysite
gh pr create --repo ID-VerNe/bb-sites --base main

# Option B: with bb-browser (no gh needed)
bb-browser site github/fork ID-VerNe/bb-sites
git clone https://github.com/YOUR_USER/bb-sites && cd bb-sites
git checkout -b feat-mysite
# add adapter files, then run validation & catalog sync above
git push -u origin feat-mysite
bb-browser site github/pr-create ID-VerNe/bb-sites --title "feat(mysite): add adapters" --head "YOUR_USER:feat-mysite"
```

## Private Adapters

Put private adapters in `~/.bb-browser/sites/`. They override community adapters with the same name.

```
~/.bb-browser/
├── sites/          # Your private adapters (priority)
│   └── internal/
│       └── deploy.js
└── bb-sites/       # This repo (bb-browser site update)
    ├── reddit/
    ├── twitter/
    ├── github/
    ├── youtube/
    ├── bilibili/
    ├── zhihu/
    ├── weibo/
    ├── douban/
    ├── xiaohongshu/
    ├── google/
    ├── ...          # 51 platform directories
    └── qidian/
```
