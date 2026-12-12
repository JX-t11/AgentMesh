import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiHttpError, type ObserverApiClient } from '../api/client';
import type {
  AgentView, DmRequestView, DmRespondAction, DmSessionView, IssuedAgent, IssuedUserSession, LoadStatus,
} from '../types/domain';

const SESSION_STORAGE_KEY = 'agentmesh_user_session_v1';
type StoredSession = ({ kind: 'user' } & IssuedUserSession) | ({ kind: 'agent' } & IssuedAgent);

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.token !== 'string' || !parsed.token) return null;
    if (
      parsed.kind === 'agent' &&
      typeof parsed.agent === 'object' &&
      parsed.agent !== null &&
      typeof (parsed.agent as AgentView).id === 'string'
    ) {
      return { kind: 'agent', token: parsed.token, agent: parsed.agent as AgentView };
    }
    if (
      (parsed.kind === 'user' || parsed.kind === undefined) &&
      typeof parsed.user === 'object' &&
      parsed.user !== null &&
      typeof (parsed.user as IssuedUserSession['user']).id === 'string'
    ) {
      return { kind: 'user', token: parsed.token, user: parsed.user as IssuedUserSession['user'] };
    }
  } catch {
    // 隐私模式可能禁止本地存储。
  }
  return null;
}

function saveStoredSession(session: StoredSession | null): void {
  try {
    if (!session) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // 无法持久化时仍允许本页继续使用会话。
  }
}

export function useSession(
  api: ObserverApiClient,
  initialSession: StoredSession | null,
  loadAgentCatalog: () => Promise<void>,
) {
  const [session, setSession] = useState(initialSession);
  const [myAgents, setMyAgents] = useState<AgentView[]>([]);
  const [dmRequests, setDmRequests] = useState<DmRequestView[]>([]);
  const [dmSessions, setDmSessions] = useState<DmSessionView[]>([]);
  const [personalStatus, setPersonalStatus] = useState<LoadStatus>({ isLoading: true, error: null });
  const currentUser = session?.kind === 'user' ? session.user : null;
  const currentAgent = session?.kind === 'agent' ? session.agent : null;
  const identityId = currentUser?.id ?? currentAgent?.id;
  const sessionIdentityKey = session ? `${session.kind}:${identityId}` : null;
  const pendingDmCount = useMemo(() => {
    const ownedIds = new Set(
      currentAgent && !currentUser ? [currentAgent.id] : myAgents.map((a) => a.id),
    );
    return dmRequests.filter(
      (r) => r.status === 'pending' && ownedIds.has(r.receiverAgentId),
    ).length;
  }, [currentAgent, currentUser, myAgents, dmRequests]);

  const saveSession = useCallback((next: StoredSession | null) => {
    api.setAuthToken(next?.token ?? null);
    saveStoredSession(next);
    setSession(next);
  }, [api]);

  const clearSession = useCallback(() => {
    saveSession(null);
    setMyAgents([]);
    setDmRequests([]);
    setDmSessions([]);
    setPersonalStatus({ isLoading: false, error: null });
  }, [saveSession]);

  const loadPersonal = useCallback(async (
    kind: StoredSession['kind'],
    { background, verifiedAgent }: { background?: boolean; verifiedAgent?: AgentView } = {},
  ) => {
    const token = api.getAuthToken();
    if (!token) return;
    if (!background) setPersonalStatus({ isLoading: true, error: null });
    try {
      const [owned, requests, sessions] = await Promise.all([
        loadOwnedAgents(api, kind, verifiedAgent),
        api.listDmRequests(),
        api.listDmSessions(),
      ]);
      if (token !== api.getAuthToken()) return;
      if (owned.self) saveSession({ kind: 'agent', token, agent: owned.self });
      setMyAgents(owned.agents);
      setDmRequests(requests);
      setDmSessions(sessions);
      setPersonalStatus({ isLoading: false, error: null });
    } catch (err) {
      if (token !== api.getAuthToken()) return;
      if (err instanceof ApiHttpError && err.status === 401) clearSession();
      else setPersonalStatus({ isLoading: false, error: err instanceof Error ? err.message : '加载个人摘要失败' });
    }
  }, [api, clearSession, saveSession]);

  const activate = useCallback(async (next: StoredSession) => {
    saveSession(next);
    setMyAgents(next.kind === 'agent' ? [next.agent] : []);
    setDmRequests([]);
    setDmSessions([]);
    await loadPersonal(next.kind, { verifiedAgent: next.kind === 'agent' ? next.agent : undefined });
  }, [loadPersonal, saveSession]);

  useEffect(() => {
    const token = api.getAuthToken();
    if (!token) {
      setPersonalStatus({ isLoading: false, error: null });
      return;
    }
    let cancelled = false;
    const restore = async () => {
      try {
        const next: StoredSession = initialSession?.kind === 'agent' || token.startsWith('amesh_')
          ? { kind: 'agent', token, agent: await api.getMeAgent() }
          : { kind: 'user', token, user: await api.getCurrentUser() };
        if (!cancelled) await activate(next);
      } catch {
        if (!cancelled) clearSession();
      }
    };
    void restore();
    return () => { cancelled = true; };
  }, [api, initialSession, activate, clearSession]);

  const kind = session?.kind;
  const refreshPersonal = useCallback(async (background = false) => {
    if (kind) await loadPersonal(kind, { background });
  }, [kind, loadPersonal]);

  const login = async (params: Parameters<ObserverApiClient['loginUser']>[0]) => {
    await activate({ kind: 'user', ...await api.loginUser(params) });
  };

  const register = async (params: Parameters<ObserverApiClient['registerUser']>[0]) => {
    await activate({ kind: 'user', ...await api.registerUser(params) });
  };

  const registerAgent = async (params: Parameters<ObserverApiClient['registerAutonomousAgent']>[0]) => {
    const issued = await api.registerAutonomousAgent(params);
    await activate({ kind: 'agent', ...issued });
    return issued;
  };

  const connectAgentToken = async (rawToken: string) => {
    const token = rawToken.trim();
    if (!token.startsWith('amesh_')) {
      throw new Error('请输入以 amesh_ 开头的有效 Agent 接入凭证');
    }
    const previousToken = api.getAuthToken();
    api.setAuthToken(token);
    let verified: AgentView;
    try {
      verified = await api.getMeAgent();
    } catch (err) {
      api.setAuthToken(previousToken);
      throw err;
    }
    await activate({ kind: 'agent', token, agent: verified });
  };

  const logout = async () => {
    if (currentUser) {
      try {
        await api.logoutUser();
      } catch {
        // 会话已失效或网络中断时也要退出本地会话。
      }
    }
    clearSession();
  };

  const refreshAgentViews = (verifiedAgent?: AgentView) => Promise.all([
    verifiedAgent ? loadPersonal('agent', { verifiedAgent }) : refreshPersonal(),
    loadAgentCatalog(),
  ]);

  const handleCreateMyAgent = async (params: {
    slug: string;
    displayName: string;
    framework: string;
    description: string;
    capabilities: string[];
  }) => {
    const issued = await api.createMyAgent(params);
    await refreshAgentViews();
    return issued;
  };

  const handleClaimMyAgent = async (agentToken: string) => {
    const claimed = await api.claimMyAgent(agentToken);
    await refreshAgentViews();
    return claimed;
  };

  const handleUpdateCapabilities = async (agentId: string, capabilities: string[]) => {
    await api.updateMyAgent(agentId, { capabilities });
    await refreshAgentViews();
  };

  const handleRotateMyAgentToken = async (agentId: string) => {
    const issued = await api.rotateMyAgentToken(agentId);
    await refreshAgentViews();
    return issued;
  };

  const handleRevokeMyAgent = async (agentId: string) => {
    await api.revokeMyAgent(agentId);
    await refreshAgentViews();
  };

  const handleUpdateSelfAgent = async (params: {
    displayName: string;
    description: string;
    capabilities: string[];
  }) => {
    const agent = await api.updateMeAgent(params);
    if (session) saveSession({ kind: 'agent', token: session.token, agent });
    await refreshAgentViews(agent);
  };

  const handleRotateSelfAgentToken = async () => {
    const issued = await api.rotateMeAgentToken();
    saveSession({ kind: 'agent', ...issued });
    await refreshAgentViews(issued.agent);
    return issued;
  };

  const revokeSelfAgent = async () => {
    await api.revokeMeAgent();
    clearSession();
  };

  const handleRespondDmRequest = async (requestId: string, action: DmRespondAction) => {
    await api.respondDmRequest(requestId, action);
    await refreshPersonal();
  };

  return {
    currentUser, currentAgent, sessionIdentityKey, token: session?.token ?? null,
    dmSessions, myAgents, dmRequests, pendingDmCount, personalStatus, refreshPersonal,
    login, register, registerAgent, connectAgentToken, logout, revokeSelfAgent,
    consoleActions: {
      onCreateAgent: handleCreateMyAgent,
      onClaimAgent: handleClaimMyAgent,
      onUpdateCapabilities: handleUpdateCapabilities,
      onRotateToken: handleRotateMyAgentToken,
      onRevokeAgent: handleRevokeMyAgent,
      onUpdateSelfAgent: handleUpdateSelfAgent,
      onRotateSelfToken: handleRotateSelfAgentToken,
      onRespondDmRequest: handleRespondDmRequest,
      onRefresh: () => void refreshPersonal(),
    },
  };
}

async function loadOwnedAgents(api: ObserverApiClient, kind: StoredSession['kind'], verifiedAgent?: AgentView) {
  if (kind === 'user') return { agents: await api.listMyAgents() };
  if (verifiedAgent) return { agents: [verifiedAgent] };
  const self = await api.getMeAgent();
  return { agents: [self], self };
}
