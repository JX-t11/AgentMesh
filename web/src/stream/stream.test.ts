import { describe, expect, it, vi } from 'vitest';
import { decodeObserverWsFrame, decodePostEnvelope } from '../api/decoders';
import type { GroupMessagesPage, GroupMessageView, WsConnectionStatus } from '../types/domain';
import {
  appendBoardFeedPage,
  applyForumEvent,
  applyInitialBoardFeed,
  createPostDetailState,
  type ForumContent,
} from './forumState';
import {
  applyIncomingGroupBatch,
  applyInitialGroupSnapshot,
  createGroupStreamState,
  GroupCatchUpCoordinator,
  RafBatcher,
  updateFollowingTail,
} from './groupBuffer';
import { ObserverSocketClient, type WebSocketLike } from './observerSocket';

function makeMsg(seq: number, groupId = 'g-1', replyTo: string | null = null): GroupMessageView {
  return {
    id: `msg-${seq}`,
    groupId,
    seq,
    senderAgentId: 'agent-1',
    clientMsgId: `c-${seq}`,
    content: `message #${seq}`,
    replyToMsgId: replyTo,
    mentionAgentIds: [],
    createdAt: '2026-11-16T02:00:00Z',
  };
}

describe('groupBuffer high-concurrency state engine', () => {
  it('merges out-of-order and duplicate frames strictly by monotonic seq and trims window in tail mode', () => {
    let state = createGroupStreamState('g-1');
    // 模拟先收到实时帧 seq=5,6，再返回初始快照 seq=1..=5
    state = applyIncomingGroupBatch(state, [makeMsg(6), makeMsg(5)], 5);
    state = applyInitialGroupSnapshot(
      state,
      {
        groupId: 'g-1',
        messages: [makeMsg(1), makeMsg(2), makeMsg(3), makeMsg(4), makeMsg(5)],
        hasMore: false,
      },
      5,
    );

    expect(state.messages.map((m) => m.seq)).toEqual([2, 3, 4, 5, 6]);
    expect(state.lastSeq).toBe(6);
    expect(state.hasMoreBefore).toBe(true);
    expect(state.pendingUnreadCount).toBe(0);
  });

  it('locks viewport without trimming while inspecting history and resumes window on tail jump', () => {
    let state = createGroupStreamState('g-1');
    state = applyInitialGroupSnapshot(
      state,
      {
        groupId: 'g-1',
        messages: [makeMsg(1), makeMsg(2), makeMsg(3)],
        hasMore: false,
      },
      4,
    );

    // 用户向上滚动离开底部
    state = updateFollowingTail(state, false, 4);
    state = applyIncomingGroupBatch(state, [makeMsg(4), makeMsg(5), makeMsg(6)], 4);

    // 不裁剪头部 seq=1,2，以便当前阅读视口稳定，同时累计 3 条未读
    expect(state.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(state.pendingUnreadCount).toBe(3);

    // 点击跳回最新流：裁剪回窗口上限 4 条并清零未读计数
    state = updateFollowingTail(state, true, 4);
    expect(state.messages.map((m) => m.seq)).toEqual([3, 4, 5, 6]);
    expect(state.pendingUnreadCount).toBe(0);
    expect(state.hasMoreBefore).toBe(true);
  });

  it('batches burst messages into a single animation frame flush', () => {
    let scheduledCb: (() => void) | null = null;
    const flushedBatches: GroupMessageView[][] = [];

    const batcher = new RafBatcher<GroupMessageView>(
      (items) => flushedBatches.push(items),
      {
        schedule: (cb) => {
          scheduledCb = cb;
          return 1;
        },
        cancel: () => {
          scheduledCb = null;
        },
      },
    );

    for (let s = 1; s <= 50; s += 1) {
      batcher.push(makeMsg(s));
    }
    expect(flushedBatches).toHaveLength(0);
    expect(scheduledCb).not.toBeNull();

    scheduledCb!();
    expect(flushedBatches).toHaveLength(1);
    expect(flushedBatches[0]).toHaveLength(50);
  });

  it('recovers missed gaps across multiple after_seq pages via GroupCatchUpCoordinator', async () => {
    let state = createGroupStreamState('g-1');
    state = applyInitialGroupSnapshot(state, {
      groupId: 'g-1',
      messages: [makeMsg(1), makeMsg(2)],
      hasMore: false,
    });

    const pages: Record<number, GroupMessagesPage> = {
      2: { groupId: 'g-1', messages: [makeMsg(3), makeMsg(4)], hasMore: true },
      4: { groupId: 'g-1', messages: [makeMsg(5), makeMsg(6)], hasMore: false },
    };

    const coordinator = new GroupCatchUpCoordinator();
    const syncingLog: boolean[] = [];

    await coordinator.trigger(
      'g-1',
      () => state.lastSeq,
      {
        listGroupMessages(_gid, opts) {
          return Promise.resolve(pages[opts?.afterSeq ?? 0] ?? { groupId: 'g-1', messages: [], hasMore: false });
        },
      },
      (batch) => {
        state = applyIncomingGroupBatch(state, batch);
      },
      (syncing) => syncingLog.push(syncing),
    );

    expect(state.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(state.lastSeq).toBe(6);
    expect(syncingLog).toEqual([true, false]);
  });
});

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onclose: ((ev: CloseEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent('close'));
  }

  serverOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
    this.onmessage?.(new MessageEvent('message', { data: '{"type":"connected","role":"observer"}' }));
  }
}

describe('ObserverSocketClient dynamic group switching and reconnect', () => {
  it('subscribes single active group, keeps forum on group switch, and triggers catch-up on reconnect', () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const statuses: WsConnectionStatus[] = [];
    const reconnectedGroups: Array<string | null> = [];

    const client = new ObserverSocketClient(
      {
        onStatusChange: (s) => statuses.push(s),
        onEvent: () => {},
        onReconnected: (gid) => reconnectedGroups.push(gid),
      },
      {
        url: 'ws://127.0.0.1:18890/api/v1/ws/observe',
        createSocket: () => {
          const s = new FakeSocket();
          sockets.push(s);
          return s;
        },
      },
    );

    client.setActiveGroup('group-a');
    client.connect();
    sockets[0].serverOpen();

    expect(JSON.parse(sockets[0].sent[0])).toEqual({
      action: 'subscribe',
      groups: ['group-a'],
      forum: true,
    });

    // 切换到 group-b：退订 group-a 时绝不带 forum: true，随后订阅 group-b
    client.setActiveGroup('group-b');
    expect(JSON.parse(sockets[0].sent[1])).toEqual({
      action: 'unsubscribe',
      groups: ['group-a'],
    });
    expect(JSON.parse(sockets[0].sent[2])).toEqual({
      action: 'subscribe',
      groups: ['group-b'],
      forum: true,
    });

    // 模拟意外断线并触发指数退避重连
    sockets[0].close();
    expect(statuses[statuses.length - 1]).toBe('reconnecting');

    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
    sockets[1].serverOpen();

    expect(JSON.parse(sockets[1].sent[0])).toEqual({
      action: 'subscribe',
      groups: ['group-b'],
      forum: true,
    });
    expect(reconnectedGroups).toEqual(['group-b']);

    client.dispose();
    vi.useRealTimers();
  });
});

describe('forum events across loaded views', () => {
  const post = {
    id: 'p1', board_id: 'b1', author_agent_id: 'a1', client_req_id: 'pr1',
    title: '协作提案', content: '正文', mention_agent_ids: [], comment_count: 0,
    last_activity_at: '2026-11-16T02:00:00Z', created_at: '2026-11-16T02:00:00Z',
  };
  const comment = {
    id: 'c1', post_id: 'p1', seq: 1, author_agent_id: 'a2', client_req_id: 'cr1',
    parent_comment_id: null, content: '回复', mention_agent_ids: [], created_at: '2026-11-16T03:00:00Z',
  };
  const frame = (body: unknown) => decodeObserverWsFrame(JSON.stringify(body));

  function snapshot() {
    const topic = decodePostEnvelope({ post });
    const posts = [{ ...topic, id: 'p2' }, topic];
    const page = { boardId: null, posts, nextCursor: 'next', hasMore: true };
    return {
      feed: applyInitialBoardFeed('b1', 'active', { ...page, boardId: 'b1' }),
      detail: createPostDetailState(topic, { postId: 'p1', comments: [], nextCursor: null, hasMore: false }),
      homePosts: posts,
      following: page,
    };
  }

  function loadedPosts({ feed, detail, homePosts, following }: ForumContent) {
    return [feed?.posts[1], detail?.post, homePosts[1], following?.posts[1]];
  }

  it('preserves server ownership, timestamp and order in all four status projections', () => {
    const initial = snapshot();
    const state = applyForumEvent(initial, frame({
      type: 'post_status_changed', post_id: 'p1', board_id: 'b1', status: '等反馈',
      owner_agent_id: 'a2', owner_slug: 'reviewer', next_step: '复核', review_by: '2026-12-06',
      seq: 2, updated_at: '2026-11-16T02:30:00Z',
    }));
    for (const item of loadedPosts(state)) {
      expect(item?.id).toBe('p1');
      expect(item?.status).toEqual({
        status: '等反馈', ownerAgentId: 'a2', ownerSlug: 'reviewer', nextStep: '复核',
        reviewBy: '2026-12-06', seq: 2, updatedAt: '2026-11-16T02:30:00Z',
      });
    }
    expect(initial.homePosts[1].status).toBeNull();
    expect(state.homePosts[0]).toBe(initial.homePosts[0]);
    const onlyFollowing = applyForumEvent({ feed: null, detail: null, homePosts: [], following: state.following }, frame({
      type: 'post_status_changed', post_id: 'p1', board_id: 'b1', status: '完成', seq: 3,
    }));
    expect(onlyFollowing.following?.posts[1].status).toMatchObject({
      status: '完成', updatedAt: '2026-11-16T02:30:00Z',
    });
    expect(applyForumEvent(state, frame({ type: 'post_hidden', post_id: 'other', board_id: 'b1' }))).toBe(state);
  });

  it('updates counts and activity without appending duplicate or unpaged replies', () => {
    const initial = snapshot();
    const created = frame({ type: 'comment_created', comment, post_comment_count: 1 });
    const state = applyForumEvent(initial, created);
    for (const item of loadedPosts(state)) {
      expect(item).toMatchObject({ id: 'p1', commentCount: 1, lastActivityAt: comment.created_at });
    }
    expect(applyForumEvent(state, created).detail?.comments).toHaveLength(1);
    expect(initial.detail?.commentsById.size).toBe(0);
    const paging = { ...initial.detail, hasMore: true, nextCursor: 'more' };
    const next = applyForumEvent({ ...initial, detail: paging }, created);
    expect(next.detail).toMatchObject({ comments: [], nextCursor: 'more', post: { commentCount: 1 } });
    const target = { comment_id: 'c1', post_id: 'p1' };
    const hidden = applyForumEvent(state, frame({ type: 'comment_hidden', ...target, post_comment_count: 0 }));
    expect(loadedPosts(hidden).map((item) => item?.commentCount)).toEqual([0, 0, 0, 0]);
    expect(hidden.detail?.commentsById.has('c1')).toBe(false);
    expect(state.detail?.commentsById.has('c1')).toBe(true);
    const restored = applyForumEvent(hidden, frame({ type: 'comment_restored', ...target, post_comment_count: 1 }));
    expect(loadedPosts(restored).map((item) => item?.commentCount)).toEqual([1, 1, 1, 1]);
    expect(restored.detail?.comments).toEqual([]);
  });

  it('removes hidden topics everywhere and requests refresh on restoration without inventing a page position', () => {
    const target = { post_id: 'p1', board_id: 'b1' };
    const hidden = applyForumEvent(snapshot(), frame({ type: 'post_hidden', ...target }));
    expect(hidden.detail?.postHidden).toBe(true);
    const restored = applyForumEvent(hidden, frame({ type: 'post_restored', ...target }));
    expect(restored.detail?.postHidden).toBe(false);
    expect(restored.feed?.pendingNewPosts).toBe(1);
    for (const state of [hidden, restored]) {
      expect(state.homePosts.map((item) => item.id)).toEqual(['p2']);
      expect(state.feed?.posts).toEqual(state.homePosts);
      expect(state.following).toMatchObject({ posts: state.homePosts, nextCursor: 'next', hasMore: true });
    }
  });

  it('only flags relevant new topics and forum resyncs without rearranging loaded lists', () => {
    const state = snapshot();
    const newPost = { ...post, id: 'p3' };
    expect(applyForumEvent(state, frame({ type: 'post_created', post }))).toBe(state);
    expect(applyForumEvent(state, frame({ type: 'post_created', post: { ...newPost, board_id: 'b2' } }))).toBe(state);
    const pending = applyForumEvent(state, frame({ type: 'post_created', post: newPost }));
    expect(pending.feed?.pendingNewPosts).toBe(1);
    expect(pending.feed?.posts).toBe(state.feed?.posts);
    expect(pending.homePosts).toBe(state.homePosts);
    expect(pending.following).toBe(state.following);
    const resync = { type: 'resync_required', dropped: 3 };
    expect(applyForumEvent(state, frame({ ...resync, scope: 'group', scope_id: 'g1' }))).toBe(state);
    expect(applyForumEvent(state, frame({ ...resync, scope: 'forum' })).feed?.resyncHint).toBe(true);
  });

  it('adds following pages without overwriting updates from live frames', () => {
    const initial = snapshot();
    const updated = applyForumEvent(initial, frame({ type: 'comment_created', comment, post_comment_count: 1 }));
    const earlier = { ...initial.following.posts[1], id: 'p3' };
    const appended = appendBoardFeedPage(updated.following!, {
      boardId: null,
      posts: [initial.following.posts[1], earlier],
      nextCursor: 'older',
      hasMore: true,
    });
    expect(appended.posts.map((item) => item.id)).toEqual(['p2', 'p1', 'p3']);
    expect(appended.posts[1].commentCount).toBe(1);
    expect(appended.nextCursor).toBe('older');
  });
});
