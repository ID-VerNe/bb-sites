/* @meta
{
  "name": "github/issues",
  "description": "获取 GitHub 仓库 Issue 列表 (Get GitHub repository issues list: number, title, state, author, labels)",
  "domain": "github.com",
  "args": {
    "repo": {"required": true, "description": "owner/repo format", "pattern": "^(?!\\.{1,2}/)[A-Za-z0-9._-]+/(?!\\.{1,2}$)[A-Za-z0-9._-]+$"},
    "state": {"required": false, "description": "open, closed, or all (default: open)", "pattern": "^(open|closed|all)$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site github/issues ID-VerNe/bb-browser"
}
*/

async function(args) {
  if (!args.repo) return {error: 'Missing argument: repo'};
  const repoMatch = String(args.repo).match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
  if (!repoMatch || repoMatch[1] === '.' || repoMatch[1] === '..' || repoMatch[2] === '.' || repoMatch[2] === '..') {
    return {error: 'Invalid argument: repo', hint: 'Use owner/repo format (e.g. ID-VerNe/bb-browser)'};
  }
  const state = args.state ? String(args.state) : 'open';
  if (state !== 'open' && state !== 'closed' && state !== 'all') {
    return {error: 'Invalid argument: state', hint: 'Allowed values: open, closed, all'};
  }
  const repoPath = encodeURIComponent(repoMatch[1]) + '/' + encodeURIComponent(repoMatch[2]);
  const params = new URLSearchParams({state, per_page: '30'});
  const resp = await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', 'https://api.github.com/repos/' + repoPath + '/issues?' + params.toString());
    x.setRequestHeader('Accept', 'application/vnd.github+json');
    x.onload = () => resolve({status: x.status, text: x.responseText});
    x.onerror = () => reject(new Error('Failed to fetch'));
    x.send();
  });
  if (resp.status < 200 || resp.status >= 300) return {error: 'HTTP ' + resp.status};
  const issues = JSON.parse(resp.text);
  return {
    repo: args.repo, state, count: issues.length,
    issues: issues.map(i => ({
      number: i.number, title: i.title, state: i.state,
      url: i.html_url,
      author: i.user?.login, labels: i.labels?.map(l => l.name),
      comments: i.comments, created_at: i.created_at,
      is_pr: !!i.pull_request
    }))
  };
}
