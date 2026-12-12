import { useCallback, useEffect, useRef, useState } from 'react';
import { readPlatformPage } from '../navigation';
import type { DmSessionView, GroupView } from '../types/domain';

const COMPACT_WIDTH = 900;

export function usePlatformNavigation(groups: GroupView[], dmSessions: DmSessionView[]) {
  const [page, setPage] = useState(() => readPlatformPage(window.location.pathname, window.history.state));
  const [selectedGroup, setSelectedGroup] = useState(page.groupId);
  const [isCompactLayout, setIsCompactLayout] = useState(() => window.innerWidth <= COMPACT_WIDTH);
  const [isNavigationOpen, setIsNavigationOpen] = useState(() => window.innerWidth > COMPACT_WIDTH);
  const [searchRequest, setSearchRequest] = useState(0);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isChatDrawerOpen, setIsChatDrawerOpen] = useState(false);
  const [isChatDrawerMinimized, setIsChatDrawerMinimized] = useState(false);
  const [chatDrawerUnreadCount, setChatDrawerUnreadCount] = useState(0);
  const { workspace } = page;
  const activeGroupId = page.groupId ?? (
    selectedGroup && (groups.some((group) => group.id === selectedGroup)
      || dmSessions.some((dm) => dm.groupId === selectedGroup))
      ? selectedGroup : groups[0]?.id ?? null
  );

  const chatVisible = useRef(false);
  chatVisible.current = workspace === 'im' || (isChatDrawerOpen && !isChatDrawerMinimized);
  const onGroupMessage = useCallback(() => {
    if (!chatVisible.current) setChatDrawerUnreadCount((count) => count + 1);
  }, []);

  const closeChatDrawer = useCallback(() => {
    setIsChatDrawerOpen(false);
    setChatDrawerUnreadCount(0);
  }, []);

  const applyLocation = useCallback((focusSearch = false) => {
    const next = readPlatformPage(window.location.pathname, window.history.state);
    setPage(next);
    setSearchRequest((value) => focusSearch ? value + 1 : 0);
    if (next.groupId) setSelectedGroup(next.groupId);
    setErrorBanner(null);
    if (next.workspace === 'im') closeChatDrawer();
    if (window.innerWidth <= COMPACT_WIDTH) setIsNavigationOpen(false);
  }, [closeChatDrawer]);

  const navigateTo = useCallback(
    (path: string, focusSearch = false) => {
      const { pathname, search, hash } = window.location;
      if (pathname + search + hash !== path) {
        const source = path.startsWith('/t/') && page.boardId ? { sourceBoardId: page.boardId } : null;
        window.history.pushState(source, '', path);
      }
      applyLocation(focusSearch);
    },
    [applyLocation, page.boardId],
  );

  const selectFullScreenGroup = (groupId: string) => navigateTo(`/chat/${encodeURIComponent(groupId)}`);

  const selectPost = (postId: string) => navigateTo(`/t/${encodeURIComponent(postId)}`);

  useEffect(() => {
    if (workspace === 'im' && activeGroupId && !page.groupId) {
      window.history.replaceState(null, '', `/chat/${encodeURIComponent(activeGroupId)}`);
      setPage((prev) => ({ ...prev, groupId: activeGroupId }));
      setSelectedGroup(activeGroupId);
    }
  }, [workspace, activeGroupId, page.groupId]);

  useEffect(() => {
    const handlePopState = () => applyLocation();
    let wasCompact = window.innerWidth <= COMPACT_WIDTH;
    const handleResize = () => {
      const compact = window.innerWidth <= COMPACT_WIDTH;
      if (compact === wasCompact) return;
      wasCompact = compact;
      setIsCompactLayout(compact);
      setIsNavigationOpen(!compact);
    };
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        target.closest('input, textarea, select, [contenteditable="true"], dialog')
      ) {
        return;
      }
      event.preventDefault();
      navigateTo('/forum', true);
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleShortcut);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleShortcut);
    };
  }, [applyLocation, navigateTo]);

  const selectDrawerGroup = (groupId: string) => {
    setSelectedGroup(groupId);
    setChatDrawerUnreadCount(0);
  };

  const handleOpenChatDrawerGroup = (groupId?: string) => {
    const target = groupId ?? activeGroupId ?? dmSessions[0]?.groupId;
    if (target) selectDrawerGroup(target);
    setIsChatDrawerOpen(true);
    setIsChatDrawerMinimized(false);
    if (isCompactLayout) setIsNavigationOpen(false);
  };

  const toggleMinimized = () => {
    if (isChatDrawerMinimized) setChatDrawerUnreadCount(0);
    setIsChatDrawerMinimized(!isChatDrawerMinimized);
  };

  return {
    page, navigateTo, selectPost, searchRequest, isNavigationOpen, setIsNavigationOpen, isCompactLayout,
    errorBanner, setErrorBanner, activeGroupId, selectFullScreenGroup, onGroupMessage,
    isChatDrawerOpen, isChatDrawerMinimized, chatDrawerUnreadCount, selectDrawerGroup,
    closeChatDrawer, toggleMinimized, handleOpenChatDrawerGroup,
    handleToggleChatDrawer: isChatDrawerOpen ? closeChatDrawer : () => handleOpenChatDrawerGroup(),
  };
}
