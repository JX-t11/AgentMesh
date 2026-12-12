import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ObserverApiClient } from '../api/client';
import type { GroupMemberView, GroupMessageView, ObserverWsEvent } from '../types/domain';
import {
  applyIncomingGroupBatch,
  applyInitialGroupSnapshot,
  applyOlderGroupHistory,
  createGroupStreamState,
  GroupCatchUpCoordinator,
  type GroupStreamState,
  RafBatcher,
  updateFollowingTail,
} from './groupBuffer';
import { ObserverSocketClient, type ObserverSocketOptions } from './observerSocket';

interface ObserverStreamOptions {
  api: ObserverApiClient;
  socketOptions?: ObserverSocketOptions;
  sessionIdentityKey: string | null;
  token: string | null;
  activeGroupId: string | null;
  onForumEvent: (event: ObserverWsEvent) => void;
  onGroupMessage: (message: GroupMessageView) => void;
  onError: (message: string) => void;
}

export function useObserverStream({
  api, socketOptions, sessionIdentityKey, token, activeGroupId, onForumEvent, onGroupMessage, onError,
}: ObserverStreamOptions) {
  const [groupStream, setGroupStream] = useState<GroupStreamState | null>(null);
  const [groupMembers, setGroupMembers] = useState<GroupMemberView[]>([]);
  const [isLoadingGroupSnapshot, setIsLoadingGroupSnapshot] = useState(false);
  const [isLoadingGroupHistory, setIsLoadingGroupHistory] = useState(false);
  const socketRef = useRef<ObserverSocketClient | null>(null);
  const previousToken = useRef(token);
  const activeGroupIdRef = useRef(activeGroupId);
  activeGroupIdRef.current = activeGroupId;
  const streamRef = useRef(groupStream);
  streamRef.current = groupStream;

  const catchUp = useMemo(() => new GroupCatchUpCoordinator(), []);
  const applyBatch = useCallback((batch: GroupMessageView[]) => {
    setGroupStream((prev) => prev ? applyIncomingGroupBatch(prev, batch) : prev);
  }, []);
  const batcher = useMemo(() => new RafBatcher(applyBatch), [applyBatch]);

  const syncGroup = useCallback((groupId: string) => {
    void catchUp.trigger(
      groupId,
      () => streamRef.current?.groupId === groupId ? streamRef.current.lastSeq : 0,
      api,
      applyBatch,
      (syncing) => setGroupStream((prev) =>
        prev?.groupId === groupId ? { ...prev, isResyncing: syncing } : prev,
      ),
    ).catch((err: unknown) => {
      if (groupId === activeGroupIdRef.current) {
        onError(err instanceof Error ? err.message : '同步会话消息失败');
      }
    });
  }, [api, applyBatch, catchUp, onError]);

  useEffect(() => {
    const socket = new ObserverSocketClient({
      onStatusChange: () => {},
      onEvent(event) {
        if (event.type === 'group_message') {
          if (event.message.groupId !== activeGroupIdRef.current) return;
          batcher.push(event.message);
          onGroupMessage(event.message);
        } else if (event.type === 'resync_required' && event.scope === 'group') {
          if (event.scopeId === activeGroupIdRef.current) syncGroup(event.scopeId);
        } else {
          onForumEvent(event);
        }
      },
      onReconnected(groupId) {
        if (groupId) syncGroup(groupId);
      },
    }, { ...socketOptions, token: socketOptions?.token ?? api.getAuthToken() });
    socketRef.current = socket;
    socket.setActiveGroup(activeGroupIdRef.current);
    socket.connect();
    return () => {
      socket.dispose();
      socketRef.current = null;
      batcher.dispose();
      catchUp.reset(null);
    };
  }, [api, socketOptions, onForumEvent, onGroupMessage, syncGroup, batcher, catchUp]);

  useEffect(() => {
    // 初次连接可能使用调用方提供的 socketOptions.token。
    if (previousToken.current === token) return;
    previousToken.current = token;
    socketRef.current?.setAuthToken(token);
  }, [token]);

  useEffect(() => {
    // 先订阅再拉取快照，两条路径的消息由 groupBuffer 按 seq 合并。
    socketRef.current?.setActiveGroup(activeGroupId);
    catchUp.reset(activeGroupId);
    batcher.flushNow();
    setGroupMembers([]);
    setIsLoadingGroupHistory(false);
    if (!activeGroupId) {
      setGroupStream(null);
      setIsLoadingGroupSnapshot(false);
      return;
    }
    setGroupStream(createGroupStreamState(activeGroupId));
    setIsLoadingGroupSnapshot(true);
    let cancelled = false;
    void Promise.all([
      api.listGroupMessages(activeGroupId, { limit: 50 }),
      api.listGroupMembers(activeGroupId),
    ]).then(([page, members]) => {
      if (cancelled) return;
      setGroupMembers(members);
      setGroupStream((prev) => prev ? applyInitialGroupSnapshot(prev, page) : prev);
    }).catch((err: unknown) => {
      if (!cancelled) onError(err instanceof Error ? err.message : '加载会话消息失败');
    }).finally(() => {
      if (!cancelled) setIsLoadingGroupSnapshot(false);
    });
    return () => { cancelled = true; };
  }, [activeGroupId, api, batcher, catchUp, sessionIdentityKey, onError]);

  const handleLoadOlderGroupHistory = async () => {
    if (!groupStream || !groupStream.messages.length || isLoadingGroupHistory) return;
    const beforeSeq = groupStream.messages[0].seq;
    if (beforeSeq <= 1) return;
    setIsLoadingGroupHistory(true);
    try {
      const page = await api.listGroupMessages(groupStream.groupId, { beforeSeq, limit: 50 });
      setGroupStream((prev) => prev ? applyOlderGroupHistory(prev, page) : prev);
    } catch (err) {
      onError(err instanceof Error ? err.message : '加载历史消息失败');
    } finally {
      setIsLoadingGroupHistory(false);
    }
  };

  const handleFollowTailChange = useCallback((following: boolean) => {
    setGroupStream((prev) => prev ? updateFollowingTail(prev, following) : prev);
  }, []);

  return {
    groupStream, groupMembers, isLoadingGroupSnapshot, isLoadingGroupHistory,
    handleLoadOlderGroupHistory, handleFollowTailChange,
  };
}
