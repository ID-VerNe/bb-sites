/* @meta
{
  "name": "github/issue-create",
  "description": "创建 GitHub Issue (Create a GitHub issue)",
  "domain": "github.com",
  "args": {
    "repo": {"required": true, "description": "owner/repo format", "pattern": "^(?!\\.{1,2}/)[A-Za-z0-9._-]+/(?!\\.{1,2}$)[A-Za-z0-9._-]+$"},
    "title": {"required": true, "description": "Issue title"},
    "body": {"required": false, "description": "Issue body (markdown)"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site github/issue-create ID-VerNe/bb-browser --title \"[reddit/me] returns empty\" --body \"Description here\""
}
*/

async function(args) {
  const parsed = parseGitHubRepo(args.repo);
  if (parsed.error) return parsed;
  const title = args.title !== undefined && args.title !== null ? String(args.title).trim() : '';
  if (!title) return {error: 'Missing argument: title'};

  const resp = await githubApiRequest('POST', parsed.apiUrl('/issues'), {
    title: title,
    body: args.body || ''
  });
  const apiErr = mapGitHubApiError(resp, args.repo);
  if (apiErr) return apiErr;

  const issue = JSON.parse(resp.text);
  return {
    number: issue.number,
    title: issue.title,
    url: issue.html_url,
    state: issue.state
  };
}
