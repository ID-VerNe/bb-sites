#!/usr/bin/env node
/**
 * Zero-dependency catalog validator and README generator for bb-sites.
 *
 * Usage:
 *   node scripts/catalog.mjs          Validate all adapters and update README.md & README.zh-CN.md
 *   node scripts/catalog.mjs --check  Validate all adapters and fail if READMEs are out of sync
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HELPER_FILENAME, isSiteDir } from "./adapter-validation.mjs";

const CJK_RE = /[\u4e00-\u9fff]/;
const EN_PAREN_RE = /\([^)]*[A-Za-z]{2,}[^)]*\)/;
const META_RE = /\/\*\s*@meta\s*\n([\s\S]*?)\*\//;

const CATEGORIES = [
  {
    id: "search",
    en: "### 🔍 Search Engines",
    zh: "### 🔍 搜索引擎",
    platforms: ["google", "baidu", "bing", "duckduckgo", "sogou"],
  },
  {
    id: "news",
    en: "### 📰 News & Media",
    zh: "### 📰 新闻资讯",
    platforms: ["bbc", "reuters", "toutiao", "36kr", "sohu"],
  },
  {
    id: "social",
    en: "### 💬 Social Media",
    zh: "### 💬 社交媒体",
    platforms: ["twitter", "reddit", "instagram", "weibo", "m_weibo", "hupu"],
  },
  {
    id: "tech",
    en: "### 💻 Tech & Dev",
    zh: "### 💻 技术开发",
    platforms: [
      "github",
      "hackernews",
      "stackoverflow",
      "csdn",
      "cnblogs",
      "npm",
      "pypi",
      "arxiv",
      "devto",
      "v2ex",
      "linuxdo",
      "openrouter",
    ],
  },
  {
    id: "entertainment",
    en: "### 🎬 Entertainment",
    zh: "### 🎬 影音娱乐",
    platforms: ["youtube", "bilibili", "imdb", "genius", "douban", "qidian", "xiaoyuzhoufm"],
  },
  {
    id: "jobs",
    en: "### 💼 Jobs & Career",
    zh: "### 💼 求职招聘",
    platforms: ["boss", "linkedin"],
  },
  {
    id: "finance",
    en: "### 💰 Finance",
    zh: "### 💰 财经股票",
    platforms: ["eastmoney", "xueqiu", "yahoo-finance", "investing"],
  },
  {
    id: "products",
    en: "### 📱 Digital & Products",
    zh: "### 📱 数码科技",
    platforms: ["gsmarena", "producthunt", "smzdm"],
  },
  {
    id: "knowledge",
    en: "### 📚 Knowledge & Reference",
    zh: "### 📚 知识百科",
    platforms: ["wikipedia", "zhihu", "openlibrary"],
  },
  {
    id: "lifestyle",
    en: "### 🌐 Lifestyle & Travel",
    zh: "### 🌐 生活服务",
    platforms: ["youdao", "ctrip"],
  },
  {
    id: "apps",
    en: "### 🗨️ Social Apps",
    zh: "### 🗨️ 社区应用",
    platforms: ["jike", "xiaohongshu"],
  },
];

const PLATFORM_INFO = {
  "36kr": {
    enName: "36Kr",
    zhName: "36氪",
    enDesc: "36Kr tech & startup newsflash",
    zhDesc: "36氪 7×24 快讯",
  },
  arxiv: {
    enName: "arXiv",
    zhName: "arXiv",
    enDesc: "Search academic papers",
    zhDesc: "搜索学术论文",
  },
  baidu: {
    enName: "Baidu",
    zhName: "百度",
    enDesc: "Baidu web search",
    zhDesc: "百度搜索",
  },
  bbc: {
    enName: "BBC",
    zhName: "BBC",
    enDesc: "BBC News headlines (RSS) or search",
    zhDesc: "BBC 新闻头条（RSS）或搜索",
  },
  bilibili: {
    enName: "Bilibili",
    zhName: "B站",
    enDesc: "Full Bilibili (B站) support — profile, search, videos, comments, feed, opus, rankings",
    zhDesc: "完整 B站 支持 — 资料、搜索、视频、评论、动态、图文、排行榜",
  },
  bing: {
    enName: "Bing",
    zhName: "Bing",
    enDesc: "Bing web search",
    zhDesc: "Bing 搜索",
  },
  boss: {
    enName: "BOSS Zhipin",
    zhName: "BOSS直聘",
    enDesc: "BOSS直聘 job search & JD details",
    zhDesc: "搜索职位、查看 JD 详情",
  },
  cnblogs: {
    enName: "cnblogs",
    zhName: "博客园",
    enDesc: "cnblogs (博客园) tech article search",
    zhDesc: "博客园技术文章搜索",
  },
  csdn: {
    enName: "CSDN",
    zhName: "CSDN",
    enDesc: "CSDN tech article search",
    zhDesc: "CSDN 技术文章搜索",
  },
  ctrip: {
    enName: "Ctrip",
    zhName: "携程",
    enDesc: "Ctrip (携程) destination & attraction search",
    zhDesc: "目的地景点搜索",
  },
  devto: {
    enName: "Dev.to",
    zhName: "Dev.to",
    enDesc: "Search Dev.to articles",
    zhDesc: "搜索 Dev.to 文章",
  },
  douban: {
    enName: "Douban",
    zhName: "豆瓣",
    enDesc: "Douban (豆瓣) movies — search, details, rankings, Top 250, reviews",
    zhDesc: "豆瓣电影 — 搜索、详情、排行、Top 250、短评",
  },
  duckduckgo: {
    enName: "DuckDuckGo",
    zhName: "DuckDuckGo",
    enDesc: "DuckDuckGo search (HTML lite)",
    zhDesc: "DuckDuckGo 搜索（HTML 轻量版）",
  },
  eastmoney: {
    enName: "Eastmoney",
    zhName: "东方财富",
    enDesc: "Eastmoney (东方财富) stock quotes & financial news",
    zhDesc: "股票实时行情、财经新闻",
  },
  genius: {
    enName: "Genius",
    zhName: "Genius",
    enDesc: "Song & lyrics search",
    zhDesc: "歌曲/歌词搜索",
  },
  github: {
    enName: "GitHub",
    zhName: "GitHub",
    enDesc: "User info, repos, issues, PRs, forks",
    zhDesc: "用户信息、仓库、Issue、PR、Fork",
  },
  google: {
    enName: "Google",
    zhName: "Google",
    enDesc: "Google web search",
    zhDesc: "Google 搜索",
  },
  gsmarena: {
    enName: "GSMArena",
    zhName: "GSMArena",
    enDesc: "Phone specs search",
    zhDesc: "手机参数搜索",
  },
  hackernews: {
    enName: "Hacker News",
    zhName: "Hacker News",
    enDesc: "Top stories, post + comment tree",
    zhDesc: "热门文章、帖子 + 评论树",
  },
  hupu: {
    enName: "Hupu",
    zhName: "虎扑",
    enDesc: "Hupu (虎扑) hot posts",
    zhDesc: "虎扑步行街热帖",
  },
  imdb: {
    enName: "IMDb",
    zhName: "IMDb",
    enDesc: "IMDb movie & TV search",
    zhDesc: "IMDb 电影搜索",
  },
  instagram: {
    enName: "Instagram",
    zhName: "Instagram",
    enDesc: "Profile, posts, comments, likes, follows, DMs, search, notifications",
    zhDesc: "用户资料、帖子、评论、点赞、关注、私信、搜索、通知",
  },
  investing: {
    enName: "Investing.com",
    zhName: "英为财情",
    enDesc: "Investing.com (英为财情) charts, history, earnings calendar, movers & instrument search",
    zhDesc: "英为财情：行情图表、历史行情、财报日历、涨跌幅榜与标的搜索",
  },
  jike: {
    enName: "Jike",
    zhName: "即刻",
    enDesc: "Jike (即刻) recommended feed & search",
    zhDesc: "推荐 Feed、搜索动态",
  },
  linkedin: {
    enName: "LinkedIn",
    zhName: "LinkedIn",
    enDesc: "LinkedIn profile & post search",
    zhDesc: "用户 Profile、帖子搜索",
  },
  linuxdo: {
    enName: "Linux.do",
    zhName: "Linux.do",
    enDesc: "Linux.do hot/latest topics and topic details",
    zhDesc: "Linux.do 热门/最新主题与详情",
  },
  m_weibo: {
    enName: "Mobile Weibo",
    zhName: "微博 (手机版)",
    enDesc: "Mobile-optimized Weibo (微博手机版) — resilient JSON APIs",
    zhDesc: "移动端优化版 — 基于稳定的 JSON 接口",
  },
  npm: {
    enName: "npm",
    zhName: "npm",
    enDesc: "Search npm packages",
    zhDesc: "搜索 npm 包",
  },
  openlibrary: {
    enName: "Open Library",
    zhName: "Open Library",
    enDesc: "Book search",
    zhDesc: "图书搜索",
  },
  openrouter: {
    enName: "OpenRouter",
    zhName: "OpenRouter",
    enDesc: "AI model catalog search & provider pricing/performance",
    zhDesc: "AI 模型搜索与供应商价格/性能查询",
  },
  producthunt: {
    enName: "Product Hunt",
    zhName: "Product Hunt",
    enDesc: "Today's top products",
    zhDesc: "今日热门产品",
  },
  pypi: {
    enName: "PyPI",
    zhName: "PyPI",
    enDesc: "Search & get Python package details",
    zhDesc: "搜索 & 查看 Python 包详情",
  },
  qidian: {
    enName: "Qidian",
    zhName: "起点中文网",
    enDesc: "Qidian (起点中文网) novel search",
    zhDesc: "小说搜索",
  },
  reddit: {
    enName: "Reddit",
    zhName: "Reddit",
    enDesc: "User info, hot posts, search, user posts, discussion trees, comment chains",
    zhDesc: "用户信息、热门帖子、搜索、发帖列表、讨论树、评论链",
  },
  reuters: {
    enName: "Reuters",
    zhName: "路透社",
    enDesc: "Reuters news search",
    zhDesc: "路透社新闻搜索",
  },
  smzdm: {
    enName: "SMZDM",
    zhName: "什么值得买",
    enDesc: "SMZDM (什么值得买) deals & discounts search",
    zhDesc: "什么值得买好价搜索",
  },
  sogou: {
    enName: "Sogou",
    zhName: "搜狗",
    enDesc: "Sogou WeChat article search",
    zhDesc: "搜狗微信文章搜索",
  },
  sohu: {
    enName: "Sohu",
    zhName: "搜狐号",
    enDesc: "Sohu (搜狐号) author profile & recent articles",
    zhDesc: "搜狐号用户资料与近期文章",
  },
  stackoverflow: {
    enName: "Stack Overflow",
    zhName: "Stack Overflow",
    enDesc: "Search questions",
    zhDesc: "搜索问答",
  },
  toutiao: {
    enName: "Toutiao",
    zhName: "今日头条",
    enDesc: "Toutiao (今日头条) search & trending",
    zhDesc: "头条搜索、热榜",
  },
  twitter: {
    enName: "Twitter/X",
    zhName: "Twitter/X",
    enDesc: "Profile, timelines, threads, search, bookmarks, DMs, notifications & reply",
    zhDesc: "用户资料、时间线、推文线程、搜索、书签、私信、通知与回复",
  },
  v2ex: {
    enName: "V2EX",
    zhName: "V2EX",
    enDesc: "Hot/latest topics, topic detail + replies",
    zhDesc: "最热/最新主题、主题详情 + 回复",
  },
  weibo: {
    enName: "Weibo",
    zhName: "微博",
    enDesc: "Full Weibo (微博) support — profile, trending, timeline, posts, comments, likes, favorites",
    zhDesc: "完整微博支持 — 资料、热搜、时间线、发帖、评论、点赞、收藏",
  },
  wikipedia: {
    enName: "Wikipedia",
    zhName: "维基百科",
    enDesc: "Search & page summaries",
    zhDesc: "搜索、页面摘要",
  },
  xiaohongshu: {
    enName: "Xiaohongshu",
    zhName: "小红书",
    enDesc: "Profile, feed, search, note details, comments, and user posts",
    zhDesc: "完整小红书支持 — 资料、首页流、搜索、笔记详情、评论、用户笔记",
  },
  xiaoyuzhoufm: {
    enName: "XiaoyuzhouFM",
    zhName: "小宇宙",
    enDesc: "XiaoyuzhouFM (小宇宙) podcast & episode details",
    zhDesc: "小宇宙播客与单集详情",
  },
  xueqiu: {
    enName: "Xueqiu",
    zhName: "雪球",
    enDesc: "Xueqiu (雪球) stock quotes, search, watchlist, hot stocks & feed",
    zhDesc: "雪球股票行情、搜索、自选股、热门股与动态",
  },
  "yahoo-finance": {
    enName: "Yahoo Finance",
    zhName: "Yahoo Finance",
    enDesc: "Stock quotes (AAPL, TSLA, etc.)",
    zhDesc: "美股行情（AAPL, TSLA 等）",
  },
  youdao: {
    enName: "Youdao",
    zhName: "有道翻译",
    enDesc: "Youdao (有道翻译) translation & dictionary",
    zhDesc: "翻译/词典查询",
  },
  youtube: {
    enName: "YouTube",
    zhName: "YouTube",
    enDesc: "Search, video details, comments, channels, feed, transcripts",
    zhDesc: "搜索、视频详情、评论、频道、Feed、字幕文稿",
  },
  zhihu: {
    enName: "Zhihu",
    zhName: "知乎",
    enDesc: "Zhihu (知乎) — user info, trending, Q&A, search",
    zhDesc: "用户信息、热榜、问答、搜索",
  },
};

export function isBilingualDescription(description) {
  if (typeof description !== "string" || !description.trim()) return false;
  return CJK_RE.test(description) && EN_PAREN_RE.test(description);
}

export function scanCatalog(repoRoot) {
  const entries = readdirSync(repoRoot, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const adapters = [];
  const errors = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !isSiteDir(entry.name)) {
      continue;
    }
    const platform = entry.name;
    const platformDir = join(repoRoot, platform);
    const files = readdirSync(platformDir)
      .filter((f) => f.endsWith(".js") && f !== HELPER_FILENAME && !f.startsWith("_"))
      .sort((a, b) => a.localeCompare(b));

    for (const file of files) {
      const relPath = `${platform}/${file}`;
      const fullPath = join(platformDir, file);
      const content = readFileSync(fullPath, "utf8");
      const match = content.match(META_RE);
      if (!match) {
        continue;
      }

      let meta;
      try {
        meta = JSON.parse(match[1]);
      } catch (err) {
        errors.push(`${relPath}: invalid @meta JSON (${err.message})`);
        continue;
      }

      const expectedName = `${platform}/${basename(file, ".js")}`;
      if (meta.name !== expectedName) {
        errors.push(`${relPath}: @meta.name "${meta.name}" does not match "${expectedName}"`);
      }
      if (typeof meta.domain !== "string" || !meta.domain.trim()) {
        errors.push(`${relPath}: missing @meta.domain`);
      }
      if (!isBilingualDescription(meta.description)) {
        errors.push(
          `${relPath}: @meta.description must be bilingual "{中文动作} ({English keywords}: {fields})"; got ${JSON.stringify(meta.description)}`,
        );
      }

      const body = content.slice(match.index + match[0].length).trim();
      try {
        // Validate JS syntax without executing the adapter body.
        new Function(`return (${body});`);
      } catch (err) {
        errors.push(`${relPath}: invalid JS syntax (${err.message})`);
      }

      adapters.push({
        platform,
        file,
        relPath,
        name: meta.name || expectedName,
        description: meta.description || "",
        domain: meta.domain || "",
        meta,
      });
    }
  }

  const byPlatform = new Map();
  for (const adapter of adapters) {
    if (!byPlatform.has(adapter.platform)) {
      byPlatform.set(adapter.platform, []);
    }
    byPlatform.get(adapter.platform).push(adapter);
  }
  for (const list of byPlatform.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  return { adapters, byPlatform, errors };
}

function renderSummary(catalog, lang) {
  const adapterCount = catalog.adapters.length;
  const platformCount = catalog.byPlatform.size;
  if (lang === "zh") {
    return `> **${adapterCount} 个适配器**，覆盖 **${platformCount} 个平台** — 持续增长中。`;
  }
  return `> **${adapterCount} adapters** across **${platformCount} platforms** — and growing.`;
}

function renderTables(catalog, lang) {
  const seen = new Set();
  const sections = [];

  const renderGroup = (heading, platformKeys) => {
    const present = platformKeys.filter((p) => catalog.byPlatform.has(p));
    if (present.length === 0) return;

    const lines = [heading, ""];
    if (lang === "zh") {
      lines.push("| 平台 | 命令 | 说明 |");
      lines.push("|------|------|------|");
    } else {
      lines.push("| Platform | Commands | Description |");
      lines.push("|----------|----------|-------------|");
    }

    for (const p of present) {
      seen.add(p);
      const list = catalog.byPlatform.get(p);
      const info = PLATFORM_INFO[p];
      const displayName = info ? (lang === "zh" ? info.zhName : info.enName) : p;
      const commands = list.map((a) => `\`${a.name}\``).join(", ");
      const desc = info
        ? lang === "zh"
          ? info.zhDesc
          : info.enDesc
        : list[0]?.description || "";
      lines.push(`| ${displayName} | ${commands} | ${desc} |`);
    }
    sections.push(lines.join("\n"));
  };

  for (const cat of CATEGORIES) {
    renderGroup(lang === "zh" ? cat.zh : cat.en, cat.platforms);
  }

  const remaining = [...catalog.byPlatform.keys()]
    .filter((p) => !seen.has(p))
    .sort((a, b) => a.localeCompare(b));
  if (remaining.length > 0) {
    renderGroup(lang === "zh" ? "### 🧩 其他平台" : "### 🧩 Other Platforms", remaining);
  }

  return sections.join("\n\n");
}

function replaceMarkerBlock(content, marker, replacement, filePath) {
  const beginTag = `<!-- BEGIN:${marker} -->`;
  const endTag = `<!-- END:${marker} -->`;
  const beginIdx = content.indexOf(beginTag);
  const endIdx = content.indexOf(endTag);
  if (beginIdx === -1 || endIdx === -1 || endIdx < beginIdx) {
    throw new Error(`${filePath}: missing marker pair ${beginTag} ... ${endTag}`);
  }
  const before = content.slice(0, beginIdx + beginTag.length);
  const after = content.slice(endIdx);
  return `${before}\n${replacement}\n${after}`;
}

function replaceTreeCount(content, platformCount, lang) {
  if (lang === "zh") {
    return content.replace(
      /(├── \.\.\.\s+# )\d+( 个平台目录)/,
      `$1${platformCount}$2`,
    );
  }
  return content.replace(
    /(├── \.\.\.\s+# )\d+( platform directories)/,
    `$1${platformCount}$2`,
  );
}

export function renderReadme(content, catalog, lang, filePath = "README") {
  let next = replaceMarkerBlock(content, "CATALOG_SUMMARY", renderSummary(catalog, lang), filePath);
  next = replaceMarkerBlock(next, "CATALOG_TABLES", renderTables(catalog, lang), filePath);
  next = replaceTreeCount(next, catalog.byPlatform.size, lang);
  return next;
}

export function runCatalog({ repoRoot, check = false }) {
  const catalog = scanCatalog(repoRoot);
  const errors = [...catalog.errors];
  const changedFiles = [];

  const targets = [
    { file: join(repoRoot, "README.md"), rel: "README.md", lang: "en" },
    { file: join(repoRoot, "README.zh-CN.md"), rel: "README.zh-CN.md", lang: "zh" },
  ];

  for (const target of targets) {
    const current = readFileSync(target.file, "utf8");
    const rendered = renderReadme(current, catalog, target.lang, target.rel);
    if (current !== rendered) {
      changedFiles.push(target.rel);
      if (check) {
        errors.push(`${target.rel} is out of date. Run: node scripts/catalog.mjs`);
      } else {
        writeFileSync(target.file, rendered, "utf8");
      }
    }
  }

  return {
    adapterCount: catalog.adapters.length,
    platformCount: catalog.byPlatform.size,
    changedFiles,
    errors,
  };
}

const isCli =
  process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isCli) {
  const check = process.argv.includes("--check");
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const result = runCatalog({ repoRoot, check });

  if (result.errors.length > 0) {
    for (const err of result.errors) {
      console.error(`ERROR: ${err}`);
    }
    process.exit(1);
  }

  const mode = check ? "verified" : "updated";
  const detail =
    result.changedFiles.length > 0 ? ` (${mode}: ${result.changedFiles.join(", ")})` : " (up to date)";
  console.log(
    `Catalog OK: ${result.adapterCount} adapters across ${result.platformCount} platforms${detail}`,
  );
}
