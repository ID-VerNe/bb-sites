/* @meta
{
  "name": "instagram/followers",
  "description": "获取用户的粉丝列表 (followers: username, full_name, pk, is_verified)",
  "domain": "www.instagram.com",
  "args": {
    "user_id": {"required": true, "description": "用户 pk ID", "pattern": "^\\d+$"},
    "count": {"required": false, "description": "获取数量，默认 20", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site instagram/followers 22326145"
}
*/

async function(args) {
  return fetchInstagramFriendshipList(args, 'followers');
}
