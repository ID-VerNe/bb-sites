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
  const parsed = parseGitHubRepo(args.repo, {
    invalidHint: 'Use owner/repo format (e.g. ID-VerNe/bb-browser)'
  });
  if (parsed.error) return parsed;
  const state = args.state ? String(args.state) : 'open';
  if (state !== 'open' && state !== 'closed' && state !== 'all') {
    return {error: 'Invalid argument: state', hint: 'Allowed values: open, closed, all'};
  }
  const params = new URLSearchParams({state, per_page: '30'});
  const resp = await githubApiRequest('GET', parsed.apiUrl('/issues', params));
  const apiErr = mapGitHubApiError(resp, args.repo, { minimal: true });
  if (apiErr) return apiErr;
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
