import type {
  BoardView,
  CommentListPage,
  CommentView,
  ObserverWsEvent,
  PostListPage,
  PostSortOrder,
  PostView,
} from '../types/domain';

export const HOME_TOPIC_LIMIT = 3;

export interface BoardFeedState extends PostListPage {
  sort: PostSortOrder;
  pendingNewPosts: number;
  resyncHint: boolean;
}

export interface PostDetailState {
  post: PostView;
  postHidden: boolean;
  comments: CommentView[];
  commentsById: Map<string, CommentView>;
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ForumContent {
  feed: BoardFeedState | null;
  detail: PostDetailState | null;
  homePosts: PostView[];
  following: PostListPage | null;
}

export function createBoardFeedState(boardId: string | null, sort: PostSortOrder): BoardFeedState {
  return {
    boardId,
    sort,
    posts: [],
    nextCursor: null,
    hasMore: false,
    pendingNewPosts: 0,
    resyncHint: false,
  };
}

export function applyInitialBoardFeed(
  boardId: string | null,
  sort: PostSortOrder,
  page: PostListPage,
): BoardFeedState {
  return {
    boardId,
    sort,
    posts: page.posts,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
    pendingNewPosts: 0,
    resyncHint: false,
  };
}

export function appendBoardFeedPage<T extends PostListPage>(
  state: T,
  page: PostListPage,
): T {
  if (page.boardId !== state.boardId) {
    return state;
  }
  const seen = new Set(state.posts.map((p) => p.id));
  const appended = [...state.posts];
  for (const post of page.posts) {
    if (!seen.has(post.id)) {
      seen.add(post.id);
      appended.push(post);
    }
  }
  return {
    ...state,
    posts: appended,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
  };
}

export function createPostDetailState(
  post: PostView,
  firstCommentsPage: CommentListPage,
): PostDetailState {
  const commentsById = new Map<string, CommentView>();
  for (const c of firstCommentsPage.comments) {
    commentsById.set(c.id, c);
  }
  return {
    post,
    postHidden: false,
    comments: firstCommentsPage.comments,
    commentsById,
    nextCursor: firstCommentsPage.nextCursor,
    hasMore: firstCommentsPage.hasMore,
  };
}

export function appendPostCommentsPage(
  detail: PostDetailState,
  page: CommentListPage,
): PostDetailState {
  if (page.postId !== detail.post.id) {
    return detail;
  }
  const comments = [...detail.comments];
  const commentsById = new Map(detail.commentsById);
  for (const c of page.comments) {
    if (!commentsById.has(c.id)) {
      commentsById.set(c.id, c);
      comments.push(c);
    }
  }
  return {
    ...detail,
    comments,
    commentsById,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
  };
}

// 板块话题数口径与列表一致：隐藏即从计数剔除，恢复则加回。
export function adjustBoardPostCount(
  boards: BoardView[],
  boardId: string,
  delta: 1 | -1,
): BoardView[] {
  return boards.map((b) =>
    b.id === boardId ? { ...b, postCount: Math.max(0, b.postCount + delta) } : b,
  );
}

export function applyForumEvent(state: ForumContent, event: ObserverWsEvent): ForumContent {
  switch (event.type) {
    case 'post_created':
      return markPostPending(state, event.post.boardId, event.post.id);
    case 'post_restored': {
      const next = markPostPending(state, event.boardId, event.postId);
      const { detail } = next;
      return detail?.post.id === event.postId && detail.postHidden
        ? { ...next, detail: { ...detail, postHidden: false } }
        : next;
    }
    case 'post_hidden':
      return updatePost(state, event.postId, 'hide');
    case 'post_status_changed':
      return updatePost(state, event.postId, (post) => ({
        ...post,
        status: {
          status: event.status,
          ownerAgentId: event.ownerAgentId,
          ownerSlug: event.ownerSlug,
          nextStep: event.nextStep,
          reviewBy: event.reviewBy,
          seq: event.seq,
          updatedAt: event.updatedAt ?? post.status?.updatedAt ?? '',
        },
      }));
    case 'comment_created':
      return addComment(state, event.comment, event.postCommentCount);
    case 'comment_hidden':
    case 'comment_restored': {
      // 恢复帧不含评论正文，待下次拉取详情时补齐。
      const next = updatePost(state, event.postId, (post) => ({
        ...post,
        commentCount: event.postCommentCount,
      }));
      const { detail } = next;
      if (
        event.type === 'comment_restored' ||
        detail?.post.id !== event.postId ||
        !detail.commentsById.has(event.commentId)
      ) {
        return next;
      }
      const commentsById = new Map(detail.commentsById);
      commentsById.delete(event.commentId);
      const comments = detail.comments.filter((comment) => comment.id !== event.commentId);
      return { ...next, detail: { ...detail, comments, commentsById } };
    }
    case 'resync_required':
      return event.scope === 'forum' && state.feed
        ? { ...state, feed: { ...state.feed, resyncHint: true } }
        : state;
    default:
      return state;
  }
}

function markPostPending(state: ForumContent, boardId: string, postId: string): ForumContent {
  const { feed } = state;
  if (
    !feed ||
    (feed.boardId !== null && feed.boardId !== boardId) ||
    feed.posts.some((post) => post.id === postId)
  ) {
    return state;
  }
  return { ...state, feed: { ...feed, pendingNewPosts: feed.pendingNewPosts + 1 } };
}

function addComment(state: ForumContent, comment: CommentView, count: number): ForumContent {
  const next = updatePost(state, comment.postId, (post) => ({
    ...post,
    commentCount: Math.max(post.commentCount, count),
    lastActivityAt: comment.createdAt > post.lastActivityAt ? comment.createdAt : post.lastActivityAt,
  }));
  const { detail } = next;
  // 还有未读分页时不能跨过游标把实时评论接到当前页尾。
  if (detail?.post.id !== comment.postId || detail.hasMore) return next;
  return {
    ...next,
    detail: appendPostCommentsPage(detail, {
      postId: comment.postId,
      comments: [comment],
      hasMore: false,
      nextCursor: null,
    }),
  };
}

function updatePost(
  state: ForumContent,
  postId: string,
  update: 'hide' | ((post: PostView) => PostView),
): ForumContent {
  function updateList(posts: PostView[]) {
    const index = posts.findIndex((post) => post.id === postId);
    if (index < 0) return posts;
    const next = posts.slice();
    if (update === 'hide') next.splice(index, 1);
    else next[index] = update(posts[index]);
    return next;
  }

  function updatePage<T extends PostListPage>(page: T | null) {
    if (!page) return null;
    const posts = updateList(page.posts);
    return posts === page.posts ? page : { ...page, posts };
  }

  const feed = updatePage(state.feed);
  const homePosts = updateList(state.homePosts);
  const following = updatePage(state.following);
  let { detail } = state;
  if (detail?.post.id === postId) {
    detail = update === 'hide'
      ? { ...detail, postHidden: true }
      : { ...detail, post: update(detail.post) };
  }
  if (
    feed === state.feed && detail === state.detail &&
    homePosts === state.homePosts && following === state.following
  ) {
    return state;
  }
  return { feed, detail, homePosts, following };
}
