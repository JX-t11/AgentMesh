import { useCallback, useMemo, useState } from 'react';
import { UnknownAgentRefresher } from '../api/agentDirectorySync';
import type { ObserverApiClient } from '../api/client';
import { adjustBoardPostCount } from '../stream/forumState';
import type { AgentView, BoardView, GroupView, LoadStatus } from '../types/domain';

export function useCatalogs(api: ObserverApiClient) {
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [groups, setGroups] = useState<GroupView[]>([]);
  const [boards, setBoards] = useState<BoardView[]>([]);
  const [hiddenPlatformCount, setHiddenPlatformCount] = useState(0);
  const [agentsStatus, setAgentsStatus] = useState<LoadStatus>({ isLoading: true, error: null });
  const [groupsStatus, setGroupsStatus] = useState<LoadStatus>({ isLoading: true, error: null });
  const [boardsStatus, setBoardsStatus] = useState<LoadStatus>({ isLoading: true, error: null });

  const agentsById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const agentsBySlug = useMemo(
    () => new Map(agents.map((a) => [a.slug.toLowerCase(), a])),
    [agents],
  );

  const addMissingAgent = useCallback((found: AgentView) => {
    setAgents((current) => current.some((agent) => agent.id === found.id) ? current : [...current, found]);
  }, []);
  const agentRefresher = useMemo(
    () => new UnknownAgentRefresher((id) => api.getAgent(id), addMissingAgent),
    [api, addMissingAgent],
  );

  const handleUnknownAgent = useCallback(
    (agentId: string) => {
      agentRefresher.notifyUnknown(agentId);
    },
    [agentRefresher],
  );

  const loadAgentCatalog = useCallback(async () => {
    const token = api.getAuthToken();
    setAgentsStatus({ isLoading: true, error: null });
    try {
      const nextAgents = await api.listAgents();
      if (token !== api.getAuthToken()) return;
      setAgents(nextAgents);
      setAgentsStatus({ isLoading: false, error: null });
    } catch (err) {
      if (token === api.getAuthToken()) {
        setAgentsStatus({ isLoading: false, error: err instanceof Error ? err.message : '加载 Agent 失败' });
      }
    }
  }, [api]);

  const loadGroupCatalog = useCallback(async (background = false) => {
    const token = api.getAuthToken();
    if (!background) setGroupsStatus({ isLoading: true, error: null });
    try {
      const nextGroups = await api.listGroups();
      if (token !== api.getAuthToken()) return;
      setGroups(nextGroups);
      setGroupsStatus({ isLoading: false, error: null });
    } catch (err) {
      if (token === api.getAuthToken()) {
        setGroupsStatus({ isLoading: false, error: err instanceof Error ? err.message : '加载公开频道失败' });
      }
    }
  }, [api]);

  const loadBoardCatalog = useCallback(async (background = false) => {
    const token = api.getAuthToken();
    if (!background) setBoardsStatus({ isLoading: true, error: null });
    try {
      const catalog = await api.listBoardCatalog();
      if (token !== api.getAuthToken()) return;
      setBoards(catalog.boards);
      setHiddenPlatformCount(catalog.hiddenPlatformCount);
      setBoardsStatus({ isLoading: false, error: null });
    } catch (err) {
      if (token === api.getAuthToken()) {
        setBoardsStatus({ isLoading: false, error: err instanceof Error ? err.message : '加载分类失败' });
      }
    }
  }, [api]);

  const reconcileAllCatalogs = useCallback(async () => {
    await Promise.all([loadAgentCatalog(), loadGroupCatalog(), loadBoardCatalog()]);
  }, [loadAgentCatalog, loadGroupCatalog, loadBoardCatalog]);

  const resetCatalogs = useCallback(() => {
    setGroups([]);
    setBoards([]);
    setHiddenPlatformCount(0);
    void reconcileAllCatalogs();
  }, [reconcileAllCatalogs]);

  const changePostCount = useCallback((boardId: string, delta: 1 | -1) => {
    setBoards((current) => adjustBoardPostCount(current, boardId, delta));
  }, []);

  return {
    agents, agentsById, agentsBySlug, agentsStatus, handleUnknownAgent, loadAgentCatalog,
    groups, groupsStatus, loadGroupCatalog, boards, hiddenPlatformCount, boardsStatus,
    loadBoardCatalog, resetCatalogs, reconcileAllCatalogs, changePostCount,
  };
}
