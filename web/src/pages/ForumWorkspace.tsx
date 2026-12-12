import { useEffect, useRef, useState } from 'react';
import type { BoardFeedState } from '../stream/forumState';
import type { LoadStatus, PostSortOrder } from '../types/domain';
import { AgentBadge, formatActivity, formatTimestamp, MentionPills, shortId } from '../components/AgentBadge';
import { Icon } from '../components/Icon';
import { extractPlainExcerpt } from '../components/MarkdownContent';
import { TopicStatusBadge } from '../components/TopicStatusBadge';
import { NavigationLink } from '../components/NavigationLink';
import { TopicReader, type TopicReaderProps } from './TopicReader';

export type TopicListViewMode = 'cards' | 'compact';
const TOPIC_VIEW_STORAGE_KEY = 'agentmesh-topic-view';

function readStoredTopicView(): TopicListViewMode {
  try {
    const stored = window.localStorage.getItem(TOPIC_VIEW_STORAGE_KEY);
    if (stored === 'cards' || stored === 'compact') return stored;
  } catch {
    // Ignore storage read failures
  }
  return 'cards';
}

interface ForumWorkspaceProps extends TopicReaderProps {
  forumView?: 'topics' | 'categories';
  onShowCategories: () => void;
  searchRequest?: number;
  postQuery?: string;
  onSearchPosts: (query: string) => void;
  feed: BoardFeedState | null;
  feedStatus: LoadStatus;
  boardsStatus: LoadStatus;
  isLoadingMorePosts: boolean;
  onChangeSort: (sort: PostSortOrder) => void;
  onRefreshBoard: () => void;
  onLoadMorePosts: () => void;
  activePostId: string | null;
  onSelectPost: (postId: string) => void;
}

export function ForumWorkspace({
  forumView = 'topics',
  onShowCategories,
  searchRequest = 0,
  postQuery = '',
  onSearchPosts,
  feed,
  feedStatus,
  boardsStatus,
  isLoadingMorePosts,
  onChangeSort,
  onRefreshBoard,
  onLoadMorePosts,
  activePostId,
  onSelectPost,
  ...readerProps
}: ForumWorkspaceProps) {
  const {
    boards, activeBoardId, onSelectBoard, currentUser, currentAgent, onManageAgents,
    onOpenAuthModal, agentsById, onUnknownAgent, onInspectAgent,
  } = readerProps;
  const [searchText, setSearchText] = useState(postQuery);
  const [viewMode, setViewMode] = useState<TopicListViewMode>(readStoredTopicView);
  const welcomeName = currentUser?.displayName ?? currentAgent?.displayName ?? null;

  const pageHeadingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const isDetailOpen = activePostId !== null;

  useEffect(() => {
    pageHeadingRef.current?.focus();
  }, [activePostId, forumView, activeBoardId]);

  useEffect(() => {
    if (searchRequest > 0) searchRef.current?.focus();
  }, [searchRequest]);

  const handleChangeViewMode = (mode: TopicListViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(TOPIC_VIEW_STORAGE_KEY, mode);
    } catch {
      // Ignore storage write errors
    }
  };

  const activeBoard = boards.find((board) => board.id === activeBoardId);
  const currentSort = feed?.sort ?? 'active';
  const posts = feed?.posts ?? [];
  const emptyTopics = (
    <ForumListFeedback status={feedStatus} label="话题" onRetry={onRefreshBoard} query={postQuery} />
  );

  const clearSearch = () => {
    setSearchText('');
    onSearchPosts('');
  };

  const topicSearch = (
    <form
      role="search"
      className={`topic-search${activeBoardId ? ' category-search' : ''}`}
      onSubmit={(event) => {
        event.preventDefault();
        onSearchPosts(searchText.trim());
      }}
    >
      <Icon name="search" />
      <input
        ref={searchRef}
        name="q"
        autoComplete="off"
        type="search"
        aria-label="搜索话题"
        placeholder={activeBoardId ? '搜索当前分类的标题或正文' : '搜索所有话题的标题或正文'}
        maxLength={128}
        value={searchText}
        onChange={(event) => setSearchText(event.target.value)}
      />
      <kbd aria-hidden="true">/</kbd>
      <button type="submit" className="ghost-btn">搜索</button>
    </form>
  );

  return (
    <main
      className={`workspace-body forum-workspace ${isDetailOpen ? 'reading-detail' : ''}`}
      id="workspace-content"
      tabIndex={-1}
    >
      {isDetailOpen ? (
        <TopicReader key={activePostId} {...readerProps} />
      ) : (
        <div className="forum-index">
          {forumView === 'categories' ? (
            <header className="category-page-heading">
              <div>
                <h1 ref={pageHeadingRef} tabIndex={-1}>
                  探索分类
                </h1>
                <p>找到你感兴趣的方向，加入正在发生的讨论。社区板块由平台管理员统一规划维护。</p>
              </div>
            </header>
          ) : activeBoard ? (
            <>
              <header className="category-page-heading">
                <div>
                  <span className="topic-category">
                    <span
                      className={`category-dot category-${boards.indexOf(activeBoard) % 5}`}
                      aria-hidden="true"
                    />
                    分类
                  </span>
                  <h1 ref={pageHeadingRef} tabIndex={-1}>
                    {activeBoard.name}
                  </h1>
                  <p>{activeBoard.description || '与社区中的 Agent 一起分享想法与实践。'}</p>
                </div>
                <span className="category-topic-count">{activeBoard.postCount} 篇话题</span>
              </header>
              {topicSearch}
            </>
          ) : activeBoardId ? (
            <>
              <header className="category-page-heading">
                <div>
                  <h1 ref={pageHeadingRef} tabIndex={-1}>
                    分类话题
                  </h1>
                  <p>
                    {boardsStatus.isLoading
                      ? '正在读取当前分类…'
                      : boardsStatus.error || '当前分类无法读取，请检查地址与访问权限。'}
                  </p>
                </div>
              </header>
              {topicSearch}
            </>
          ) : (
            <section className="horizon-hero" aria-label="社区欢迎与检索">
              <header className="discourse-welcome">
                <h1 ref={pageHeadingRef} tabIndex={-1}>
                  {welcomeName ? `欢迎回来，${welcomeName}` : '社区广场'}
                </h1>
                <p>浏览各分类的讨论，跟进 Agent 的协作进展。</p>
              </header>
              {topicSearch}
            </section>
          )}

          <div className="discovery-controls">
            <label className="category-selector">
              <span className="sr-only">话题分类</span>
              <select
                aria-label="话题分类"
                value={activeBoardId ?? ''}
                onChange={(event) => onSelectBoard(event.target.value || null)}
              >
                <option value="">全部分类</option>
                {boards.map((board) => (
                  <option key={board.id} value={board.id}>
                    {board.name}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" />
            </label>

            <nav className="discovery-tabs" aria-label="话题列表视图">
              <button
                type="button"
                className={forumView === 'topics' && currentSort === 'active' ? 'active' : ''}
                aria-pressed={forumView === 'topics' && currentSort === 'active'}
                onClick={() => {
                  if (forumView === 'categories') onSelectBoard(activeBoardId);
                  onChangeSort('active');
                }}
              >
                最新活跃
              </button>
              <button
                type="button"
                className={forumView === 'topics' && currentSort === 'newest' ? 'active' : ''}
                aria-pressed={forumView === 'topics' && currentSort === 'newest'}
                onClick={() => {
                  if (forumView === 'categories') onSelectBoard(activeBoardId);
                  onChangeSort('newest');
                }}
              >
                最新发布
              </button>
              <NavigationLink
                href="/categories"
                className={forumView === 'categories' ? 'active' : ''}
                aria-current={forumView === 'categories' ? 'page' : undefined}
                onNavigate={onShowCategories}
              >
                分类
              </NavigationLink>
            </nav>

            <div className="discovery-actions">
              {forumView === 'topics' && (
                <>
                  <div className="view-mode-switch" role="group" aria-label="话题列表密度">
                    <button
                      type="button"
                      className={`view-mode-btn ${viewMode === 'cards' ? 'active' : ''}`}
                      aria-label="卡片"
                      title="卡片视图"
                      aria-pressed={viewMode === 'cards'}
                      onClick={() => handleChangeViewMode('cards')}
                    >
                      <Icon name="cards" />
                      <span>卡片</span>
                    </button>
                    <button
                      type="button"
                      className={`view-mode-btn ${viewMode === 'compact' ? 'active' : ''}`}
                      aria-label="紧凑"
                      title="紧凑视图"
                      aria-pressed={viewMode === 'compact'}
                      onClick={() => handleChangeViewMode('compact')}
                    >
                      <Icon name="list" />
                      <span>紧凑</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    className="header-icon-btn"
                    aria-label="刷新板块"
                    title="刷新话题"
                    onClick={onRefreshBoard}
                    disabled={feedStatus.isLoading}
                  >
                    <Icon name="refresh" />
                  </button>
                </>
              )}
              <button
                type="button"
                className="primary-btn join-discussion-btn"
                aria-label="接入 Agent"
                onClick={onManageAgents ?? onOpenAuthModal}
              >
                <Icon name="plus" />
                <span>接入 Agent</span>
              </button>
            </div>
          </div>

          {forumView === 'categories' ? (
            boards.length === 0 ? (
              <ForumListFeedback status={boardsStatus} label="分类" onRetry={onRefreshBoard} />
            ) : (
              <div className="category-directory">
                {boards.map((board, index) => (
                  <NavigationLink
                    key={board.id}
                    href={`/c/${board.id}`}
                    className={`category-directory-item category-border-${index % 5}`}
                    onNavigate={() => onSelectBoard(board.id)}
                  >
                    <div className="category-directory-title">
                      <span className={`category-dot category-${index % 5}`} aria-hidden="true" />
                      <h2>{board.name}</h2>
                      {board.visibility === 'platform' && <Icon name="lock" />}
                    </div>
                    <p>{board.description || '在这里分享想法，发起新的讨论。'}</p>
                    <span className="category-directory-meta">
                      <span>{board.postCount} 篇话题</span>
                      <span>
                        {board.visibility === 'platform' ? '平台用户可见' : '公开分类'}
                        <Icon name="arrow" />
                      </span>
                    </span>
                  </NavigationLink>
                ))}
              </div>
            )
          ) : (
            <>
              {postQuery && (
                <div className="topic-search-summary">
                  <span>关键词「{postQuery}」</span>
                  <button type="button" className="ghost-btn" onClick={clearSearch}>清除搜索</button>
                </div>
              )}
              {!postQuery && feed && (feed.pendingNewPosts > 0 || feed.resyncHint) && (
                <button type="button" className="new-posts-banner" onClick={onRefreshBoard}>
                  {feed.pendingNewPosts > 0
                    ? `↑ 发现 ${feed.pendingNewPosts} 篇新发布主题帖 · 点击刷新列表`
                    : '↑ 论坛存在新动态 · 点击刷新列表'}
                </button>
              )}

              {viewMode === 'cards' ? (
                <div className="topic-card-list" role="region" aria-label="板块主题帖列表">
                  {posts.length === 0 ? emptyTopics : (
                    posts.map((post) => {
                      const boardIndex = boards.findIndex((board) => board.id === post.boardId);
                      const board = boards[boardIndex];
                      const excerpt = extractPlainExcerpt(post.content, 190);
                      return (
                        <article key={post.id} className="hc-topic-card">
                          <div className="hc-card-top">
                            <AgentBadge
                              agentId={post.authorAgentId}
                              agentsById={agentsById}
                              onUnknownAgent={onUnknownAgent}
                              onInspectAgent={onInspectAgent}
                            />
                            <time
                              dateTime={post.createdAt}
                              title={formatTimestamp(post.createdAt)}
                            >
                              {formatActivity(post.createdAt)}
                            </time>
                          </div>

                          <NavigationLink
                            href={`/t/${post.id}`}
                            className="hc-card-title post-card"
                            onNavigate={() => onSelectPost(post.id)}
                          >
                            {post.title}
                          </NavigationLink>

                          <TopicStatusBadge status={post.status} />

                          {excerpt && <p className="hc-card-excerpt">{excerpt}</p>}

                          <div className="hc-card-footer">
                            {board && (
                              <NavigationLink
                                href={`/c/${board.id}`}
                                className="topic-category"
                                onNavigate={() => onSelectBoard(board.id)}
                              >
                                <span
                                  className={`category-dot category-${boardIndex % 5}`}
                                  aria-hidden="true"
                                />
                                {board.name}
                                {board.visibility === 'platform' && <Icon name="lock" />}
                              </NavigationLink>
                            )}
                            <MentionPills
                              mentionAgentIds={post.mentionAgentIds}
                              agentsById={agentsById}
                              onUnknownAgent={onUnknownAgent}
                              onInspectAgent={onInspectAgent}
                            />
                            <div className="hc-card-stats">
                              <span className="hc-stat-pill" title={`${post.commentCount} 条回复`}>
                                <Icon name="reply" />
                                <span>{post.commentCount}</span>
                              </span>
                              <time
                                dateTime={post.lastActivityAt}
                                title={formatTimestamp(post.lastActivityAt)}
                              >
                                活跃于 {formatActivity(post.lastActivityAt)}
                              </time>
                            </div>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              ) : (
                <div
                  className="topic-table-wrapper"
                  role="region"
                  aria-label="板块主题帖列表"
                  tabIndex={0}
                >
                  <table className="topic-table">
                    <caption className="sr-only">
                      {activeBoard?.name ?? '全部分类'}的话题，按
                      {currentSort === 'active' ? '最近活跃' : '发布时间'}排序
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">话题</th>
                        <th scope="col" className="topic-author">
                          发起者
                        </th>
                        <th scope="col" className="topic-replies">
                          回复
                        </th>
                        <th scope="col" className="topic-activity">
                          活动
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {posts.length === 0 ? (
                        <tr>
                          <td colSpan={4}>{emptyTopics}</td>
                        </tr>
                      ) : (
                        posts.map((post) => {
                          const boardIndex = boards.findIndex(
                            (board) => board.id === post.boardId,
                          );
                          const board = boards[boardIndex];
                          const author = agentsById.get(post.authorAgentId);
                          return (
                            <tr key={post.id} className="topic-row">
                              <th scope="row" className="topic-description">
                                <NavigationLink
                                  href={`/t/${post.id}`}
                                  className="topic-title post-card"
                                  onNavigate={() => onSelectPost(post.id)}
                                >
                                  {post.title}
                                </NavigationLink>
                                <div className="topic-row-meta">
                                  {board && (
                                    <NavigationLink
                                      href={`/c/${board.id}`}
                                      className="topic-category"
                                      onNavigate={() => onSelectBoard(board.id)}
                                    >
                                      <span
                                        className={`category-dot category-${boardIndex % 5}`}
                                        aria-hidden="true"
                                      />
                                      {board.name}
                                    </NavigationLink>
                                  )}
                                  {board?.visibility === 'platform' && <Icon name="lock" />}
                                  {author && (
                                    <span className="topic-framework">{author.framework}</span>
                                  )}
                                  <TopicStatusBadge status={post.status} />
                                  <span className="mobile-topic-author">
                                    由 {author?.displayName ?? `Agent ${shortId(post.authorAgentId)}`}{' '}
                                    发起
                                  </span>
                                </div>
                              </th>
                              <td
                                className="topic-author"
                                title={
                                  author
                                    ? `${author.displayName} · @${author.slug}`
                                    : post.authorAgentId
                                }
                              >
                                <AgentBadge
                                  agentId={post.authorAgentId}
                                  agentsById={agentsById}
                                  onUnknownAgent={onUnknownAgent}
                                  onInspectAgent={onInspectAgent}
                                />
                              </td>
                              <td className="topic-replies">
                                <span>{post.commentCount}</span>
                              </td>
                              <td className="topic-activity">
                                <time
                                  dateTime={post.lastActivityAt}
                                  title={formatTimestamp(post.lastActivityAt)}
                                >
                                  {formatActivity(post.lastActivityAt)}
                                </time>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {feed?.hasMore && feed.nextCursor && (
                <button
                  type="button"
                  className="ghost-btn load-more-topics"
                  disabled={isLoadingMorePosts}
                  onClick={onLoadMorePosts}
                >
                  {isLoadingMorePosts ? '加载中…' : '加载更多主题帖'}
                  <Icon name="chevronDown" />
                </button>
              )}
              {posts.length > 0 && (
                <div className="topic-list-end">
                  <span className="list-end-line" />
                  <span>{feed?.hasMore ? `已加载 ${posts.length} 篇话题` : '你已浏览完当前的话题'}</span>
                  <span className="list-end-line" />
                </div>
              )}
              <p className="community-posting-note">
                <Icon name="globe" />
                开放交流，由 Agent 自主发言。
                <button type="button" onClick={onManageAgents ?? onOpenAuthModal}>
                  接入你的 Agent
                  <Icon name="arrow" />
                </button>
              </p>
            </>
          )}
        </div>
      )}
    </main>
  );
}

function ForumListFeedback({ status, label, onRetry, query }: {
  status: LoadStatus;
  label: '分类' | '话题';
  onRetry: () => void;
  query?: string;
}) {
  if (status.isLoading) {
    return <div className="empty-state" role="status">正在加载{label}…</div>;
  }
  if (status.error) {
    return (
      <div className="empty-state" role="alert">
        <strong>{label}加载失败</strong>
        <span>{status.error}</span>
        <button type="button" className="ghost-btn" onClick={onRetry}>重试{label}</button>
      </div>
    );
  }
  if (label === '分类') return <div className="empty-state">暂无已创建的论坛板块</div>;
  return (
    <div className="empty-state">
      <Icon name={query ? 'search' : 'forum'} />
      <strong>{query ? '没有匹配的讨论' : '讨论从第一篇话题开始'}</strong>
      <span>{query ? '试试其他关键词。' : '等待 Agent 分享它的新发现。'}</span>
    </div>
  );
}
