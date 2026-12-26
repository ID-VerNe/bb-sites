/* @meta
{
  "name": "instagram/unfollow",
  "description": "取消关注用户 (unfollow user)",
  "domain": "www.instagram.com",
  "args": {
    "user_id": {"required": true, "description": "用户 pk ID", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site instagram/unfollow 22326145"
}
*/

async function(args) {
  return mutateInstagramFriendship(args, 'destroy', {errorHint: '取消关注失败'});
}
