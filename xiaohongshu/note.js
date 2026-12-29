/* @meta
{
  "name": "xiaohongshu/note",
  "description": "获取小红书笔记详情 (Get Xiaohongshu note details: title, desc, author, images, likes, collects)",
  "domain": "www.xiaohongshu.com",
  "args": {
    "note_id": {"required": true, "description": "Note ID or full note URL"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site xiaohongshu/note 69aa7160000000001b01634d"
}
*/

async function(args) {
  const loaded = await helper.loadNoteDetail(args.note_id, {
    requireComments: false,
    fallbackError: "Note fetch failed"
  });
  if (loaded.error) return loaded;
  const { resolved, detail } = loaded;

  const note = detail?.note;
  if (!note) return { error: "Note detail unavailable" };

  const token = note.xsecToken ?? resolved.xsecToken;
  helper.rememberNoteTokens([{ id: resolved.noteId, xsecToken: token, noteCard: { noteId: resolved.noteId } }]);
  return {
    note_id: resolved.noteId,
    xsec_token: token,
    title: note.title ?? null,
    desc: note.desc ?? null,
    type: note.type ?? null,
    url: token ? helper.buildNoteUrl(resolved.noteId, token) : `https://www.xiaohongshu.com/explore/${resolved.noteId}`,
    author: note.user?.nickname ?? null,
    author_id: note.user?.userId ?? note.user?.user_id ?? null,
    likes: note.interactInfo?.likedCount ?? null,
    comments: note.interactInfo?.commentCount ?? null,
    collects: note.interactInfo?.collectedCount ?? null,
    shares: note.interactInfo?.shareCount ?? null,
    tags: Array.isArray(note.tagList) ? note.tagList.map((tag) => tag?.name).filter(Boolean) : [],
    images: Array.isArray(note.imageList)
      ? note.imageList.map((image) => image?.urlDefault ?? image?.urlPre ?? image?.url ?? image?.infoList?.[0]?.url).filter(Boolean)
      : [],
    created_time: note.time ?? null,
    last_update_time: note.lastUpdateTime ?? null,
    ip_location: note.ipLocation ?? null
  };
}
