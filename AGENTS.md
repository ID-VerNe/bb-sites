# bb-sites Agent 开发规范

## 维护仓库边界（强制）

- 社区 adapter 库只维护 fork **`ID-VerNe/bb-sites`**；上游 `epiral/bb-sites` 已停更，不再接收任何提交、PR 或 issue。
- 所有 issue、分支、PR、评审、合并都在 fork 内完成：分支从 `ID-VerNe/bb-sites:main`（`origin/main`）切出，PR 的 base 是 `ID-VerNe/bb-sites:main`；**禁止**向 `epiral/bb-sites` 开 issue/PR 或 push。
- `gh` 在 worktree 中可能默认解析到 upstream：每条 `gh` 命令都显式带 `--repo ID-VerNe/bb-sites`（跟踪 issue 在 `ID-VerNe/bb-browser` 时带 `--repo ID-VerNe/bb-browser`）。

## 分发方式（无构建 / 无发包）

- adapter 是纯运行时 JS（`<platform>/<command>.js`），**没有编译、打包或 npm 发布步骤**；合并进 fork `ID-VerNe/bb-sites:main` 就是发布。
- bb-browser 从 `~/.bb-browser/bb-sites` 读取社区 adapter：`site update` 与后台刷新都指向 `https://github.com/ID-VerNe/bb-sites.git`；daemon 每次 `site_run` / `site_list` 重新扫描目录，无需重启 daemon。
- 本地调试可在 `~/.bb-browser/sites/<platform>/<command>.js` 放同名覆盖文件（local 优先于 community）；测完删除，不要提交覆盖文件到仓库。
- 不要停止或重启用户/其他 session 正在运行的 daemon 或 Chrome。需要隔离验证时用独立 `BB_BROWSER_HOME` 加非默认 `--port` / `--cdp-port` 启一个隔离 daemon。

## Adapter 约定

- 每个 adapter 一个 JS 文件：顶部为 `/* @meta { ... } */`（合法 JSON），正文顶层为裸 `async function(args) { ... }` 表达式。
- `@meta` 必填：`name`（`platform/command`）、`description`（双语格式 `{中文动作} ({English keywords}: {fields})`，由 `scripts/catalog.mjs` 校验）、`domain`、`args`、`readOnly`、`example`；可选 `startPath`。
- `domain` 用于 daemon 自动复用/新开对应站点的 tab；`startPath` 是同源起始路径，仅在根路径会跳转到其他域名/登录页时需要（例如 `"/search?keyword="`、`"/v0/topstories.json"`）。跨源或非法值会被忽略。
- `"readOnly": true` 仅用于无副作用读取；有写操作（发帖/回复/提交）的 adapter 不要标只读（daemon 只对只读 adapter 做上下文丢失重试）。
- 代码运行在浏览器页面上下文：优先同源相对路径或当前页面 origin 的 API，避免跨域/CORS；站点脚本拦 `fetch` 时可用 `XMLHttpRequest`（`withCredentials`）。需要页面就绪时相对 URL 按当前页面路径解析。
- 失败返回 `{ error, hint?, action? }`：
  - `hint` / `action` 要给出可操作步骤，保留关键 URL；adapter 提供的 `hint` 优先于 CLI 的 403 登录兜底。
  - 错误文案避免无意触发旧登录启发式（`401|403|unauthorized|forbidden|not logged|login required|sign in|auth` 等词），除非确实要提示登录。
  - 区分「空结果」与「请求失败」：空结果返回 `count: 0` 的正常对象，不要伪装成错误。
- 同目录共享函数放 `<platform>/_helper.js`（如 `twitter/_helper.js`、`instagram/_helper.js`、`xiaohongshu/_helper.js`、`linuxdo/_helper.js`、`hackernews/_helper.js`、`xueqiu/_helper.js`；daemon 会把同目录 `_helper.js` 拼在 adapter 之前放入异步 IIFE 包装器执行）。`_helper.js` 不是独立 adapter，必须非空、禁止包含 `/* @meta ... */` 与 ES module `import`/`export` 语句，且须同时通过独立编译与拼入同目录每个 adapter 后的运行时包装器编译校验（由 `scripts/adapter-validation.mjs` 统一执行）。
- 平台支持范围：只维护 Windows 上可验证的行为；纯 macOS/Linux 问题不处理。

### 安全规范

- **输入校验与 URL 编码**：禁止将未校验的 `args.*` 直接拼入 URL 路径或查询串。对 ID、slug、URL 等参数先做格式白名单/正则校验（拒绝 `..`、意外 `/`、协议相对 `//` 及非预期域名，并在失败时直接返回错误不发起 `fetch`）；路径段统一使用 `encodeURIComponent(...)`，查询参数统一使用 `URLSearchParams`（由 `test/url-security.test.mjs` 覆盖）。
- **安全 HTML 解析**：解析不受信任的 HTML 必须使用惰性 `DOMParser`（`new DOMParser().parseFromString(html, 'text/html')`），禁止赋值给 `innerHTML`（例如 `linuxdo/topic.js` 与 `test/linuxdo-topic-domparser.test.mjs`）。

### 性能规范

- **并行化独立请求**：彼此无依赖的接口请求用 `Promise.all` / `Promise.allSettled` 并行执行，避免串行 `await` 循环。
- **有界扇出并发**：多条详情或树状抓取必须限制并发上限（如最大并发 4，参见 `hackernews/_helper.js` 与 `test/bounded-concurrency.test.mjs`）。
- **批量分页与预算上限**：分页拉取按需批量并发；递归遍历/评论树必须设置硬性数量预算上限（如 `hackernews/thread.js` 评论预算）；等待 DOM/路由就绪优先采用有超时上限的短轮询（如 50ms），避免固定长 `setTimeout` sleep。

### 搜索与列表类 Adapter 规范（Canonical Schema）

- **参数命名**：
  - 所有 `*/search.js` adapter 的 `@meta.args` 必须使用规范参数名 `query`（必填）与 `count`（可选），禁止声明 `keyword`、`q`、`max` 或 `limit`。
  - 列表/分页类 adapter 的条数上限参数统一使用 `count`，禁止声明 `max` 或 `limit`。
  - 向后兼容：迁移过的 adapter 正文需继续读取历史别名（如 `args.query || args.keyword`、`args.query || args.q`、`args.count ?? args.max ?? args.limit`），确保旧脚本不中断。
- **搜索结果结构**：
  - 搜索 adapter 正常返回对象应包含 `query`（查询词）、`count`（当前返回条目数，整数）以及结果列表字段（优先 `results`，或保留既有领域键名如 `posts` / `videos` / `notes` / `jobs` / `packages` / `books`）。
  - 迁移期间保留既有领域键名与兼容计数键（如 `youtube/search` 同时返回 `count` 与 `resultCount`，`instagram/search` 同时返回 `count` 与 `user_count`/`hashtag_count`）。
- **Pinix Carrier**：试点 adapter（如 `hackernews/top`、`hackernews/thread`、`reddit/search`、`reddit/thread`）继续返回 `{ __pinix_site_result, data }` 以兼容 `pinix-edge`；`bb-browser` 默认自动解包 `data` 并通过 `--raw-envelope` 暴露原始 carrier。

## 本地校验

- 与 `.github/workflows/ci.yml` 保持一致，提交前本地运行全部三条 CI 校验命令（均基于 `scripts/adapter-validation.mjs` 等零依赖 Node.js 内置模块）：
  - `node scripts/validate-adapters.mjs`：全量校验所有 adapter 的 `@meta` 必填字段与 JS 语法，以及所有 `<platform>/_helper.js`（含独立编译与拼入同目录 adapter 运行时 IIFE 包装的编译校验）。
  - `node scripts/catalog.mjs --check`：校验目录契约、双语描述与 `README.md` / `README.zh-CN.md` 同步状态（新增/重命名 adapter 后先运行 `node scripts/catalog.mjs` 重新生成 README）。
  - `node --test`：运行全部独立测试（含目录契约、helper 负例、URL 安全 lint、DOMParser 回归、并发上限与适配器单元测试；无需 `PINIX_EDGE_REPO`）。
- 语法：`node --check` 不能直接跑裸 `async function(args)` 文件；剥离 `@meta` 后用 `new Function('return (' + body + ')')` 或 `vm.Script` 校验，`JSON.parse` 校验 meta。
- 优先用无副作用的 VM/Node mock 覆盖成功、空结果、非 2xx、网络异常、挑战页/风控页、非法 JSON 等路径；能联网时再用真实页面/daemon 验证关键路径。
- 涉及 `startPath` / 页面就绪 / 错误提示的行为依赖 bb-browser fork `ID-VerNe/bb-browser`（daemon/CLI），不要在本仓库改 bb-browser 代码。

## 研发流程

1. **Issue**：工作项开在 fork（adapter 问题通常记录在 `ID-VerNe/bb-browser` issue；本仓库 issue 也可），写清根因、证据、验收标准。
2. **Worktree**：从 `origin/main` 开独立 worktree，分支 `fix/<issue>-slug`（文档 `docs/...`）。
3. **Plan 评论**：动手前在 issue 下贴实施计划与验证方式。
4. **实现与测试**：只改相关 adapter 文件；跑 VM mock 测试与可行的实测，记录命令与输出摘要。
5. **PR**：push 到 fork 后 `gh pr create --repo ID-VerNe/bb-sites --base main`（禁止对上游开 PR）；body 写清改动、根因、实测证据与依赖。
6. **独立评审**：由其他 agent / 人独立评审，逐条核对；有阻塞项回到第 4 步修改后复审。
7. **冲突检查**：合并前 rebase/merge 解决与 fork `main` 的冲突。
8. **合并**：评审通过且无冲突后在 fork 内合并（squash 或 merge），删除分支；若用户本机 `~/.bb-browser/bb-sites` 需要立即生效，运行 `bb-browser site update` 或等待下次 `site` 子命令后台刷新。
