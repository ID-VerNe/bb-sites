# bb-sites

[bb-browser](https://github.com/ID-VerNe/bb-browser) 的社区网站适配器 — 把网站变成 CLI 命令。

每个适配器是一个 JS 函数，通过 `bb-browser eval` 在你的浏览器里运行。浏览器已经登录了 — 不需要 API key，不需要偷 Cookie，不需要反爬。

[English](README.md) · [中文](README.zh-CN.md)

<!-- BEGIN:CATALOG_SUMMARY -->
> **152 个适配器**，覆盖 **51 个平台** — 持续增长中。
<!-- END:CATALOG_SUMMARY -->

## 快速开始

```bash
bb-browser site update                     # 安装/更新适配器
bb-browser site list                       # 列出所有命令
bb-browser site reddit/me                  # 运行命令
bb-browser site reddit/thread <url>        # 带参数运行
```

## 适配器列表

<!-- BEGIN:CATALOG_TABLES -->
### 🔍 搜索引擎

| 平台 | 命令 | 说明 |
|------|------|------|
| Google | `google/search` | Google 搜索 |
| 百度 | `baidu/search` | 百度搜索 |
| Bing | `bing/search` | Bing 搜索 |
| DuckDuckGo | `duckduckgo/search` | DuckDuckGo 搜索（HTML 轻量版） |
| 搜狗 | `sogou/weixin` | 搜狗微信文章搜索 |

### 📰 新闻资讯

| 平台 | 命令 | 说明 |
|------|------|------|
| BBC | `bbc/news` | BBC 新闻头条（RSS）或搜索 |
| 路透社 | `reuters/search` | 路透社新闻搜索 |
| 今日头条 | `toutiao/hot`, `toutiao/search` | 头条搜索、热榜 |
| 36氪 | `36kr/newsflash` | 36氪 7×24 快讯 |
| 搜狐号 | `sohu/user`, `sohu/user_posts` | 搜狐号用户资料与近期文章 |

### 💬 社交媒体

| 平台 | 命令 | 说明 |
|------|------|------|
| Twitter/X | `twitter/bookmarks`, `twitter/chat`, `twitter/following`, `twitter/for_you`, `twitter/notifications`, `twitter/reply`, `twitter/search`, `twitter/thread`, `twitter/tweets`, `twitter/user` | 用户资料、时间线、推文线程、搜索、书签、私信、通知与回复 |
| Reddit | `reddit/context`, `reddit/hot`, `reddit/me`, `reddit/posts`, `reddit/search`, `reddit/thread` | 用户信息、热门帖子、搜索、发帖列表、讨论树、评论链 |
| Instagram | `instagram/comment`, `instagram/comments`, `instagram/follow`, `instagram/followers`, `instagram/following`, `instagram/like`, `instagram/messages`, `instagram/notifications`, `instagram/post`, `instagram/profile`, `instagram/search`, `instagram/send-message`, `instagram/thread`, `instagram/unfollow`, `instagram/user-posts` | 用户资料、帖子、评论、点赞、关注、私信、搜索、通知 |
| 微博 | `weibo/comments`, `weibo/favorites`, `weibo/feed`, `weibo/hot`, `weibo/likes`, `weibo/me`, `weibo/post`, `weibo/user`, `weibo/user_posts` | 完整微博支持 — 资料、热搜、时间线、发帖、评论、点赞、收藏 |
| 微博 (手机版) | `m_weibo/comments`, `m_weibo/feed`, `m_weibo/hot`, `m_weibo/me`, `m_weibo/search`, `m_weibo/user`, `m_weibo/user_posts` | 移动端优化版 — 基于稳定的 JSON 接口 |
| 虎扑 | `hupu/hot` | 虎扑步行街热帖 |

### 💻 技术开发

| 平台 | 命令 | 说明 |
|------|------|------|
| GitHub | `github/fork`, `github/issue-create`, `github/issues`, `github/me`, `github/pr-create`, `github/repo` | 用户信息、仓库、Issue、PR、Fork |
| Hacker News | `hackernews/thread`, `hackernews/top` | 热门文章、帖子 + 评论树 |
| Stack Overflow | `stackoverflow/search` | 搜索问答 |
| CSDN | `csdn/search` | CSDN 技术文章搜索 |
| 博客园 | `cnblogs/search` | 博客园技术文章搜索 |
| npm | `npm/search` | 搜索 npm 包 |
| PyPI | `pypi/package`, `pypi/search` | 搜索 & 查看 Python 包详情 |
| arXiv | `arxiv/search` | 搜索学术论文 |
| Dev.to | `devto/search` | 搜索 Dev.to 文章 |
| V2EX | `v2ex/hot`, `v2ex/latest`, `v2ex/topic` | 最热/最新主题、主题详情 + 回复 |
| Linux.do | `linuxdo/hot`, `linuxdo/latest`, `linuxdo/topic` | Linux.do 热门/最新主题与详情 |
| OpenRouter | `openrouter/model`, `openrouter/models` | AI 模型搜索与供应商价格/性能查询 |

### 🎬 影音娱乐

| 平台 | 命令 | 说明 |
|------|------|------|
| YouTube | `youtube/channel`, `youtube/comments`, `youtube/feed`, `youtube/search`, `youtube/transcript`, `youtube/video` | 搜索、视频详情、评论、频道、Feed、字幕文稿 |
| B站 | `bilibili/comments`, `bilibili/feed`, `bilibili/history`, `bilibili/me`, `bilibili/opus`, `bilibili/popular`, `bilibili/ranking`, `bilibili/search`, `bilibili/trending`, `bilibili/user-opus`, `bilibili/video` | 完整 B站 支持 — 资料、搜索、视频、评论、动态、图文、排行榜 |
| IMDb | `imdb/search` | IMDb 电影搜索 |
| Genius | `genius/search` | 歌曲/歌词搜索 |
| 豆瓣 | `douban/comments`, `douban/movie`, `douban/movie-hot`, `douban/movie-top`, `douban/search`, `douban/top250` | 豆瓣电影 — 搜索、详情、排行、Top 250、短评 |
| 起点中文网 | `qidian/search` | 小说搜索 |
| 小宇宙 | `xiaoyuzhoufm/episode`, `xiaoyuzhoufm/podcast` | 小宇宙播客与单集详情 |

### 💼 求职招聘

| 平台 | 命令 | 说明 |
|------|------|------|
| BOSS直聘 | `boss/detail`, `boss/search` | 搜索职位、查看 JD 详情 |
| LinkedIn | `linkedin/profile`, `linkedin/search` | 用户 Profile、帖子搜索 |

### 💰 财经股票

| 平台 | 命令 | 说明 |
|------|------|------|
| 东方财富 | `eastmoney/news`, `eastmoney/stock` | 股票实时行情、财经新闻 |
| 雪球 | `xueqiu/feed`, `xueqiu/hot`, `xueqiu/hot-stock`, `xueqiu/search`, `xueqiu/stock`, `xueqiu/watchlist` | 雪球股票行情、搜索、自选股、热门股与动态 |
| Yahoo Finance | `yahoo-finance/quote` | 美股行情（AAPL, TSLA 等） |
| 英为财情 | `investing/chart`, `investing/earnings`, `investing/gainers`, `investing/history`, `investing/losers`, `investing/revenue`, `investing/search` | 英为财情：行情图表、历史行情、财报日历、涨跌幅榜与标的搜索 |

### 📱 数码科技

| 平台 | 命令 | 说明 |
|------|------|------|
| GSMArena | `gsmarena/search` | 手机参数搜索 |
| Product Hunt | `producthunt/today` | 今日热门产品 |
| 什么值得买 | `smzdm/search` | 什么值得买好价搜索 |

### 📚 知识百科

| 平台 | 命令 | 说明 |
|------|------|------|
| 维基百科 | `wikipedia/search`, `wikipedia/summary` | 搜索、页面摘要 |
| 知乎 | `zhihu/hot`, `zhihu/me`, `zhihu/question`, `zhihu/search` | 用户信息、热榜、问答、搜索 |
| Open Library | `openlibrary/search` | 图书搜索 |

### 🌐 生活服务

| 平台 | 命令 | 说明 |
|------|------|------|
| 有道翻译 | `youdao/translate` | 翻译/词典查询 |
| 携程 | `ctrip/search` | 目的地景点搜索 |

### 🗨️ 社区应用

| 平台 | 命令 | 说明 |
|------|------|------|
| 即刻 | `jike/feed`, `jike/search` | 推荐 Feed、搜索动态 |
| 小红书 | `xiaohongshu/comments`, `xiaohongshu/feed`, `xiaohongshu/me`, `xiaohongshu/note`, `xiaohongshu/search`, `xiaohongshu/user_posts` | 完整小红书支持 — 资料、首页流、搜索、笔记详情、评论、用户笔记 |
<!-- END:CATALOG_TABLES -->

> 小红书适配器现采用 Pinia store 状态、页面内路由与 SSR 状态解析的混合方案，避免依赖在现网不再稳定触发的旧 XHR 路径。

## 使用示例

```bash
# 搜索
bb-browser site google/search "bb-browser"
bb-browser site duckduckgo/search "Claude Code"

# 社交媒体
bb-browser site twitter/search "claude code"
bb-browser site twitter/tweets plantegg
bb-browser site reddit/thread https://reddit.com/r/programming/comments/...
bb-browser site weibo/hot

# 技术调研
bb-browser site github/repo ID-VerNe/bb-browser
bb-browser site hackernews/top 10
bb-browser site stackoverflow/search "python async await"
bb-browser site arxiv/search "large language model"
bb-browser site npm/search "react state management"

# 影音娱乐
bb-browser site youtube/transcript dQw4w9WgXcQ
bb-browser site bilibili/search 编程
bb-browser site douban/top250

# 财经股票
bb-browser site yahoo-finance/quote AAPL
bb-browser site eastmoney/stock 贵州茅台

# 求职
bb-browser site boss/search "AI agent"
bb-browser site linkedin/search "AI agent"

# 翻译
bb-browser site youdao/translate hello
```

## 小红书使用说明

运行以下命令前，请先打开一个已登录的 `https://www.xiaohongshu.com` 标签页：

- `xiaohongshu/me` 直接读取当前用户 store，不再假设 `/user/me` 一定会触发。
- `xiaohongshu/feed` 读取首页信息流 store，并缓存 `note_id -> xsec_token` 映射供后续命令复用。
- `xiaohongshu/search` 导航到真实搜索路由，等待当前 `search/notes` 响应，支持站点原生排序选项（如 `latest`、`likes`、`comments`、`collects`）。
- `xiaohongshu/note` 与 `xiaohongshu/comments` 需要有效的 `xsec_token`：可直接传完整笔记 URL，或先运行 `feed`、`search`、`user_posts` 写入当前会话缓存。
- `xiaohongshu/user_posts` 解析主页 SSR 状态，不依赖旧请求假设。

## 开发适配器

运行 `bb-browser guide` 查看完整开发流程，或阅读 [SKILL.md](SKILL.md)、[CONTRIBUTING.md](CONTRIBUTING.md) 与 [DESIGN.md](DESIGN.md)。

```javascript
/* @meta
{
  "name": "platform/search",
  "description": "搜索示例内容 (Search example items: title, url)",
  "domain": "www.example.com",
  "args": {
    "query": {"required": true, "description": "搜索关键词"},
    "count": {"required": false, "description": "返回条数上限（默认 10）"}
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

## 贡献

详见 [CONTRIBUTING.md](CONTRIBUTING.md)（包含 `@meta` 必填字段、搜索/列表参数规范、共享 `_helper.js` 模块、URL/HTML 安全规范与性能准则）。

提交 PR 前请在本地运行 CI 校验；新增或重命名适配器后请同步更新 README 目录：

```bash
node scripts/validate-adapters.mjs   # 校验 @meta、JS 语法与 _helper.js 包装编译
node scripts/catalog.mjs             # 重新生成 README.md 与 README.zh-CN.md 目录表格
node scripts/catalog.mjs --check     # 校验双语描述与 README 同步状态
node --test                          # 运行契约、helper、URL 安全与适配器单元测试
```

```bash
# 方式 A：使用 gh CLI
gh repo fork ID-VerNe/bb-sites --clone
cd bb-sites && git checkout -b feat-mysite
# 添加适配器文件，并运行上方校验与目录同步命令
git push -u origin feat-mysite
gh pr create --repo ID-VerNe/bb-sites --base main

# 方式 B：使用 bb-browser（不需要 gh）
bb-browser site github/fork ID-VerNe/bb-sites
git clone https://github.com/你的用户名/bb-sites && cd bb-sites
git checkout -b feat-mysite
# 添加适配器文件，并运行上方校验与目录同步命令
git push -u origin feat-mysite
bb-browser site github/pr-create ID-VerNe/bb-sites --title "feat(mysite): 添加适配器" --head "你的用户名:feat-mysite"
```

## 私有适配器

私有适配器放在 `~/.bb-browser/sites/`，同名时优先于社区适配器。

```
~/.bb-browser/
├── sites/          # 私有适配器（优先）
│   └── internal/
│       └── deploy.js
└── bb-sites/       # 本仓库（bb-browser site update）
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
    ├── ...          # 51 个平台目录
    └── qidian/
```
