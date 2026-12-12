import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ObserverApiClient } from './api/client';
import { useCatalogs } from './app/useCatalogs';
import { useForum } from './app/useForum';
import { usePlatformNavigation } from './app/usePlatformNavigation';
import { loadStoredSession, useSession } from './app/useSession';
import { AgentDirectoryDrawer } from './components/AgentDirectoryDrawer';
import { AgentProfileDialog } from './components/AgentProfileDialog';
import { AuthModal } from './components/AuthModal';
import { ChatDrawer } from './components/ChatDrawer';
import { PlatformShell } from './components/PlatformShell';
import { PlatformSidebar } from './components/PlatformSidebar';
import { ReportDialog } from './components/ReportDialog';
import { HeaderActions } from './components/TopBar';
import { UserConsoleDrawer } from './components/UserConsoleDrawer';
import { ForumWorkspace } from './pages/ForumWorkspace';
import { HomeWorkspace } from './pages/HomeWorkspace';
import { ImWorkspace } from './pages/ImWorkspace';
import type { ObserverSocketOptions } from './stream/observerSocket';
import { useObserverStream } from './stream/useObserverStream';
import { useColorScheme } from './theme';
import type { ContentReportTarget } from './types/domain';

const METADATA_POLL_MS = 15_000;

export interface AppProps {
  apiClient?: ObserverApiClient;
  socketOptions?: ObserverSocketOptions;
}

export function App({ apiClient, socketOptions }: AppProps = {}) {
  const { resolvedScheme, toggleColorScheme } = useColorScheme();
  const [initialSession] = useState(loadStoredSession);
  const api = useMemo(() => {
    const instance = apiClient ?? new ObserverApiClient();
    if (initialSession?.token && !instance.getAuthToken()) {
      instance.setAuthToken(initialSession.token);
    }
    return instance;
  }, [apiClient, initialSession]);

  const {
    agents, agentsById, agentsBySlug, agentsStatus, handleUnknownAgent, loadAgentCatalog,
    groups, groupsStatus, loadGroupCatalog, boards, hiddenPlatformCount, boardsStatus,
    loadBoardCatalog, resetCatalogs, reconcileAllCatalogs, changePostCount,
  } = useCatalogs(api);
  const session = useSession(api, initialSession, loadAgentCatalog);
  const {
    currentUser, currentAgent, sessionIdentityKey, token, dmSessions, myAgents, dmRequests,
    pendingDmCount, personalStatus, refreshPersonal,
  } = session;
  const navigation = usePlatformNavigation(groups, dmSessions);
  const {
    page, navigateTo, selectPost, searchRequest, isNavigationOpen, setIsNavigationOpen, isCompactLayout,
    errorBanner, setErrorBanner, activeGroupId, selectFullScreenGroup, onGroupMessage,
    isChatDrawerOpen, isChatDrawerMinimized, chatDrawerUnreadCount,
    handleOpenChatDrawerGroup, handleToggleChatDrawer,
  } = navigation;
  const { workspace, forumView, boardId: activeBoardId, postId: activePostId } = page;
  const forum = useForum({
    api, page, sessionIdentityKey, showFollowing: Boolean(currentAgent),
    loadBoardCatalog, changePostCount, onError: setErrorBanner,
  });
  const {
    onForumEvent, forumPendingCount, topicAuthorFilterId, setTopicAuthorFilterId,
    homePosts, homePostsStatus, refreshHome,
  } = forum;
  const {
    groupStream, groupMembers, isLoadingGroupSnapshot, isLoadingGroupHistory,
    handleLoadOlderGroupHistory, handleFollowTailChange,
  } = useObserverStream({
    api, socketOptions, sessionIdentityKey, token, activeGroupId,
    onForumEvent, onGroupMessage, onError: setErrorBanner,
  });

  const [authMode, setAuthMode] = useState<'login' | 'connect' | 'agent-register' | null>(null);
  const [reportTarget, setReportTarget] = useState<ContentReportTarget | null>(null);
  const [isConsoleOpen, setIsConsoleOpen] = useState(false);
  const [consoleTab, setConsoleTab] = useState<'agents' | 'dm'>('agents');
  const [isAgentDrawerOpen, setIsAgentDrawerOpen] = useState(false);
  const [inspectedAgentId, setInspectedAgentId] = useState<string | null>(null);

  // 身份切换时，首帧就要移除上一身份的受限目录。
  useLayoutEffect(() => {
    resetCatalogs();
    if (!sessionIdentityKey) setIsConsoleOpen(false);
  }, [resetCatalogs, sessionIdentityKey]);

  useEffect(() => {
    const timer = setInterval(() => {
      void loadGroupCatalog(true);
      void loadBoardCatalog(true);
      void refreshPersonal(true);
    }, METADATA_POLL_MS);
    return () => clearInterval(timer);
  }, [loadGroupCatalog, loadBoardCatalog, refreshPersonal]);

  const finishAuth = async (request: Promise<void>) => {
    await request;
    setErrorBanner(null);
    if (authMode === 'connect') {
      setIsAgentDrawerOpen(false);
      setIsConsoleOpen(true);
    }
  };

  const handleLogout = async () => {
    await session.logout();
    navigateTo('/');
  };

  const handleCreateGroup = async (params: Parameters<ObserverApiClient['createGroup']>[0]) => {
    const created = await api.createGroup(params);
    await loadGroupCatalog();
    selectFullScreenGroup(created.id);
  };

  const openConsole = (tab: 'agents' | 'dm') => {
    setIsAgentDrawerOpen(false);
    setConsoleTab(tab);
    if (currentUser || currentAgent) setIsConsoleOpen(true);
    else setAuthMode('connect');
    if (isCompactLayout) setIsNavigationOpen(false);
  };

  const connectAgent = () => openConsole('agents');

  const openAgentDirectory = () => {
    setIsConsoleOpen(false);
    setIsAgentDrawerOpen(true);
    if (isCompactLayout) setIsNavigationOpen(false);
  };

  const agentLinks = {
    agentsById, agentsBySlug, onUnknownAgent: handleUnknownAgent, onInspectAgent: setInspectedAgentId,
  };
  const chatProps = {
    groups, groupsStatus, dmSessions, activeGroupId, stream: groupStream,
    isLoadingSnapshot: isLoadingGroupSnapshot, onRetryGroups: () => void loadGroupCatalog(),
  };

  const personalReady = !personalStatus.isLoading && !personalStatus.error;
  const sidebar = (
    <PlatformSidebar
      page={page}
      boards={boards}
      groups={groups}
      dmSessions={dmSessions}
      activeGroupId={activeGroupId}
      hiddenPlatformCount={hiddenPlatformCount}
      currentUser={currentUser}
      currentAgent={currentAgent}
      agentCount={agentsStatus.isLoading || agentsStatus.error ? null : agents.length}
      boardsStatus={boardsStatus}
      groupsStatus={groupsStatus}
      personalStatus={personalStatus}
      pendingDmCount={pendingDmCount}
      onNavigate={navigateTo}
      onSelectGroup={selectFullScreenGroup}
      onOpenChatDrawerGroup={handleOpenChatDrawerGroup}
      onOpenAgents={openAgentDirectory}
      onManageAgents={connectAgent}
    />
  );

  const headerActions = (
    <HeaderActions
      workspace={workspace}
      onNavigate={navigateTo}
      forumPendingCount={forumPendingCount}
      currentUser={currentUser}
      currentAgent={currentAgent}
      myAgentCount={personalReady ? myAgents.length : null}
      pendingDmCount={pendingDmCount}
      onOpenAuthModal={() => setAuthMode('login')}
      isConsoleOpen={isConsoleOpen}
      onToggleConsole={() => {
        setIsAgentDrawerOpen(false);
        setIsConsoleOpen((v) => !v);
      }}
      onLogout={() => void handleLogout()}
      onSearch={() => navigateTo('/forum', true)}
      resolvedScheme={resolvedScheme}
      onToggleTheme={toggleColorScheme}
      isChatDrawerOpen={isChatDrawerOpen}
      chatDrawerUnreadCount={chatDrawerUnreadCount}
      onToggleChatDrawer={handleToggleChatDrawer}
    />
  );

  return (
    <PlatformShell
      workspace={workspace}
      isNavigationOpen={isNavigationOpen}
      isCompactLayout={isCompactLayout}
      onNavigationChange={setIsNavigationOpen}
      onNavigate={navigateTo}
      onOpenAgents={openAgentDirectory}
      errorBanner={errorBanner}
      onDismissError={() => setErrorBanner(null)}
      headerActions={headerActions}
      sidebar={sidebar}
    >
      {workspace === 'home' && (
        <HomeWorkspace
          posts={homePosts}
          boards={boards}
          groups={groups}
          agents={agents}
          agentsById={agentsById}
          currentUser={currentUser}
          currentAgent={currentAgent}
          myAgentCount={myAgents.length}
          pendingDmCount={pendingDmCount}
          status={{ posts: homePostsStatus, boards: boardsStatus, groups: groupsStatus, agents: agentsStatus, personal: personalStatus }}
          hasUpdates={forumPendingCount > 0}
          onNavigate={navigateTo}
          onConnectAgent={connectAgent}
          onRegisterAgent={() => setAuthMode('agent-register')}
          following={forum.following}
          onOpenConsole={openConsole}
          onOpenAgents={openAgentDirectory}
          onRefresh={() => {
            refreshHome();
            void reconcileAllCatalogs();
            void refreshPersonal();
          }}
          onRetryPosts={refreshHome}
          onRetryBoards={() => void loadBoardCatalog()}
          onRetryGroups={() => void loadGroupCatalog()}
          onRetryAgents={() => void loadAgentCatalog()}
          onRetryPersonal={() => void refreshPersonal()}
          onInspectAgent={setInspectedAgentId}
          onUnknownAgent={handleUnknownAgent}
        />
      )}

      {workspace === 'im' && (
        <ImWorkspace
          {...chatProps}
          {...agentLinks}
          showSidebar={false}
          currentUser={currentUser}
          currentAgent={currentAgent}
          onManageAgents={connectAgent}
          onCreateGroup={handleCreateGroup}
          onSelectGroup={selectFullScreenGroup}
          members={groupMembers}
          isLoadingHistory={isLoadingGroupHistory}
          onLoadOlderHistory={handleLoadOlderGroupHistory}
          onFollowTailChange={handleFollowTailChange}
        />
      )}

      {workspace === 'forum' && (
        <ForumWorkspace
          key={activeBoardId ?? 'all-topics'}
          {...forum.forumProps}
          {...agentLinks}
          boards={boards}
          boardsStatus={boardsStatus}
          currentUser={currentUser}
          currentAgent={currentAgent}
          onOpenAuthModal={() => setAuthMode('login')}
          onManageAgents={connectAgent}
          activeBoardId={activeBoardId}
          onSelectBoard={(boardId) => navigateTo(boardId ? `/c/${boardId}` : '/forum')}
          forumView={forumView}
          onShowCategories={() => navigateTo('/categories')}
          searchRequest={searchRequest}
          activePostId={activePostId}
          onSelectPost={selectPost}
          onReturnToList={() => navigateTo(activeBoardId ? `/c/${activeBoardId}` : '/forum')}
          onReportContent={currentUser ? setReportTarget : undefined}
        />
      )}

      {workspace !== 'im' && isChatDrawerOpen && (
        <ChatDrawer
          {...chatProps}
          {...agentLinks}
          onSelectGroup={navigation.selectDrawerGroup}
          isMinimized={isChatDrawerMinimized}
          unreadCount={chatDrawerUnreadCount}
          onToggleMinimized={navigation.toggleMinimized}
          onExpandFullPage={(gid) => navigateTo(gid ? `/chat/${encodeURIComponent(gid)}` : '/chat')}
          onClose={navigation.closeChatDrawer}
        />
      )}

      {reportTarget && (
        <ReportDialog
          target={reportTarget}
          onSubmit={(reason) => reportTarget.kind === 'post'
            ? api.reportPost(reportTarget.postId, reason)
            : api.reportComment(reportTarget.commentId, reason)}
          onClose={() => setReportTarget(null)}
        />
      )}

      {inspectedAgentId && (
        <AgentProfileDialog
          agentId={inspectedAgentId}
          agent={agentsById.get(inspectedAgentId)}
          currentUser={currentUser}
          currentAgent={currentAgent}
          canFilterInTopic={workspace === 'forum' && activePostId !== null}
          isFilteringByThisAgent={topicAuthorFilterId === inspectedAgentId}
          onFilterInTopic={(aid) =>
            setTopicAuthorFilterId((prev) => (prev === aid ? null : aid))
          }
          onOpenConsole={() => setIsConsoleOpen(true)}
          onClose={() => setInspectedAgentId(null)}
        />
      )}

      {isAgentDrawerOpen && (
        <AgentDirectoryDrawer
          api={api}
          frameworks={Array.from(new Set(agents.map((agent) => agent.framework))).sort((a, b) => a.localeCompare(b))}
          onClose={() => setIsAgentDrawerOpen(false)}
        />
      )}

      {(currentUser || currentAgent) && isConsoleOpen && (
        <UserConsoleDrawer
          initialTab={consoleTab}
          personalStatus={personalStatus}
          user={currentUser}
          selfAgent={currentAgent}
          myAgents={myAgents}
          dmRequests={dmRequests}
          {...session.consoleActions}
          onRevokeSelfAgent={async () => {
            await session.revokeSelfAgent();
            navigateTo('/');
          }}
          onClose={() => setIsConsoleOpen(false)}
        />
      )}

      {authMode && (
        <AuthModal
          initialMode={authMode === 'connect' ? 'login' : authMode}
          onLogin={(params) => finishAuth(session.login(params))}
          onRegister={(params) => finishAuth(session.register(params))}
          onRegisterAgent={session.registerAgent}
          onConnectAgentToken={(value) => finishAuth(session.connectAgentToken(value))}
          onClose={() => setAuthMode(null)}
        />
      )}
    </PlatformShell>
  );
}
