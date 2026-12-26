/* @meta
{
  "name": "instagram/follow",
  "description": "关注用户 (follow user)",
  "domain": "www.instagram.com",
  "args": {
    "user_id": {"required": true, "description": "用户 pk ID", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site instagram/follow 22326145"
}
*/

async function(args) {
  return mutateInstagramFriendship(args, 'create', {errorHint: '关注失败', includeResult: true});
}
