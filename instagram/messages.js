/* @meta
{
  "name": "instagram/messages",
  "description": "获取 DM 收件箱 (inbox threads: participants, last_message, timestamp)",
  "domain": "www.instagram.com",
  "args": {},
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site instagram/messages"
}
*/

async function(args) {
  var auth = getInstagramAuth();
  if (auth.error) return auth.error;

  var tokens = getInstagramRelayTokens();
  if (tokens.error) return tokens.error;

  var docId = resolveInstagramDocId(['PolarisDirectInboxMobileQuery', 'PolarisDirectInboxQuery']);
  if (!docId) return {error: 'Query module not loaded', hint: '请先打开 DM 页面', action: 'bb-browser open https://www.instagram.com/direct/inbox/'};

  var deviceId = localStorage.getItem('chatd-deviceid') || crypto.randomUUID();

  var variables = {
    device_id_for_iris_subscription: deviceId,
    __relay_internal__pv__IGDIsProfessionalAccountGKrelayprovider: false,
    __relay_internal__pv__IGDPinnedThreadsRenderEnabledGKrelayprovider: true,
    __relay_internal__pv__IGDMaxUnreadMessagesCountrelayprovider: 5,
    __relay_internal__pv__PolarisAIGMAccountLabelEnabledrelayprovider: false,
    __relay_internal__pv__IGDThreadListActionsEnabledGKrelayprovider: true
  };

  var res = await fetchInstagramRelayGraphQL({
    csrftoken: auth.csrftoken,
    tokens: tokens,
    docId: docId,
    friendlyName: docId === '26472232189128878' ? 'PolarisDirectInboxQuery' : 'PolarisDirectInboxMobileQuery',
    variables: variables
  });
  if (!res.ok) return res.error;
  var d = res.data;
  var inbox = d.data && d.data.get_slide_mailbox_for_iris_subscription;
  if (!inbox || !inbox.threads_by_folder) return {error: 'Inbox empty or not available', hint: '没有 DM 消息或需要先打开 DM 页面'};

  var edges = inbox.threads_by_folder.edges || [];
  var threads = edges.map(function(e) {
    var wrapper = e.node || {};
    var t = wrapper.as_ig_direct_thread || wrapper;

    var users = (t.users || []).map(function(u) {
      return { pk: u.id, username: u.username, full_name: u.full_name };
    });

    var lastMsg = null;
    var msgEdges = (t.slide_messages && t.slide_messages.edges) || [];
    if (msgEdges.length > 0) {
      var m = msgEdges[0].node || {};
      lastMsg = { text: m.text_body || null, sender: m.sender && m.sender.name, timestamp_ms: m.timestamp_ms, content_type: m.content_type };
    }

    return {
      thread_key: t.thread_key,
      is_group: t.is_group || false,
      users: users,
      last_message: lastMsg,
      last_activity_ms: t.last_activity_timestamp_ms
    };
  });

  return { thread_count: threads.length, threads: threads };
}
