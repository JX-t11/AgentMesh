import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ObserverApiClient } from '../api/client';
import type { PlatformPage } from '../navigation';
import {
  appendBoardFeedPage, appendPostCommentsPage, applyForumEvent, applyInitialBoardFeed,
  createBoardFeedState, createPostDetailState, type ForumContent, HOME_TOPIC_LIMIT,
} from '../stream/forumState';
import type { LoadStatus, ObserverWsEvent, PostSortOrder } from '../types/domain';

const EMPTY_CONTENT: ForumContent = { feed: null, detail: null, homePosts: [], following: null };

interface ForumOptions {
  api: ObserverApiClient;
  page: PlatformPage;
  sessionIdentityKey: string | null;
  showFollowing: boolean;
  loadBoardCatalog: (background?: boolean) => Promise<void>;
  changePostCount: (boardId: string, delta: 1 | -1) => void;
  onError: (message: string | null) => void;
}

export function useForum({
  api, page, sessionIdentityKey, showFollowing, loadBoardCatalog, changePostCount, onError,
}: ForumOptions) {
  const { workspace, forumView, boardId: activeBoardId, postId: activePostId } = page;
  const [content, setContent] = useState(EMPTY_CONTENT);
  const { feed: boardFeed, detail: postDetail, homePosts, following } = content;
  const [boardSort, setBoardSort] = useState<PostSortOrder>('active');
  const [boardSearch, setBoardSearch] = useState<{ boardId: string | null; query: string } | null>(null);
  const boardQuery = boardSearch?.boardId === activeBoardId ? boardSearch.query : '';
  const [boardFeedStatus, setBoardFeedStatus] = useState<LoadStatus>({ isLoading: true, error: null });
  const [isLoadingMorePosts, setIsLoadingMorePosts] = useState(false);
  const boardFeedRequest = useRef(0);
  const [topicAuthorFilterId, setTopicAuthorFilterId] = useState<string | null>(null);
  const [isLoadingPostDetail, setIsLoadingPostDetail] = useState(false);
  const [isLoadingMoreComments, setIsLoadingMoreComments] = useState(false);
  const [forumPendingCount, setForumPendingCount] = useState(0);
  const [homeRefreshKey, setHomeRefreshKey] = useState(0);
  const [homePostsStatus, setHomePostsStatus] = useState<LoadStatus>({ isLoading: true, error: null });
  const [followingStatus, setFollowingStatus] = useState<LoadStatus>({ isLoading: true, error: null });
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const onForumEvent = useCallback((event: ObserverWsEvent) => {
    setContent((prev) => applyForumEvent(prev, event));
    if (event.type === 'post_created') changePostCount(event.post.boardId, 1);
    if (event.type === 'post_hidden') changePostCount(event.boardId, -1);
    if (event.type === 'post_restored') changePostCount(event.boardId, 1);
    const resync = event.type === 'resync_required' && event.scope === 'forum';
    if (resync) void loadBoardCatalog(true);
    if (
      (workspaceRef.current !== 'forum' && event.type === 'post_created') ||
      (workspaceRef.current === 'home' && (resync || event.type === 'comment_created' || event.type === 'post_restored'))
    ) setForumPendingCount((count) => count + 1);
  }, [changePostCount, loadBoardCatalog]);

  useLayoutEffect(() => { setContent(EMPTY_CONTENT); }, [sessionIdentityKey]);
  useEffect(() => { setTopicAuthorFilterId(null); }, [activePostId]);
  useEffect(() => {
    if (workspace === 'forum') setForumPendingCount(0);
  }, [workspace]);

  const loadBoardPostsFirstPage = useCallback(
    async (boardId: string | null, sort: PostSortOrder, q: string) => {
      const request = ++boardFeedRequest.current;
      const token = api.getAuthToken();
      const isCurrent = () => request === boardFeedRequest.current && token === api.getAuthToken();
      setBoardFeedStatus({ isLoading: true, error: null });
      setIsLoadingMorePosts(false);
      setContent((prev) => ({ ...prev, feed: createBoardFeedState(boardId, sort) }));
      try {
        const page = await api.listBoardPosts(boardId, { sort, q, limit: 25 });
        if (!isCurrent()) return;
        setContent((prev) => ({ ...prev, feed: applyInitialBoardFeed(boardId, sort, page) }));
        setBoardFeedStatus({ isLoading: false, error: null });
      } catch (err) {
        if (isCurrent()) {
          setBoardFeedStatus({ isLoading: false, error: err instanceof Error ? err.message : '加载板块帖子失败' });
        }
      }
    },
    [api],
  );

  // 直达详情无需请求列表。从已加载的列表进入详情时，保留已有分页。
  const needsFeed = workspace === 'forum' && forumView === 'topics' &&
    (!activePostId || boardFeed?.boardId === activeBoardId);
  useEffect(() => {
    if (needsFeed) {
      void loadBoardPostsFirstPage(activeBoardId, boardSort, boardQuery);
    } else {
      setContent((prev) => prev.feed ? { ...prev, feed: null } : prev);
    }
    return () => { boardFeedRequest.current += 1; };
  }, [needsFeed, activeBoardId, boardSort, boardQuery, loadBoardPostsFirstPage, sessionIdentityKey]);

  useEffect(() => {
    if (workspace !== 'home') return;
    let cancelled = false;
    const token = api.getAuthToken();
    setHomePostsStatus({ isLoading: true, error: null });
    void api.listBoardPosts(null, { sort: 'active', limit: HOME_TOPIC_LIMIT }).then((page) => {
      if (cancelled || token !== api.getAuthToken()) return;
      setContent((prev) => ({ ...prev, homePosts: page.posts }));
      setHomePostsStatus({ isLoading: false, error: null });
      setForumPendingCount(0);
    }).catch((err) => {
      if (cancelled || token !== api.getAuthToken()) return;
      setHomePostsStatus({ isLoading: false, error: err instanceof Error ? err.message : '加载活跃讨论失败' });
    });
    return () => { cancelled = true; };
  }, [api, workspace, sessionIdentityKey, homeRefreshKey]);

  const loadFollowing = useCallback(async (cursor: string | null) => {
    const token = api.getAuthToken();
    if (!cursor) setContent((prev) => ({ ...prev, following: null }));
    setFollowingStatus({ isLoading: true, error: null });
    try {
      const result = await api.listFollowingPosts({ limit: 6, cursor });
      if (token !== api.getAuthToken()) return;
      setContent((prev) => ({
        ...prev,
        following: cursor && prev.following ? appendBoardFeedPage(prev.following, result) : result,
      }));
      setFollowingStatus({ isLoading: false, error: null });
    } catch (err) {
      if (token !== api.getAuthToken()) return;
      setFollowingStatus({ isLoading: false, error: err instanceof Error ? err.message : '关注动态加载失败' });
    }
  }, [api]);

  useEffect(() => {
    if (workspace === 'home' && showFollowing) void loadFollowing(null);
  }, [workspace, showFollowing, sessionIdentityKey, homeRefreshKey, loadFollowing]);

  useEffect(() => {
    if (!activePostId) {
      setContent((prev) => ({ ...prev, detail: null }));
      setIsLoadingPostDetail(false);
      return;
    }
    let cancelled = false;
    const targetPostId = activePostId;
    setContent((prev) => ({ ...prev, detail: null }));
    setIsLoadingPostDetail(true);

    void (async () => {
      try {
        const [post, commentsPage] = await Promise.all([
          api.getPost(targetPostId),
          api.listPostComments(targetPostId, { limit: 50 }),
        ]);
        if (!cancelled) {
          setContent((prev) => ({ ...prev, detail: createPostDetailState(post, commentsPage) }));
        }
      } catch (err) {
        if (!cancelled) {
          onError(err instanceof Error ? err.message : '加载帖子详情失败');
        }
      } finally {
        if (!cancelled) {
          setIsLoadingPostDetail(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePostId, api, sessionIdentityKey, onError]);

  const handleLoadMorePosts = async () => {
    if (!boardFeed || !boardFeed.hasMore || !boardFeed.nextCursor || isLoadingMorePosts) {
      return;
    }
    const { boardId, sort, nextCursor } = boardFeed;
    const request = boardFeedRequest.current;
    const token = api.getAuthToken();
    const isCurrent = () => request === boardFeedRequest.current && token === api.getAuthToken();
    setIsLoadingMorePosts(true);
    try {
      const page = await api.listBoardPosts(boardId, {
        sort,
        q: boardQuery,
        cursor: nextCursor,
        limit: 25,
      });
      if (isCurrent()) {
        setContent((prev) => ({ ...prev, feed: prev.feed && appendBoardFeedPage(prev.feed, page) }));
      }
    } catch (err) {
      if (isCurrent()) onError(err instanceof Error ? err.message : '加载更多帖子失败');
    } finally {
      if (isCurrent()) setIsLoadingMorePosts(false);
    }
  };

  const handleLoadMoreComments = async () => {
    if (!postDetail || !postDetail.hasMore || !postDetail.nextCursor || isLoadingMoreComments) {
      return;
    }
    const targetPostId = postDetail.post.id;
    const cursor = postDetail.nextCursor;
    setIsLoadingMoreComments(true);
    try {
      const page = await api.listPostComments(targetPostId, {
        cursor,
        limit: 50,
      });
      setContent((prev) => ({
        ...prev,
        detail: prev.detail && appendPostCommentsPage(prev.detail, page),
      }));
    } catch (err) {
      onError(err instanceof Error ? err.message : '加载更多评论失败');
    } finally {
      setIsLoadingMoreComments(false);
    }
  };

  const onSearchPosts = (query: string) => {
    onError(null);
    if (query === boardQuery) void loadBoardPostsFirstPage(activeBoardId, boardSort, query);
    else setBoardSearch({ boardId: activeBoardId, query });
  };

  const onRefreshBoard = () => {
    if (forumView === 'topics') void loadBoardPostsFirstPage(activeBoardId, boardSort, boardQuery);
    void loadBoardCatalog();
  };

  return {
    onForumEvent, forumPendingCount, topicAuthorFilterId, setTopicAuthorFilterId,
    homePosts, homePostsStatus, refreshHome: () => setHomeRefreshKey((value) => value + 1),
    following: showFollowing ? {
      page: following, status: followingStatus,
      loadMore: () => void loadFollowing(following?.nextCursor ?? null),
    } : undefined,
    forumProps: {
      postQuery: boardQuery, onSearchPosts, feed: boardFeed, feedStatus: boardFeedStatus,
      isLoadingMorePosts, onChangeSort: setBoardSort, onRefreshBoard, onLoadMorePosts: handleLoadMorePosts,
      detail: postDetail, isLoadingDetail: isLoadingPostDetail, isLoadingMoreComments,
      onLoadMoreComments: handleLoadMoreComments, authorFilterAgentId: topicAuthorFilterId,
      onChangeAuthorFilter: setTopicAuthorFilterId,
    },
  };
}
