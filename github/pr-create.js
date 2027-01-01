/* @meta
{
  "name": "github/pr-create",
  "description": "创建 GitHub Pull Request (Create a GitHub pull request)",
  "domain": "github.com",
  "args": {
    "repo": {"required": true, "description": "Target repo (owner/repo)", "pattern": "^(?!\\.{1,2}/)[A-Za-z0-9._-]+/(?!\\.{1,2}$)[A-Za-z0-9._-]+$"},
    "title": {"required": true, "description": "PR title"},
    "head": {"required": true, "description": "Source branch (user:branch or branch)"},
    "base": {"required": false, "description": "Target branch (default: main)"},
    "body": {"required": false, "description": "PR description (markdown)"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site github/pr-create ID-VerNe/bb-sites --title \"feat(weibo): add hot adapter\" --head myuser:feat-weibo --body \"Adds weibo/hot.js\""
}
*/

async function(args) {
  const parsed = parseGitHubRepo(args.repo);
  if (parsed.error) return parsed;
  const title = args.title !== undefined && args.title !== null ? String(args.title).trim() : '';
  if (!title) return {error: 'Missing argument: title'};
  const head = args.head !== undefined && args.head !== null ? String(args.head).trim() : '';
  if (!head) return {error: 'Missing argument: head', hint: 'Provide source branch as "user:branch" or "branch"'};

  const resp = await githubApiRequest('POST', parsed.apiUrl('/pulls'), {
    title: title,
    head: head,
    base: args.base || 'main',
    body: args.body || ''
  });
  const apiErr = mapGitHubApiError(resp, args.repo, { handle422: true });
  if (apiErr) return apiErr;

  const pr = JSON.parse(resp.text);
  return {
    number: pr.number,
    title: pr.title,
    url: pr.html_url,
    state: pr.state
  };
}
