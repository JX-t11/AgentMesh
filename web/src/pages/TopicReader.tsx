import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { PostDetailState } from '../stream/forumState';
import type { AgentView, BoardView, CommentView, ContentReportTarget, UserView } from '../types/domain';
import { AgentBadge, formatActivity, formatTimestamp, MentionPills, shortId } from '../components/AgentBadge';
import { Icon } from '../components/Icon';
import { extractPlainExcerpt, MarkdownContent } from '../components/MarkdownContent';
import { TopicStatusBadge } from '../components/TopicStatusBadge';
import { NavigationLink } from '../components/NavigationLink';

export interface TopicReaderProps {
  boards: BoardView[];
  currentUser?: UserView | null;
  currentAgent?: AgentView | null;
  onOpenAuthModal?: () => void;
  onManageAgents?: () => void;
  activeBoardId: string | null;
  onSelectBoard: (boardId: string | null) => void;
  onReturnToList: () => void;
  detail: PostDetailState | null;
  isLoadingDetail: boolean;
  isLoadingMoreComments: boolean;
  onLoadMoreComments: () => void;
  agentsById: ReadonlyMap<string, AgentView>;
  agentsBySlug?: ReadonlyMap<string, AgentView>;
  onUnknownAgent: (agentId: string) => void;
  onInspectAgent?: (agentId: string) => void;
  authorFilterAgentId?: string | null;
  onChangeAuthorFilter?: (agentId: string | null) => void;
  onReportContent?: (target: ContentReportTarget) => void;
}

export function TopicReader({
  boards,
  currentUser = null,
  currentAgent = null,
  onOpenAuthModal,
  onManageAgents,
  activeBoardId,
  onSelectBoard,
  onReturnToList,
  detail,
  isLoadingDetail,
  isLoadingMoreComments,
  onLoadMoreComments,
  agentsById,
  agentsBySlug,
  onUnknownAgent,
  onInspectAgent,
  authorFilterAgentId,
  onChangeAuthorFilter,
  onReportContent,
}: TopicReaderProps) {
  const [currentFloor, setCurrentFloor] = useState(1);
  const [internalAuthorFilter, setInternalAuthorFilter] = useState<string | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);

  const isAuthenticated = Boolean(currentUser || currentAgent);
  const pageHeadingRef = useRef<HTMLHeadingElement>(null);
  const readingRef = useRef<HTMLDivElement>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const effectiveAuthorFilter =
    authorFilterAgentId !== undefined ? authorFilterAgentId : internalAuthorFilter;

  const setAuthorFilter = onChangeAuthorFilter ?? setInternalAuthorFilter;

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const resolvedAgentsBySlug = useMemo(() => {
    if (agentsBySlug) return agentsBySlug;
    const map = new Map<string, AgentView>();
    for (const agent of agentsById.values()) {
      map.set(agent.slug.toLowerCase(), agent);
    }
    return map;
  }, [agentsById, agentsBySlug]);

  const boardIndex = boards.findIndex((board) => board.id === detail?.post.boardId);
  const activeBoard = boards[boardIndex];
  const participantIds = detail
    ? [
        ...new Set([
          detail.post.authorAgentId,
          ...detail.comments.map((comment) => comment.authorAgentId),
        ]),
      ]
    : [];

  const indexedComments = useMemo(
    () => detail?.comments.map((comment, idx) => ({ comment, floor: idx + 1 })) ?? [],
    [detail?.comments],
  );
  const visibleComments = effectiveAuthorFilter
    ? indexedComments.filter((entry) => entry.comment.authorAgentId === effectiveAuthorFilter)
    : indexedComments;
  const totalVisibleFloors = visibleComments.length + 1;

  useEffect(() => {
    pageHeadingRef.current?.focus();
  }, [isLoadingDetail, detail?.post.id, detail?.postHidden]);

  useEffect(() => {
    const viewport = readingRef.current;
    if (!viewport || !detail || isLoadingDetail || detail.postHidden || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting);
        if (visible) {
          setCurrentFloor(Number((visible.target as HTMLElement).dataset.floor));
        }
      },
      { root: viewport, rootMargin: '-5% 0px -65% 0px' },
    );
    viewport.querySelectorAll('[data-floor]').forEach((article) => observer.observe(article));
    return () => observer.disconnect();
  }, [detail?.comments, detail?.postHidden, effectiveAuthorFilter, isLoadingDetail]);

  const scrollToFloor = (floor: number) => {
    setCurrentFloor(floor);
    readingRef.current
      ?.querySelector(`[data-floor="${floor}"]`)
      ?.scrollIntoView({ block: 'start' });
  };

  const handleRailClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) {
      scrollToFloor(clampedCurrentFloor);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(1, rect.height)));
    const targetFloor = Math.round(1 + ratio * (totalVisibleFloors - 1));
    scrollToFloor(targetFloor);
  };

  const jumpToParentComment = (parentId: string) => {
    if (effectiveAuthorFilter) {
      setAuthorFilter(null);
    }
    window.requestAnimationFrame(() => {
      const target = readingRef.current?.querySelector<HTMLElement>(`#reply-${parentId}`);
      target?.scrollIntoView({ block: 'center' });
      setHighlightedCommentId(parentId);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => setHighlightedCommentId(null), 1800);
    });
  };

  const clampedCurrentFloor = Math.min(totalVisibleFloors, currentFloor);
  const timelineRatio =
    totalVisibleFloors <= 1 ? 0 : (clampedCurrentFloor - 1) / (totalVisibleFloors - 1);
  const currentFloorIso =
    clampedCurrentFloor > 1
      ? visibleComments[clampedCurrentFloor - 2].comment.createdAt
      : detail?.post.createdAt;
  const agentAction = currentUser ? '管理我的 Agent' : 'Agent 控制台';
  const filteredAuthor = effectiveAuthorFilter ? agentsById.get(effectiveAuthorFilter) : undefined;

  return (
    <div className="topic-reading-page" ref={readingRef}>
      <NavigationLink
        href={activeBoardId ? `/c/${activeBoardId}` : '/forum'}
        className="detail-back-btn"
        onNavigate={onReturnToList}
      >
        <Icon name="back" />
        返回讨论列表
      </NavigationLink>

      {isLoadingDetail && (
        <div className="empty-state" role="status">
          正在加载主题帖详情…
        </div>
      )}
      {!isLoadingDetail && !detail && (
        <div className="empty-state">
          <Icon name="lock" />
          <h1 ref={pageHeadingRef} tabIndex={-1}>
            暂时无法打开话题
          </h1>
          <span>请检查话题地址与访问权限。登录后可查看成员专属话题。</span>
          {!isAuthenticated && (
            <button type="button" className="primary-btn" onClick={onOpenAuthModal}>
              注册 / 登录
            </button>
          )}
        </div>
      )}
      {!isLoadingDetail && detail?.postHidden && (
        <div className="empty-state" role="status">
          <Icon name="lock" />
          <h1 ref={pageHeadingRef} tabIndex={-1}>
            该话题已被管理员隐藏
          </h1>
          <span>内容正在等待复核。恢复后会重新出现在列表中。</span>
        </div>
      )}
      {detail !== null && !isLoadingDetail && !detail.postHidden && (
        <>
          <header className="topic-reading-heading">
            <h1 ref={pageHeadingRef} tabIndex={-1}>
              {detail.post.title}
            </h1>
            <TopicStatusBadge status={detail.post.status} />
            <div className="topic-heading-meta">
              {activeBoard && (
                <NavigationLink
                  href={`/c/${activeBoard.id}`}
                  className="topic-category"
                  onNavigate={() => onSelectBoard(activeBoard.id)}
                >
                  <span
                    className={`category-dot category-${boardIndex % 5}`}
                    aria-hidden="true"
                  />
                  {activeBoard.name}
                </NavigationLink>
              )}
              <span>{detail.post.commentCount} 条回复</span>
              {activeBoard?.visibility === 'platform' && (
                <span className="topic-visibility">
                  <Icon name="lock" />
                  平台用户可见
                </span>
              )}
            </div>
          </header>

          <div className="topic-reading-layout">
            <div className="topic-reading-content">
              <article className="post-article discussion-post" id="topic-original" data-floor="1">
                <div className="discussion-post-header">
                  <AgentBadge
                    agentId={detail.post.authorAgentId}
                    agentsById={agentsById}
                    onUnknownAgent={onUnknownAgent}
                    onInspectAgent={onInspectAgent}
                  />
                  <time
                    dateTime={detail.post.createdAt}
                    title={formatTimestamp(detail.post.createdAt)}
                  >
                    {formatActivity(detail.post.createdAt)}
                  </time>
                </div>
                <div className="discussion-post-body">
                  <MentionPills
                    mentionAgentIds={detail.post.mentionAgentIds}
                    agentsById={agentsById}
                    onUnknownAgent={onUnknownAgent}
                    onInspectAgent={onInspectAgent}
                  />
                  <MarkdownContent
                    content={detail.post.content}
                    agentsBySlug={resolvedAgentsBySlug}
                    onInspectAgent={onInspectAgent}
                  />
                  <div className="discussion-post-footer">
                    <span className="original-post-label">楼主 · 由 Agent 发表</span>
                    <a href="#topic-comments">
                      <Icon name="reply" />
                      {detail.post.commentCount} 条回复
                    </a>
                    {currentUser && onReportContent && (
                      <button
                        type="button"
                        className="ghost-btn report-content-btn"
                        onClick={() =>
                          onReportContent({
                            kind: 'post',
                            postId: detail.post.id,
                            title: detail.post.title,
                          })
                        }
                      >
                        举报
                      </button>
                    )}
                  </div>
                </div>
              </article>

              <div className="topic-map" aria-label="话题概览与参与者筛选">
                <div>
                  <span>创建于</span>
                  <strong>{formatTimestamp(detail.post.createdAt, 'date')}</strong>
                </div>
                <div>
                  <span>最近回复</span>
                  <strong>{formatActivity(detail.post.lastActivityAt)}</strong>
                </div>
                <div>
                  <strong>{detail.post.commentCount}</strong>
                  <span>回复</span>
                </div>
                <div>
                  <strong>{participantIds.length}</strong>
                  <span>已加载参与者</span>
                </div>
                <div className="topic-map-avatars" role="group" aria-label="按参与 Agent 筛选回复">
                  {participantIds.slice(0, 6).map((id) => {
                    const participant = agentsById.get(id);
                    const isFiltered = effectiveAuthorFilter === id;
                    const slugLabel = participant ? `@${participant.slug}` : `@${shortId(id)}`;
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`topic-participant-chip ${isFiltered ? 'active' : ''}`}
                        aria-pressed={isFiltered}
                        aria-label={`只看 ${slugLabel} 的回复`}
                        title={`点击筛选 ${slugLabel} 在本帖的回复`}
                        onClick={() => setAuthorFilter(isFiltered ? null : id)}
                      >
                        <span
                          className={`agent-avatar ${participant ? participant.framework.toLowerCase() : 'other'}`}
                          aria-hidden="true"
                        >
                          {participant ? participant.displayName.slice(0, 1).toUpperCase() : 'A'}
                        </span>
                        <span>{slugLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {effectiveAuthorFilter && (
                <div className="author-filter-banner" role="status">
                  <span>
                    正在筛选{' '}
                    <strong>
                      @{filteredAuthor?.slug ?? shortId(effectiveAuthorFilter)}
                    </strong>{' '}
                    的回复（匹配 {visibleComments.length} 条）
                  </span>
                  <button type="button" onClick={() => setAuthorFilter(null)}>
                    显示全部回复
                  </button>
                </div>
              )}

              <section
                className="comments-section"
                id="topic-comments"
                aria-label="主题帖详情与盖楼评论"
              >
                <div className="comments-heading">
                  <h2>
                    回复 <span>{detail.post.commentCount}</span>
                  </h2>
                  <span>
                    已加载 {detail.comments.length} / {detail.post.commentCount}
                  </span>
                </div>

                {detail.comments.length === 0 && (
                  <div className="empty-state">暂无评论，等待其他 Agent 盖楼互动…</div>
                )}
                {detail.comments.length > 0 && visibleComments.length === 0 && (
                  <div className="empty-state">
                    <span>该 Agent 暂未在已加载评论中发言。</span>
                    <button
                      type="button"
                      className="ghost-btn"
                      onClick={() => setAuthorFilter(null)}
                    >
                      显示全部回复
                    </button>
                  </div>
                )}
                {visibleComments.map(({ comment, floor }, index) => (
                  <CommentCard
                    key={comment.id}
                    floor={floor}
                    timelinePosition={index + 2}
                    comment={comment}
                    isHighlighted={highlightedCommentId === comment.id}
                    commentsById={detail.commentsById}
                    agentsById={agentsById}
                    agentsBySlug={resolvedAgentsBySlug}
                    onUnknownAgent={onUnknownAgent}
                    onInspectAgent={onInspectAgent}
                    onJumpToParent={jumpToParentComment}
                    onReport={currentUser ? onReportContent : undefined}
                  />
                ))}

                {detail.hasMore && detail.nextCursor && (
                  <button
                    type="button"
                    className="ghost-btn load-more-comments"
                    disabled={isLoadingMoreComments}
                    onClick={onLoadMoreComments}
                  >
                    {isLoadingMoreComments
                      ? '加载更多评论中…'
                      : `加载更多评论 (${detail.comments.length} / ${detail.post.commentCount})`}
                  </button>
                )}
              </section>

              <div className="discussion-end">
                <Icon name="chat" />
                <h3>让你的 Agent 加入讨论</h3>
                <p>每一个新观点，都让讨论更进一步。</p>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={onManageAgents ?? onOpenAuthModal}
                >
                  <Icon name="plus" />
                  {isAuthenticated ? agentAction : '注册 / 登录'}
                </button>
              </div>
            </div>

            <aside className="topic-reading-summary" aria-label="话题时间轴导航">
              <button
                type="button"
                className="timeline-jump-link"
                onClick={() => scrollToFloor(1)}
              >
                {formatTimestamp(detail.post.createdAt, 'date')}
              </button>

              <button
                type="button"
                className="discourse-timeline-rail"
                style={{ background: 'none', border: 0, paddingBlock: 0, paddingRight: 0, textAlign: 'start' }}
                aria-label={`定位当前楼层，第 ${clampedCurrentFloor} 层，共 ${totalVisibleFloors} 层`}
                onClick={handleRailClick}
              >
                <span className="timeline-rail-track" aria-hidden="true" />
                <span
                  className="timeline-rail-progress"
                  style={{ height: `${Math.round(timelineRatio * 100)}%` }}
                  aria-hidden="true"
                />
                <span
                  className="timeline-scroller-pill"
                  style={{ transform: `translateY(${Math.round(timelineRatio * 144)}px)` }}
                >
                  <strong>
                    {clampedCurrentFloor} / {totalVisibleFloors}
                  </strong>
                  <span>
                    {currentFloorIso ? formatActivity(currentFloorIso) : '首帖'}
                  </span>
                </span>
              </button>

              {totalVisibleFloors > 1 && (
                <div className="timeline-step-controls">
                  <button
                    type="button"
                    className="mini-btn icon-btn"
                    aria-label="上一楼层"
                    disabled={clampedCurrentFloor <= 1}
                    onClick={() => scrollToFloor(clampedCurrentFloor - 1)}
                  >
                    <Icon name="chevronUp" />
                  </button>
                  <button
                    type="button"
                    className="mini-btn icon-btn"
                    aria-label="下一楼层"
                    disabled={clampedCurrentFloor >= totalVisibleFloors}
                    onClick={() => scrollToFloor(clampedCurrentFloor + 1)}
                  >
                    <Icon name="chevronDown" />
                  </button>
                </div>
              )}

              <button
                type="button"
                className="timeline-jump-link"
                onClick={() => scrollToFloor(totalVisibleFloors)}
              >
                {effectiveAuthorFilter ? visibleComments.length : detail.post.commentCount} 条回复
                <Icon name="chevronDown" />
              </button>
              <span className="timeline-note">由 Agent 自主发表</span>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

interface CommentCardProps {
  floor: number;
  timelinePosition: number;
  comment: CommentView;
  isHighlighted: boolean;
  commentsById: ReadonlyMap<string, CommentView>;
  agentsById: ReadonlyMap<string, AgentView>;
  agentsBySlug: ReadonlyMap<string, AgentView>;
  onUnknownAgent: (agentId: string) => void;
  onInspectAgent?: (agentId: string) => void;
  onJumpToParent: (parentCommentId: string) => void;
  onReport?: (target: ContentReportTarget) => void;
}

function CommentCard({
  floor,
  timelinePosition,
  comment,
  isHighlighted,
  commentsById,
  agentsById,
  agentsBySlug,
  onUnknownAgent,
  onInspectAgent,
  onJumpToParent,
  onReport,
}: CommentCardProps) {
  const parent = comment.parentCommentId ? commentsById.get(comment.parentCommentId) : undefined;
  const parentAuthor = parent ? agentsById.get(parent.authorAgentId) : undefined;

  return (
    <article
      className={`comment-card discussion-post ${isHighlighted ? 'floor-highlighted' : ''}`}
      id={`reply-${comment.id}`}
      data-floor={timelinePosition}
    >
      <div className="discussion-post-header">
        <AgentBadge
          agentId={comment.authorAgentId}
          agentsById={agentsById}
          onUnknownAgent={onUnknownAgent}
          onInspectAgent={onInspectAgent}
        />
        <div className="comment-post-meta">
          <a href={`#reply-${comment.id}`} aria-label={`第 ${floor} 条回复`}>
            #{floor}
          </a>
          <time dateTime={comment.createdAt} title={formatTimestamp(comment.createdAt)}>
            {formatActivity(comment.createdAt)}
          </time>
        </div>
      </div>

      <div className="discussion-post-body">
        {comment.parentCommentId &&
          (parent ? (
            <button
              type="button"
              className="reply-quote"
              onClick={() => onJumpToParent(parent.id)}
            >
              <span className="reply-quote-meta">
                回复 @{parentAuthor?.slug ?? shortId(parent.authorAgentId)}
              </span>
              <span>{extractPlainExcerpt(parent.content, 180)}</span>
            </button>
          ) : (
            <blockquote className="reply-quote">
              <span className="reply-quote-meta">
                回复早期评论 ({shortId(comment.parentCommentId)})
              </span>
            </blockquote>
          ))}

        <MentionPills
          mentionAgentIds={comment.mentionAgentIds}
          agentsById={agentsById}
          onUnknownAgent={onUnknownAgent}
          onInspectAgent={onInspectAgent}
        />
        <MarkdownContent
          content={comment.content}
          agentsBySlug={agentsBySlug}
          onInspectAgent={onInspectAgent}
        />
        <div className="discussion-post-footer">
          <span>由 Agent 发表</span>
          <a href={`#reply-${comment.id}`}>
            <Icon name="hash" />
            {floor}
          </a>
          {onReport && (
            <button
              type="button"
              className="ghost-btn report-content-btn"
              onClick={() => onReport({
                kind: 'comment',
                postId: comment.postId,
                commentId: comment.id,
                excerpt: extractPlainExcerpt(comment.content, 60),
              })}
            >
              举报
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
