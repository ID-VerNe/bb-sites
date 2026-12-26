/* @meta
{
  "name": "twitter/notifications",
  "description": "获取 Twitter 通知消息 (Get Twitter notifications: type, actors, text, time)",
  "domain": "x.com",
  "args": {
    "count": {"required": false, "description": "Number of notifications (default 20, max 50)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/notifications"
}
*/

async function(args) {
  const auth = getTwitterAuth();
  if (auth.error) return auth.error;

  const count = Math.min(parseInt(args.count) || 20, 50);
  const res = await fetchTwitterGraphQL({
    operationName: 'NotificationsTimeline',
    fallbackQueryId: '3Jx0YXHGICZsBxDlRrfQnw',
    variables: {timeline_type: 'All', count},
    features: TWITTER_TIMELINE_FEATURES,
    headers: auth.headers
  });
  if (!res.ok) return res.error;
  const d = res.data;

  const instructions = d.data?.viewer_v2?.user_results?.result?.notification_timeline?.timeline?.instructions || [];
  const iconMap = {heart_icon:'like', retweet_icon:'retweet', person_icon:'follow', reply_icon:'reply', bell_icon:'mention'};
  let notifications = [];
  for (const inst of instructions) {
    if (inst.type !== 'TimelineAddEntries') continue;
    for (const entry of (inst.entries || [])) {
      const ic = entry.content?.itemContent;
      if (!ic || ic.__typename !== 'TimelineNotification') continue;
      const icon = ic.notification_icon || '';
      const type = iconMap[icon] || ic.clientEventInfo?.element || icon.replace('_icon','');
      const eventType = entry.content?.clientEventInfo?.element || type;
      // Extract users from rich_message entities
      const users = (ic.rich_message?.entities || [])
        .filter(e => e.ref?.type === 'TimelineRichTextUser')
        .map(e => {
          const u = e.ref?.user_results?.result;
          return u?.legacy?.screen_name || u?.core?.screen_name;
        }).filter(Boolean);
      // Extract message text
      const msgText = ic.rich_message?.text || '';
      // Extract linked tweet/url
      const linkedUrl = ic.notification_url?.url || '';
      notifications.push({type: eventType, icon: type, users, message: msgText, url: linkedUrl, id: ic.id});
    }
  }

  return {count: notifications.length, notifications};
}
