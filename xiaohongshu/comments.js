/* @meta
{
  "name": "xiaohongshu/comments",
  "description": "获取小红书笔记评论列表 (Get Xiaohongshu note comments: author, content, likes, sub_comments, time)",
  "domain": "www.xiaohongshu.com",
  "args": {
    "note_id": {"required": true, "description": "Note ID or full note URL"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site xiaohongshu/comments 69aa7160000000001b01634d"
}
*/

async function(args) {
  const loaded = await helper.loadNoteDetail(args.note_id, {
    requireComments: true,
    fallbackError: "Comments fetch failed"
  });
  if (loaded.error) return loaded;
  const { resolved, detail } = loaded;

  const commentsState = detail?.comments || {};
  helper.rememberNoteTokens([{ id: resolved.noteId, xsecToken: resolved.xsecToken, noteCard: { noteId: resolved.noteId } }]);
  const comments = Array.isArray(commentsState.list)
    ? commentsState.list.map((comment) => ({
        id: comment?.id ?? null,
        author: comment?.userInfo?.nickname ?? comment?.user_info?.nickname ?? null,
        author_id: comment?.userInfo?.userId ?? comment?.userInfo?.user_id ?? comment?.user_info?.user_id ?? null,
        content: comment?.content ?? null,
        likes: comment?.likeCount ?? comment?.like_count ?? null,
        sub_comment_count: comment?.subCommentCount ?? comment?.sub_comment_count ?? null,
        created_time: comment?.createTime ?? comment?.create_time ?? null
      }))
      : [];

  return {
    note_id: resolved.noteId,
    count: comments.length,
    has_more: commentsState.hasMore ?? commentsState.has_more ?? false,
    cursor: commentsState.cursor ?? null,
    comments
  };
}
