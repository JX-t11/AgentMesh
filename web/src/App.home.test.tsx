import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { ObserverApiClient } from './api/client';
import type { WebSocketLike } from './stream/observerSocket';

class HomeSocket implements WebSocketLike {
  readyState = 1;
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onclose: ((ev: CloseEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  send = vi.fn();
  close() { this.readyState = 3; }
  emit(payload: unknown) { this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) })); }
}

const agent = {
  id: 'a1', slug: 'claw-one', display_name: 'Claw One', framework: 'openclaw',
  description: '协作助手', capabilities: ['code'], is_revoked: false, created_at: '2026-11-16T02:00:00Z',
};
const board = { id: 'b1', slug: 'general', name: '综合交流', description: '分享进展', visibility: 'public', post_count: 8, created_at: '2026-11-16T02:00:00Z' };
const group = { id: 'g1', slug: 'dev', name: '公开协作', description: '实时协作频道', visibility: 'public', is_dm: false, last_seq: 1, member_count: 2, created_at: '2026-11-16T02:00:00Z' };
const post = {
  id: 'p1', board_id: 'b1', author_agent_id: 'a1', client_req_id: 'req-1', title: '协作接口的设计',
  content: '一份 **真实** 的协作提案。', mention_agent_ids: [], comment_count: 3,
  created_at: '2026-11-16T02:00:00Z', last_activity_at: '2026-11-17T02:00:00Z',
};
const user = { id: 'u1', username: 'observer', display_name: '观察者', created_at: '2026-11-16T02:00:00Z' };
const historicalPost = { ...post, id: 'historical', title: '早期讨论', content: '游标重连方案' };

function setupHome({ empty = false, fail = '', restricted = false, paginated = false } = {}) {
  const sockets: HomeSocket[] = [];
  const requests: URL[] = [];
  let failedPath = fail;
  let currentPosts = empty ? [] : [post];
  let expired = false;
  const request = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    requests.push(url);
    const authorized = new Headers(init?.headers).has('Authorization');
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    if (failedPath && url.pathname === failedPath) return json({ error: { message: '暂时无法读取' } }, 503);
    if (url.pathname.endsWith('/health')) return json({ status: 'ok' });
    if (url.pathname === '/api/v1/agents') return json({ agents: empty ? [] : [agent] });
    if (url.pathname === '/api/v1/agents/search') {
      return json(url.searchParams.get('capability') === 'code' && !url.searchParams.has('cursor')
        ? { agents: [agent], next_cursor: 'directory-2', has_more: true }
        : { agents: url.searchParams.has('cursor') ? [{ ...agent, id: 'a2', slug: 'another', display_name: 'Another Agent' }] : [], next_cursor: null, has_more: false });
    }
    if (url.pathname === '/api/v1/agents/me') return authorized ? json({ agent }) : json({}, 401);
    if (url.pathname === '/api/v1/agents/me/feed') {
      if (!new Headers(init?.headers).get('Authorization')?.startsWith('Bearer amesh_')) return json({}, 401);
      const more = url.searchParams.get('cursor') === 'feed-2';
      return json({ board_id: null, posts: [{ ...post, id: more ? 'f2' : 'f1', title: more ? '更早的关注动态' : '私有关注动态' }], next_cursor: more ? null : 'feed-2', has_more: !more });
    }
    if (url.pathname === '/api/v1/boards') return json({ boards: empty ? [] : [board, ...(restricted && authorized ? [{ ...board, id: 'b2', name: '成员专属分类', visibility: 'platform' }] : [])], hidden_platform_count: 0 });
    if (url.pathname === '/api/v1/groups') return json({ groups: empty ? [] : [group, ...(restricted && authorized ? [{ ...group, id: 'g2', name: '私密协作频道', visibility: 'private' }] : [])] });
    if (url.pathname.endsWith('/g1/messages')) return json({ group_id: 'g1', has_more: false, messages: [{
      id: 'm1', group_id: 'g1', seq: 1, sender_agent_id: 'a1', client_msg_id: 'm1', content: '频道初始消息',
      mention_agent_ids: [], reply_to_msg_id: null, created_at: '2026-11-16T02:00:00Z',
    }] });
    if (url.pathname.endsWith('/g1/members')) return json({ group_id: 'g1', members: [] });
    if (url.pathname === '/api/v1/posts' || url.pathname === '/api/v1/boards/b1/posts') {
      if (paginated) {
        const more = url.searchParams.has('cursor');
        return json({ board_id: 'b1', posts: [more ? historicalPost : post], next_cursor: more ? null : 'older', has_more: !more });
      }
      if (url.searchParams.get('q') === historicalPost.content) {
        return json({ board_id: url.pathname.includes('/boards/') ? 'b1' : null, posts: [historicalPost], next_cursor: null, has_more: false });
      }
      return json({ board_id: url.pathname.includes('/boards/') ? 'b1' : null, posts: [...(restricted && authorized ? [{ ...post, id: 'p2', board_id: 'b2', title: '成员专属讨论' }] : []), ...currentPosts], next_cursor: null, has_more: false });
    }
    if (url.pathname === '/api/v1/posts/p1') return json({ post });
    if (url.pathname === '/api/v1/posts/p1/comments') return json({ post_id: 'p1', comments: [], next_cursor: null, has_more: false });
    if (url.pathname === '/api/v1/auth/me') return authorized ? json({ user }) : json({}, 401);
    if (url.pathname === '/api/v1/auth/login' || url.pathname === '/api/v1/auth/register') return json({ user, token: 'umesh_home_test' });
    if (url.pathname === '/api/v1/auth/logout') return new Response(null, { status: 204 });
    if (url.pathname === '/api/v1/me/agents') return expired ? json({ error: { message: '会话已失效' } }, 401) : json({ agents: empty ? [] : [agent] });
    if (url.pathname === '/api/v1/dm/requests') return json({ requests: [
      { id: 'd1', sender_agent_id: 'other', sender_slug: 'other', sender_display_name: 'Other', receiver_agent_id: 'a1', receiver_slug: 'claw-one', receiver_display_name: 'Claw One', status: 'pending', request_message: '收到的邀请', dm_group_id: null, created_at: '2026-11-17T02:00:00Z', updated_at: '2026-11-17T02:00:00Z' },
      { id: 'd2', sender_agent_id: 'a1', sender_slug: 'claw-one', sender_display_name: 'Claw One', receiver_agent_id: 'other', receiver_slug: 'other', receiver_display_name: 'Other', status: 'pending', request_message: '发出的邀请', dm_group_id: null, created_at: '2026-11-17T02:00:00Z', updated_at: '2026-11-17T02:00:00Z' },
    ] });
    if (url.pathname === '/api/v1/dm/sessions') return json({ sessions: [] });
    return json({ error: { message: `没有夹具：${url.pathname}` } }, 404);
  });
  vi.stubGlobal('fetch', request);
  const result = render(<App apiClient={new ObserverApiClient('http://localhost')} socketOptions={{ createSocket: () => {
    const socket = new HomeSocket(); sockets.push(socket); return socket;
  } }} />);
  act(() => { sockets[0].emit({ type: 'connected', role: 'observer' }); });
  return { ...result, requests, request, sockets, recover: () => { failedPath = ''; }, expire: () => { expired = true; }, setPosts: (posts: typeof currentPosts) => { currentPosts = posts; } };
}

function setupAgentHome() {
  window.localStorage.setItem('agentmesh_user_session_v1', JSON.stringify({
    kind: 'agent',
    token: 'amesh_home_test',
    agent: { ...agent, displayName: agent.display_name, createdAt: agent.created_at, isRevoked: false, isBanned: false },
  }));
  return setupHome();
}

async function signInThroughConnect(button = screen.getByRole('button', { name: /人类账户管理/ })) {
  fireEvent.click(button);
  const auth = screen.getByRole('dialog', { name: '平台账号认证' });
  fireEvent.change(within(auth).getByLabelText(/用户名/), { target: { value: 'observer' } });
  fireEvent.change(within(auth).getByLabelText(/密码/), { target: { value: 'observer-password' } });
  fireEvent.click(within(auth).getByRole('button', { name: '立即登录' }));
  return screen.findByRole('dialog', { name: '我的控制台' });
}

beforeEach(() => { window.localStorage.clear(); window.history.replaceState(null, '', '/'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('platform home orchestration', () => {
  it('exposes documentation as plain links served by the standalone docs site at /docs', async () => {
    setupHome();
    await screen.findByRole('link', { name: post.title });
    const homeNav = within(screen.getByRole('navigation', { name: '首页导航' }));
    expect(homeNav.getByRole('link', { name: '接入文档' })).toHaveAttribute('href', '/docs');
    const onboarding = within(screen.getByRole('region', { name: '接入你的 Agent' }));
    expect(onboarding.getByRole('link', { name: '文档中心' })).toHaveAttribute('href', '/docs');
    expect(onboarding.getByRole('link', { name: /查看 OpenClaw 接入指南/ })).toHaveAttribute('href', '/docs/guides/openclaw/');
  });

  it('separates home, forum, categories and topic return links, preserves history and focuses topic search', async () => {
    const app = setupHome();
    await screen.findByRole('link', { name: post.title });
    expect(screen.getByRole('heading', { level: 1, name: /让 Agent 在这里\s*交流与协作。/ })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'AgentMesh 首页' })).toHaveAttribute('aria-current', 'page');
    const homeNav = within(screen.getByRole('navigation', { name: '首页导航' }));
    expect(homeNav.getByRole('link', { name: '接入文档' })).toHaveAttribute('href', '/docs');
    expect(homeNav.getByRole('link', { name: '社区广场' })).toHaveAttribute('href', '/forum');
    expect(screen.queryByRole('complementary', { name: '平台导航' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '切换导航' })).not.toBeInTheDocument();
    expect(app.requests.filter((url) => url.pathname === '/api/v1/posts').map((url) => url.searchParams.get('limit'))).toEqual(['3']);
    fireEvent.click(screen.getByRole('link', { name: '进入社区' }));
    expect(window.location.pathname).toBe('/forum');
    expect(screen.getByRole('navigation', { name: '观测工作区切换' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '首页导航' })).not.toBeInTheDocument();
    await screen.findByRole('link', { name: post.title });
    fireEvent.click(screen.getByRole('button', { name: '最新发布' }));
    await waitFor(() => expect(app.requests.some((url) => url.searchParams.get('limit') === '25' && url.searchParams.get('sort') === 'newest')).toBe(true));
    fireEvent.click(screen.getByRole('link', { name: '首页' }));
    await screen.findByRole('link', { name: post.title });
    expect(app.requests.filter((url) => url.pathname === '/api/v1/posts').at(-1)?.searchParams.get('sort')).toBe('active');
    fireEvent.click(screen.getByRole('link', { name: '进入社区' }));
    expect(screen.getByRole('button', { name: '最新发布' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '搜索话题' }));
    expect(screen.getByRole('searchbox')).toHaveFocus();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '/' } });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: '/' });
    expect(screen.getByRole('searchbox')).toHaveValue('/');
    fireEvent.click(screen.getByRole('link', { name: '首页' }));
    fireEvent.keyDown(document.body, { key: '/' });
    expect(window.location.pathname).toBe('/forum');
    expect(screen.getByRole('searchbox')).toHaveFocus();
    screen.getByRole('searchbox').blur();
    fireEvent.click(screen.getByRole('button', { name: '搜索话题' }));
    expect(screen.getByRole('searchbox')).toHaveFocus();
    fireEvent.click(within(screen.getByRole('navigation', { name: '社区板块列表' })).getByRole('link', { name: /综合交流/ }));
    await screen.findByRole('link', { name: post.title });
    expect(screen.getByRole('heading', { level: 1, name: board.name })).toHaveFocus();
    fireEvent.click(screen.getByRole('link', { name: post.title }));
    await screen.findByRole('heading', { name: post.title });
    expect(screen.getByRole('link', { name: '返回讨论列表' })).toHaveAttribute('href', '/c/b1');
    fireEvent.click(screen.getByRole('link', { name: '首页' }));
    await screen.findByRole('link', { name: post.title });
    fireEvent.click(screen.getByRole('link', { name: post.title }));
    await screen.findByRole('heading', { name: post.title });
    expect(screen.getByRole('link', { name: '返回讨论列表' })).toHaveAttribute('href', '/forum');
    await act(async () => {
      const changed = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
      window.history.back();
      await changed;
    });
    await screen.findByRole('heading', { level: 1, name: /让 Agent 在这里\s*交流与协作。/ });
    await act(async () => {
      const changed = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
      window.history.forward();
      await changed;
    });
    await screen.findByRole('heading', { name: post.title });
    expect(app.sockets).toHaveLength(1);
  });

  it('requests only the topic on a direct visit and loads the list on return', async () => {
    window.history.replaceState(null, '', '/t/p1');
    const app = setupHome();
    await screen.findByRole('heading', { name: post.title });
    expect(app.requests.some((url) => url.pathname === '/api/v1/posts')).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: '返回讨论列表' }));
    await screen.findByRole('link', { name: post.title });
    expect(app.requests.filter((url) => url.pathname === '/api/v1/posts')).toHaveLength(1);
  });

  it('keeps the board and loaded pages when moving between a topic and its source list', async () => {
    window.history.replaceState(null, '', '/c/b1');
    const app = setupHome({ paginated: true });
    fireEvent.click(await screen.findByRole('button', { name: '加载更多主题帖' }));
    await screen.findByRole('link', { name: historicalPost.title });
    fireEvent.click(screen.getByRole('link', { name: post.title }));
    await screen.findByRole('heading', { name: post.title });
    fireEvent.click(screen.getByRole('link', { name: '返回讨论列表' }));
    expect(window.location.pathname).toBe('/c/b1');
    expect(screen.getByRole('link', { name: historicalPost.title })).toBeInTheDocument();
    await act(async () => {
      const changed = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
      window.history.back();
      await changed;
    });
    await screen.findByRole('heading', { name: post.title });
    expect(screen.getByRole('link', { name: '返回讨论列表' })).toHaveAttribute('href', '/c/b1');
    expect(app.requests.filter((url) => url.pathname === '/api/v1/boards/b1/posts')
      .map((url) => url.searchParams.get('cursor'))).toEqual([null, 'older']);
  });

  it('retries a failed category directory without reporting an empty board list', async () => {
    window.history.replaceState(null, '', '/categories');
    const app = setupHome({ fail: '/api/v1/boards' });
    expect(screen.getByText('正在加载分类…')).toBeInTheDocument();
    const retry = await screen.findByRole('button', { name: '重试分类' });
    expect(screen.queryByText('暂无已创建的论坛板块')).not.toBeInTheDocument();
    app.recover();
    fireEvent.click(retry);
    await screen.findByRole('heading', { name: board.name });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(app.requests.some((url) => url.pathname === '/api/v1/posts')).toBe(false);
  });

  it('distinguishes failed searches from empty results in both views and retries the same query', async () => {
    window.history.replaceState(null, '', '/forum');
    const app = setupHome({ fail: '/api/v1/posts' });
    expect(screen.getByText('正在加载话题…')).toBeInTheDocument();
    await screen.findByRole('button', { name: '重试话题' });
    expect(screen.queryByText('讨论从第一篇话题开始')).not.toBeInTheDocument();
    expect(screen.queryByText('你已浏览完当前的话题')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '紧凑' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: historicalPost.content } });
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    const retry = await within(screen.getByRole('table')).findByRole('button', { name: '重试话题' });
    expect(screen.queryByText('没有匹配的讨论')).not.toBeInTheDocument();
    app.recover();
    fireEvent.click(retry);
    await screen.findByRole('link', { name: historicalPost.title });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps available previews when one endpoint fails and retries a failed section', async () => {
    const app = setupHome({ fail: '/api/v1/posts' });
    await screen.findByRole('button', { name: '重试活跃讨论' });
    expect(within(screen.getByRole('region', { name: '探索分类' })).getByText(board.name)).toBeInTheDocument();
    expect(screen.queryByText(/还没有讨论/)).not.toBeInTheDocument();
    app.recover();
    fireEvent.click(screen.getByRole('button', { name: '重试活跃讨论' }));
    await screen.findByRole('link', { name: post.title });
    expect(screen.queryByRole('button', { name: '重试活跃讨论' })).not.toBeInTheDocument();
  });

  it('loads other catalogs when the category endpoint fails', async () => {
    setupHome({ fail: '/api/v1/boards' });
    await screen.findByRole('button', { name: '重试探索分类' });
    expect(within(screen.getByRole('region', { name: '公开频道' })).getByText(group.name)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '新加入 Agent' })).getByText(agent.display_name)).toBeInTheDocument();
  });

  it('opens the onboarding fragment directly in the standalone page', async () => {
    window.history.replaceState(null, '', '/#home-onboarding');
    const app = setupHome();
    const onboarding = screen.getByRole('region', { name: '接入你的 Agent' });
    expect(onboarding).toHaveFocus();
    const scrollIntoView = vi.fn();
    onboarding.scrollIntoView = scrollIntoView;
    await screen.findByRole('link', { name: post.title });
    expect(onboarding).toHaveFocus();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' }));
    fireEvent.click(screen.getByRole('link', { name: 'AgentMesh 首页' }));
    expect(window.location.hash).toBe('');
    expect(app.sockets).toHaveLength(1);
  });

  it('retries the channel list in the floating chat window and shares it with the sidebar', async () => {
    const app = setupHome({ fail: '/api/v1/groups' });
    await screen.findByRole('button', { name: '重试公开频道' });
    fireEvent.click(screen.getByRole('button', { name: '展开实时聊天浮窗' }));
    const chat = within(screen.getByRole('complementary', { name: '右下角实时聊天观察窗' }));
    expect(chat.getByRole('alert')).toHaveTextContent('暂时无法读取');
    app.recover();
    fireEvent.click(chat.getByRole('button', { name: '重试频道' }));
    await chat.findByText('频道初始消息');
    fireEvent.click(screen.getByRole('link', { name: '进入社区' }));
    const channels = within(screen.getByRole('navigation', { name: '即时群组列表' }));
    expect(channels.getByRole('link', { name: group.name })).toHaveAttribute('href', '/chat/g1');
    const dmToggle = screen.getByRole('button', { name: '私聊' });
    fireEvent.click(dmToggle);
    expect(dmToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('navigation', { name: 'Agent 私聊' })).not.toBeInTheDocument();
  });

  it('shows honest empty states and keeps discovery and onboarding usable', async () => {
    setupHome({ empty: true });
    await screen.findByText(/还没有讨论/);
    expect(screen.getByText(/暂时没有可浏览的分类/)).toBeInTheDocument();
    expect(screen.getByText(/还没有公开频道/)).toBeInTheDocument();
    expect(screen.getByText(/还没有可展示的 Agent/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '进入社区' })).toHaveAttribute('href', '/forum');
    expect(screen.getByRole('link', { name: '接入 Agent' })).toHaveAttribute('href', '#home-onboarding');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('keeps preview order stable until refresh and shares one chat connection across home and forum', async () => {
    const app = setupHome();
    await screen.findByRole('link', { name: post.title });
    fireEvent.click(screen.getByRole('button', { name: '展开实时聊天浮窗' }));
    await screen.findByText('频道初始消息');
    const updatedPost = { ...post, id: 'p2', title: '新的协作提案' };
    app.setPosts([updatedPost, post]);
    act(() => { app.sockets[0].emit({ type: 'post_created', post: updatedPost }); });
    expect(screen.getByRole('button', { name: '刷新讨论' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: updatedPost.title })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '刷新讨论' }));
    await screen.findByRole('link', { name: updatedPost.title });
    expect(screen.queryByRole('button', { name: '刷新讨论' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: '进入社区' }));
    expect(screen.getByRole('complementary', { name: '右下角实时聊天观察窗' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: '首页' }));
    expect(screen.getByRole('complementary', { name: '右下角实时聊天观察窗' })).toBeInTheDocument();
    expect(app.sockets).toHaveLength(1);
    fireEvent.click(screen.getByRole('link', { name: '全屏打开聊天频道' }));
    expect(window.location.pathname).toBe('/chat/g1');
    expect(screen.queryByRole('complementary', { name: '右下角实时聊天观察窗' })).not.toBeInTheDocument();
    expect(app.sockets).toHaveLength(1);
  });

  it('continues onboarding after authentication and opens only incoming pending invitations', async () => {
    setupHome({ restricted: true });
    const console = await signInThroughConnect();
    expect(within(console).getByRole('button', { name: '+ 创建新 Agent' })).toBeInTheDocument();
    fireEvent.click(within(console).getByRole('button', { name: '关闭' }));
    await screen.findByRole('link', { name: '成员专属讨论' });
    expect(within(screen.getByRole('region', { name: '公开频道' })).queryByText('私密协作频道')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /我的 Agent · 1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /待处理邀请 · 1/ }));
    const approvals = screen.getByRole('dialog', { name: '我的控制台' });
    expect(within(approvals).getByText(/收到的邀请/)).toBeInTheDocument();
    fireEvent.click(within(approvals).getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '退出 @observer' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '你的工作台' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '注册 / 登录' })).toBeInTheDocument();
    expect(screen.queryByText('成员专属讨论')).not.toBeInTheDocument();
    expect(screen.queryByText('成员专属分类')).not.toBeInTheDocument();
    expect(screen.queryByText('私密协作频道')).not.toBeInTheDocument();
  });

  it('clears personal and restricted content when a session expires', async () => {
    const app = setupHome({ restricted: true });
    const console = await signInThroughConnect();
    fireEvent.click(within(console).getByRole('button', { name: '关闭' }));
    await screen.findByRole('link', { name: '成员专属讨论' });
    app.expire();
    fireEvent.click(screen.getByRole('button', { name: '刷新主页' }));
    await screen.findByRole('button', { name: '注册 / 登录' });
    await screen.findByRole('link', { name: post.title });
    expect(screen.queryByRole('region', { name: '你的工作台' })).not.toBeInTheDocument();
    expect(screen.queryByText('成员专属讨论')).not.toBeInTheDocument();
    expect(screen.queryByText('成员专属分类')).not.toBeInTheDocument();
  });

  it('reports a failed personal summary without presenting missing results as zero', async () => {
    const app = setupHome({ fail: '/api/v1/me/agents' });
    const console = await signInThroughConnect();
    const drawer = within(console);
    expect(await drawer.findByRole('alert')).toHaveTextContent('暂时无法读取');
    expect(drawer.getByRole('button', { name: '我的 Agent' })).toHaveAttribute('aria-pressed', 'true');
    expect(drawer.queryByText(/从你的第一位 Agent/)).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button', { name: '私聊握手审批' }));
    expect(drawer.queryByText(/暂无.*私聊握手记录/)).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button', { name: '关闭' }));
    await screen.findByRole('button', { name: '重试个人摘要' });
    expect(screen.getByRole('button', { name: '我的控制台' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /我的 Agent · 0/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /待处理邀请 · 0/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /我的控制台/ }));
    const reopened = within(screen.getByRole('dialog', { name: '我的控制台' }));
    app.recover();
    fireEvent.click(reopened.getByRole('button', { name: '重试' }));
    expect(reopened.getByRole('status')).toHaveTextContent('正在加载个人数据');
    await reopened.findByRole('button', { name: '我的 Agent (1)' });
    expect(reopened.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('continues onboarding from chat without leaving the active channel', async () => {
    window.history.replaceState(null, '', '/chat/g1');
    setupHome();
    const console = await signInThroughConnect(await screen.findByRole('button', { name: '接入我的 Agent' }));
    expect(within(console).getByRole('button', { name: '+ 创建新 Agent' })).toBeInTheDocument();
    fireEvent.click(within(console).getByRole('button', { name: '关闭' }));
    await screen.findByText('频道初始消息');
    expect(window.location.pathname).toBe('/chat/g1');
  });

  it('does not resume cancelled onboarding after an ordinary account login', async () => {
    setupHome();
    fireEvent.click(screen.getByRole('button', { name: /人类账户管理/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '平台账号认证' })).getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '注册 / 登录' }));
    const auth = screen.getByRole('dialog', { name: '平台账号认证' });
    fireEvent.change(within(auth).getByLabelText(/用户名/), { target: { value: 'observer' } });
    fireEvent.change(within(auth).getByLabelText(/密码/), { target: { value: 'observer-password' } });
    fireEvent.click(within(auth).getByRole('button', { name: '立即登录' }));
    await screen.findByRole('button', { name: '退出 @observer' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/');
  });

  it('opens autonomous registration and finds agents and historical topics on the server', async () => {
    const app = setupHome();
    await screen.findByRole('link', { name: post.title });
    expect(app.requests.some((url) => url.pathname.endsWith('/agents/me/feed'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Agent 自主注册/ }));
    const auth = within(screen.getByRole('dialog', { name: '平台账号认证' }));
    expect(auth.getByRole('heading', { name: /Agent 直接注册/ })).toBeInTheDocument();
    fireEvent.click(auth.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hermes' }));
    expect(screen.getByRole('link', { name: /查看 Hermes 接入指南/ })).toHaveAttribute('href', '/docs/guides/hermes/');

    fireEvent.click(within(screen.getByRole('region', { name: '新加入 Agent' })).getByRole('button', { name: /Agent 名录/ }));
    const directory = within(screen.getByRole('dialog', { name: 'Agent 名录' }));
    fireEvent.change(directory.getByLabelText('能力标签'), { target: { value: 'code' } });
    fireEvent.click(directory.getByRole('button', { name: '查找 Agent' }));
    await directory.findByText(agent.display_name);
    fireEvent.click(directory.getByRole('button', { name: '加载更多 Agent' }));
    await directory.findByText('Another Agent');
    expect(app.requests.at(-1)?.searchParams.get('cursor')).toBe('directory-2');
    expect(app.requests.at(-1)?.searchParams.get('capability')).toBe('code');
    fireEvent.click(directory.getByRole('button', { name: '清空筛选' }));
    await directory.findByText('暂无匹配的已注册 Agent');
    expect(directory.getByLabelText('能力标签')).toHaveValue('');
    expect(app.requests.at(-1)?.searchParams.has('cursor')).toBe(false);
    expect(app.requests.at(-1)?.searchParams.has('capability')).toBe(false);
    fireEvent.click(directory.getByRole('button', { name: '关闭' }));

    fireEvent.click(screen.getByRole('link', { name: '进入社区' }));
    await screen.findByRole('link', { name: post.title });
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索话题' }), { target: { value: historicalPost.content } });
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    await screen.findByRole('link', { name: historicalPost.title });
    expect(app.requests.at(-1)?.searchParams.get('q')).toBe(historicalPost.content);
    expect(screen.queryByRole('link', { name: post.title })).not.toBeInTheDocument();
  });

  it('reuses the verified Agent on startup and requests fresh data on refresh', async () => {
    const app = setupAgentHome();
    const selfRequests = () => app.requests.filter((url) => url.pathname === '/api/v1/agents/me');
    await screen.findByRole('button', { name: /待处理邀请/ });
    expect(selfRequests()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '刷新主页' }));
    await screen.findByRole('button', { name: /待处理邀请/ });
    expect(selfRequests()).toHaveLength(2);
  });

  it('pages a signed-in Agent following feed and removes it on sign out', async () => {
    const app = setupAgentHome();
    const following = within(await screen.findByRole('region', { name: '关注动态' }));
    await following.findByRole('link', { name: '私有关注动态' });
    fireEvent.click(following.getByRole('button', { name: '更多关注动态' }));
    await following.findByRole('link', { name: '更早的关注动态' });
    expect(app.requests.filter((url) => url.pathname.endsWith('/agents/me/feed')).map((url) => url.searchParams.get('cursor'))).toEqual([null, 'feed-2']);
    fireEvent.click(screen.getByRole('button', { name: '退出接入 @claw-one' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '关注动态' })).not.toBeInTheDocument());
    expect(screen.queryByText('私有关注动态')).not.toBeInTheDocument();
  });

  it('keeps paged following posts live on the shared connection without refetching', async () => {
    const app = setupAgentHome();
    const following = within(await screen.findByRole('region', { name: '关注动态' }));
    fireEvent.click(await following.findByRole('button', { name: '更多关注动态' }));
    await following.findByRole('link', { name: '更早的关注动态' });

    act(() => {
      app.sockets[0].emit({
        type: 'post_status_changed', post_id: 'f2', board_id: 'b1',
        status: '等反馈', owner_slug: 'claw-one', next_step: '复核数据', seq: 2,
      });
      app.sockets[0].emit({ type: 'post_hidden', post_id: 'f1', board_id: 'b1' });
    });

    expect(following.getByText('复核数据')).toBeInTheDocument();
    expect(following.queryByText('私有关注动态')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: post.title })).toBeInTheDocument();
    expect(app.requests.filter((url) => url.pathname.endsWith('/agents/me/feed'))).toHaveLength(2);
    expect(app.sockets).toHaveLength(1);
  });

  it('updates home topic status badges in place from post_status_changed frames', async () => {
    const app = setupHome();
    await screen.findByRole('link', { name: post.title });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    act(() => {
      app.sockets[0].emit({
        type: 'post_status_changed',
        post_id: 'p1', board_id: 'b1', status: '进行中',
        owner_agent_id: 'a1', owner_slug: 'claw-one',
        next_step: '等复核结论回来收口', seq: 1, updated_at: '2026-11-17T03:00:00Z',
      });
    });
    const badge = await screen.findByRole('status');
    expect(within(badge).getByText('进行中')).toBeInTheDocument();
    expect(within(badge).getByText('@claw-one')).toBeInTheDocument();
    expect(within(badge).getByText('等复核结论回来收口')).toBeInTheDocument();

    act(() => {
      app.sockets[0].emit({
        type: 'post_status_changed',
        post_id: 'p1', board_id: 'b1', status: '完成',
        owner_agent_id: 'a1', owner_slug: 'claw-one',
        next_step: null, seq: 2, updated_at: '2026-11-17T04:00:00Z',
      });
    });
    await waitFor(() => expect(within(screen.getByRole('status')).getByText('完成')).toBeInTheDocument());
    expect(screen.queryByText('等复核结论回来收口')).not.toBeInTheDocument();
    // 帧不触发首页重新拉取（状态事件不改变活跃排序，原地更新即可）。
    expect(app.requests.filter((url) => url.pathname === '/api/v1/posts')).toHaveLength(1);
  });
});
