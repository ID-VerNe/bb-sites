# Contributing to bb-sites

## Writing an Adapter

Each adapter is a single `.js` file in `<platform>/command.js`.

### Structure

```javascript
/* @meta
{
  "name": "platform/search",
  "description": "搜索示例内容 (Search example items: title, url)",
  "domain": "example.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Max results (default 10)"}
  },
  "readOnly": true,
  "example": "bb-browser site platform/search \"test\" 10"
}
*/
async function(args) {
  // Your code runs in the browser page context
  // document, window, fetch with cookies — all available
}
```

#### `@meta` Contract

- **Required fields**: `name` (must match `<platform>/<command>`), `description`, `domain`, `args` (object), `readOnly` (boolean), and `example` (non-empty CLI invocation string).
- **Optional fields**: `startPath` (same-origin path used when the root path redirects away or to a login page).
- **Bilingual `description`**: Must include both Chinese text and parenthesized English keywords (`{中文动作} ({English keywords}: {core fields})`), enforced by `scripts/catalog.mjs`.
- **Canonical search & limit args**:
  - Every `*/search.js` adapter must declare `query` (required) and `count` (optional) in `@meta.args` — never `keyword`, `q`, `max`, or `limit`.
  - List/paginated adapters must use `count` — never `max` or `limit`.
  - Migrated adapters should keep backward-compatible runtime fallbacks (e.g., `args.query || args.keyword`, `args.count ?? args.max ?? args.limit`) so existing callers do not break.

### Shared `_helper.js` Modules

When multiple adapters under the same `<platform>/` directory share auth headers, GraphQL query discovery, challenge detection, or concurrency utilities, place them in `<platform>/_helper.js` (for example: `twitter/_helper.js`, `instagram/_helper.js`, `xiaohongshu/_helper.js`, `linuxdo/_helper.js`, `hackernews/_helper.js`, `xueqiu/_helper.js`).

At runtime, `bb-browser` prepends `<platform>/_helper.js` before each sibling adapter inside an async IIFE wrapper. `_helper.js` files are validated by `scripts/validate-adapters.mjs` and must:

- Be non-empty and contain plain JS declarations/functions (no ES module `import` or `export` statements).
- **Not** include a `/* @meta ... */` header (they are not standalone adapters).
- Compile cleanly both standalone and when concatenated with every sibling `<platform>/<command>.js` inside the runtime wrapper.

### Tier Guide

| Tier | Auth | Example | Time |
|------|------|---------|------|
| 1 | Cookie only | Reddit, GitHub, V2EX | ~1 min |
| 2 | Bearer + CSRF | Twitter/X | ~3 min |
| 3 | Webpack/internal | XHS, Douyin | ~10 min |

## Resilient Patterns

Websites change frequently. Use these patterns to make adapters survive updates.

### Pattern 1: Structural DOM Extraction (not CSS classes)

CSS class names change often. Use semantic HTML elements instead.

```javascript
// ❌ Fragile: depends on CSS class
const items = doc.querySelectorAll('div.g');

// ✅ Resilient: semantic elements
const h3s = doc.querySelectorAll('h3');
for (const h3 of h3s) {
  const a = h3.closest('a');
  if (!a) continue;
  const link = a.getAttribute('href');
  if (!link || !link.startsWith('http')) continue;
  const title = h3.textContent.trim();

  // Walk up to find result container
  let container = a;
  while (container.parentElement && container.parentElement.tagName !== 'BODY') {
    const sibs = [...container.parentElement.children];
    if (sibs.filter(s => s.querySelector('h3')).length > 1) break;
    container = container.parentElement;
  }

  // Find snippet outside the link block
  const linkBlock = a.closest('div') || a;
  let snippet = '';
  for (const sp of container.querySelectorAll('span')) {
    if (linkBlock.contains(sp)) continue;
    const t = sp.textContent.trim();
    if (t.length > 30 && t !== title) { snippet = t; break; }
  }
  results.push({ title, url: link, snippet });
}
```

### Pattern 2: Dynamic Webpack Module Discovery (not hardcoded IDs)

SPA sites (Twitter/X, XHS, Douyin) bundle code with webpack. Module IDs change on every deploy.

```javascript
// Step 1: Get webpack require function
let __webpack_require__;
const chunkId = '__bb_' + Date.now();
window.webpackChunk_twitter_responsive_web.push(
  [[chunkId], {}, (req) => { __webpack_require__ = req; }]
);

// Step 2: Find module by source code signature (NOT by ID)
let targetFn;
for (const id of Object.keys(__webpack_require__.m)) {
  const src = __webpack_require__.m[id].toString();
  if (src.includes('some.stable.string') && src.includes('exportName:')) {
    targetFn = __webpack_require__(id).exportName;
    break;
  }
}

// Step 3: Find GraphQL queryId by operationName
let queryId;
for (const id of Object.keys(__webpack_require__.m)) {
  const src = __webpack_require__.m[id].toString();
  const m = src.match(/queryId:"([^"]+)",operationName:"SearchTimeline"/);
  if (m) { queryId = m[1]; break; }
}
```

**Choosing signatures:**
- Use **business strings** (domain names, API paths) not variable names
- Combine **multiple features** (`includes('A') && includes('B')`)
- For GraphQL: `operationName` is stable, `queryId` changes → use former to find latter

### Pattern 3: Error Handling

```javascript
// Always validate args first
if (!args.query) return {error: 'Missing argument: query'};

// Check auth
const csrf = document.cookie.match(/ct0=([^;]+)/)?.[1];
if (!csrf) return {error: 'No CSRF token', hint: 'Please log in to x.com first.'};

// Check dynamic discovery
if (!queryId) return {
  error: 'Cannot find queryId for SearchTimeline',
  hint: 'Twitter GraphQL schema may have changed.'
};

// HTTP errors
if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'API may have changed'};
```

Keywords `401`, `403`, `unauthorized`, `login`, `sign in` in error/hint trigger automatic login prompts.

## Security Hardening

- **Validate and encode all URL inputs**: Never interpolate raw `args.*` values directly into URL paths or query strings. Validate IDs, slugs, and URLs against strict allowlists/regexes (rejecting `..`, `/`, protocol-relative `//`, and unexpected origins before issuing any `fetch`), encode dynamic path segments with `encodeURIComponent(...)`, and build query strings with `URLSearchParams`. These rules are checked by `test/url-security.test.mjs`.
- **Use inert `DOMParser` for HTML parsing**: Parse fetched or untrusted HTML with `new DOMParser().parseFromString(html, 'text/html')` instead of assigning to `element.innerHTML`, avoiding unintended resource loads or script/event-handler execution.

## Performance Guidelines

- **Parallelize independent requests**: Use `Promise.all` / `Promise.allSettled` for independent fetches instead of serial `await` loops.
- **Bound fan-out concurrency**: Cap concurrent fan-out requests (e.g., max concurrency of 4, as in `hackernews/_helper.js` and `test/bounded-concurrency.test.mjs`) to avoid overwhelming the browser tab or triggering rate limits.
- **Batch pagination & cap traversal budgets**: Batch page requests where the API supports it, enforce upper bounds on recursive traversal/comment fetching (e.g., `hackernews/thread.js` comment budget), and prefer bounded short polling (e.g., 50ms intervals with a timeout cap) over fixed long `setTimeout` sleeps.

## Testing & Local Validation

Run all three CI checks locally before opening a PR (zero external dependencies — Node.js 20+ built-ins only):

```bash
# 1. Validate all adapters (@meta + syntax) and _helper.js runtime wrappers
node scripts/validate-adapters.mjs

# 2. Regenerate README.md & README.zh-CN.md if you added/renamed adapters, then verify sync
node scripts/catalog.mjs
node scripts/catalog.mjs --check

# 3. Run standalone contract, helper, URL-security, DOMParser, and adapter unit tests
node --test
```

To test live in `bb-browser`, copy your adapter to `~/.bb-browser/sites/<platform>/` (local overrides take priority over community adapters; remove the override once verified):

```bash
mkdir -p ~/.bb-browser/sites/myplatform
cp myplatform/command.js ~/.bb-browser/sites/myplatform/

bb-browser site myplatform/command "test" --json
```

## Submitting

1. Fork `ID-VerNe/bb-sites` and branch from `main`
2. Add or update your adapter file(s) and unit tests
3. Run `node scripts/catalog.mjs` if you added or renamed adapters, and verify `node scripts/validate-adapters.mjs`, `node scripts/catalog.mjs --check`, and `node --test` all pass
4. Open a PR against `ID-VerNe/bb-sites:main` with title: `feat(platform): add command-name adapter`
