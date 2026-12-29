/* @meta
{
  "name": "github/fork",
  "description": "Fork GitHub 仓库 (Fork a GitHub repository)",
  "domain": "github.com",
  "args": {
    "repo": {"required": true, "description": "Repository to fork (owner/repo)", "pattern": "^(?!\\.{1,2}/)[A-Za-z0-9._-]+/(?!\\.{1,2}$)[A-Za-z0-9._-]+$"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site github/fork ID-VerNe/bb-sites"
}
*/

async function(args) {
  const parsed = parseGitHubRepo(args.repo);
  if (parsed.error) return parsed;

  const resp = await githubApiRequest('POST', parsed.apiUrl('/forks'), '{}');
  const apiErr = mapGitHubApiError(resp, args.repo);
  if (apiErr) return apiErr;

  const fork = JSON.parse(resp.text);
  return {
    full_name: fork.full_name,
    url: fork.html_url,
    clone_url: fork.clone_url
  };
}
