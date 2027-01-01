/* @meta
{
  "name": "instagram/send-message",
  "description": "发送私信 (send DM text message). thread_id 支持: thread_v2_id, DM URL 里的 ID, 或用户 pk（自动创建对话）",
  "domain": "www.instagram.com",
  "strictDomain": true,
  "args": {
    "text": {"required": true, "description": "消息内容"},
    "thread_id": {"required": true, "description": "对话 ID 或用户 pk ID", "pattern": "^\\d+$"}
  },
  "capabilities": ["network"],
  "readOnly": false,
  "example": "bb-browser site instagram/send-message --text \"Hello!\" --thread_id 70223396376"
}
*/

async function(args) {
  var text = args.text !== undefined && args.text !== null ? String(args.text).trim() : '';
  if (!text) return {error: 'Missing argument: text', hint: '请提供消息内容'};
  var inputId = args.thread_id !== undefined && args.thread_id !== null ? String(args.thread_id).trim() : '';
  if (!inputId) return {error: 'Missing argument: thread_id', hint: '请提供对话 ID 或用户 pk ID'};

  var auth = getInstagramAuth({missingCookieHint: '请先登录 Instagram'});
  if (auth.error) return auth.error;

  var tokens = getInstagramRelayTokens();
  if (tokens.error) return tokens.error;

  // Resolve thread_v2_id from whatever ID format was provided.
  // Step 1: Check inbox for matching thread_v2_id or user interop_fbid (URL ID)
  var threadIgid = null;

  var inboxResp = await fetch('/api/v1/direct_v2/inbox/?limit=20', {
    credentials: 'include',
    headers: auth.headers
  });
  if (inboxResp.ok) {
    var inboxData = await inboxResp.json();
    var threads = (inboxData.inbox && inboxData.inbox.threads) || [];
    for (var i = 0; i < threads.length; i++) {
      var t = threads[i];
      if (String(t.thread_v2_id) === inputId) { threadIgid = t.thread_v2_id; break; }
      var users = t.users || [];
      for (var j = 0; j < users.length; j++) {
        if (String(users[j].interop_messaging_user_fbid) === inputId) { threadIgid = t.thread_v2_id; break; }
      }
      if (threadIgid) break;
    }
  }

  // Step 2: If not found in inbox, treat as user pk → create thread
  if (!threadIgid) {
    var createBody = new URLSearchParams();
    createBody.append('recipient_users', JSON.stringify([inputId]));
    var createResp = await fetch('/api/v1/direct_v2/create_group_thread/', {
      method: 'POST', credentials: 'include',
      headers: buildInstagramHeaders(auth.csrftoken, {contentType: 'application/x-www-form-urlencoded'}),
      body: createBody.toString()
    });
    if (createResp.ok) {
      var createData = await createResp.json();
      threadIgid = createData.thread_v2_id;
    }
  }

  if (!threadIgid) return {error: 'Could not resolve thread', hint: '无法找到或创建对话'};

  // Send message via IGDirectTextSendMutation
  var offlineId = String(Math.floor(Math.random() * 9000000000000000000) + 1000000000000000000);

  var variables = {
    ig_thread_igid: String(threadIgid),
    offline_threading_id: offlineId,
    recipient_igids: null,
    replied_to_client_context: null,
    replied_to_item_id: null,
    reply_to_message_id: null,
    sampled: null,
    text: {sensitive_string_value: text},
    mentions: [],
    mentioned_user_ids: [],
    commands: null,
    forwarded_from_thread_id: null,
    is_forwarded_from_own_message: null,
    send_attribution: 'igd_web_chat_tab:in_thread'
  };

  var res = await fetchInstagramRelayGraphQL({
    csrftoken: auth.csrftoken,
    tokens: tokens,
    queryNames: 'IGDirectTextSendMutation',
    fallbackDocId: '26911679871773184',
    friendlyName: 'IGDirectTextSendMutation',
    includeFriendlyNameHeader: true,
    appId: '1217981644879628',
    variables: variables,
    errorHint: '发送失败'
  });
  if (!res.ok) return res.error;
  var d = res.data;

  if (d.errors && d.errors.length > 0) {
    return {error: d.errors[0].message || 'Send failed', detail: JSON.stringify(d.errors).substring(0, 300)};
  }

  return {
    status: 'ok',
    thread_id: threadIgid,
    text: text
  };
}
