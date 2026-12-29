/* @meta
{
  "name": "github/repo",
  "description": "获取 GitHub 仓库详情 (Get GitHub repository details: full_name, description, stars, forks, language)",
  "domain": "github.com",
  "args": {
    "repo": {"required": true, "description": "owner/repo format (e.g. ID-VerNe/bb-browser)", "pattern": "^(?!\\.{1,2}/)[A-Za-z0-9._-]+/(?!\\.{1,2}$)[A-Za-z0-9._-]+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site github/repo ID-VerNe/bb-browser"
}
*/

async function(args) {
  const parsed = parseGitHubRepo(args.repo, {
    missingHint: 'Use owner/repo format',
    invalidError: 'Invalid repo format',
    invalidHint: 'Use owner/repo format (e.g. ID-VerNe/bb-browser)'
  });
  if (parsed.error) return parsed;

  const url = parsed.webUrl;
  const resp = await fetch(url, {credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: resp.status === 404 ? 'Repo not found: ' + args.repo : 'GitHub error'};

  const html = await resp.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const desc = doc.querySelector('p.f4.my-3')?.textContent?.trim()
    || doc.querySelector('[itemprop="about"]')?.textContent?.trim() || null;

  const lang = doc.querySelector('[itemprop="programmingLanguage"]')?.textContent?.trim() || null;

  const metaOG = {};
  doc.querySelectorAll('meta[property^="og:"]').forEach(el => {
    const prop = el.getAttribute('property')?.replace('og:', '');
    if (prop) metaOG[prop] = el.getAttribute('content');
  });

  const counters = {};
  doc.querySelectorAll('a[href$="/stargazers"] .Counter, a[href$="/forks"] .Counter, a[href$="/watchers"] .Counter').forEach(el => {
    const href = el.closest('a')?.getAttribute('href') || '';
    const val = el.getAttribute('title') || el.textContent?.trim() || '0';
    if (href.endsWith('/stargazers')) counters.stars = parseInt(val.replace(/,/g, ''), 10) || 0;
    if (href.endsWith('/forks')) counters.forks = parseInt(val.replace(/,/g, ''), 10) || 0;
  });

  const topicEls = doc.querySelectorAll('a.topic-tag');
  const topics = Array.from(topicEls).map(a => a.textContent.trim()).filter(Boolean);

  const licenseEl = doc.querySelector('a[href*="LICENSE"], a[data-analytics-event*="LICENSE"]');
  const license = licenseEl?.textContent?.trim() || null;

  return {
    full_name: args.repo,
    description: desc || metaOG.description || null,
    language: lang,
    url,
    stars: counters.stars ?? null,
    forks: counters.forks ?? null,
    topics: topics.length ? topics : null,
    license
  };
}
