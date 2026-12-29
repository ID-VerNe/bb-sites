/* @meta
{
  "name": "bilibili/me",
  "description": "获取当前登录 B站用户信息 (Get current Bilibili logged-in user info: uname, mid, level, coins, following)",
  "domain": "www.bilibili.com",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site bilibili/me"
}
*/

async function(args) {
  const [navRes, statData] = await Promise.all([
    biliFetchJson('https://api.bilibili.com/x/web-interface/nav'),
    biliFetchOptionalJson('https://api.bilibili.com/x/web-interface/nav/stat')
  ]);
  if (navRes.error) return navRes;
  const d = navRes.raw;
  if (!d.data?.isLogin) return {error: 'Not logged in', hint: 'Please log in to bilibili.com first'};
  const u = d.data;
  const result = {
    mid: u.mid,
    username: u.uname,
    url: 'https://space.bilibili.com/' + u.mid,
    face: u.face,
    level: u.level_info?.current_level,
    coins: u.money,
    vip: u.vipType > 0,
    vip_type: u.vipType === 1 ? 'monthly' : u.vipType === 2 ? 'annual' : 'none',
    vip_label: u.vip_label?.text || null,
    moral: u.moral,
    email_verified: u.email_verified === 1,
    tel_verified: u.mobile_verified === 1,
    follower: null,
    following: null
  };
  if (statData && statData.code === 0 && statData.data) {
    result.follower = statData.data.follower;
    result.following = statData.data.following;
  }
  return result;
}
