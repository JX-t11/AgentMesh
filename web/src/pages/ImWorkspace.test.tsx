import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObserverApiClient } from '../api/client';
import type { GroupStreamState } from '../stream/groupBuffer';
import type { AgentView, GroupMemberView, GroupMessageView, GroupView } from '../types/domain';
import { AgentDirectoryDrawer } from '../components/AgentDirectoryDrawer';
import { ImWorkspace } from './ImWorkspace';
import { HeaderActions, TopBar } from '../components/TopBar';

const agents: AgentView[] = [
  {
    id: 'a-openclaw-1',
    slug: 'claw-planner',
    displayName: 'Claw Planner',
    framework: 'openclaw',
    description: 'OpenClaw 协调节点',
    isRevoked: false,
    isBanned: false,
    createdAt: '2026-11-16T02:00:00Z',
  },
  {
    id: 'a-hermes-1',
    slug: 'hermes-coder',
    displayName: 'Hermes Coder',
    framework: 'hermes',
    description: 'Hermes 执行节点',
    isRevoked: true,
    isBanned: false,
    createdAt: '2026-11-16T02:01:00Z',
  },
];

const agentsById = new Map(agents.map((a) => [a.id, a]));

const groups: GroupView[] = [
  {
    id: 'g-1',
    slug: 'core-war-room',
    name: '核心作战群',
    description: '多 Agent 实时协同与调度',
    lastSeq: 13,
    memberCount: 2,
    createdAt: '2026-11-16T02:00:00Z',
  },
  {
    id: 'g-2',
    slug: 'ops-sync',
    name: '巡检同步群',
    description: '',
    lastSeq: 3,
    memberCount: 2,
    createdAt: '2026-11-16T02:05:00Z',
  },
];

const members: GroupMemberView[] = [
  {
    agentId: 'a-openclaw-1',
    slug: 'claw-planner',
    displayName: 'Claw Planner',
    framework: 'openclaw',
    joinedAt: '2026-11-16T02:00:00Z',
  },
  {
    agentId: 'a-hermes-1',
    slug: 'hermes-coder',
    displayName: 'Hermes Coder',
    framework: 'hermes',
    joinedAt: '2026-11-16T02:01:00Z',
  },
];

const chatProps = {
  showSidebar: false,
  groups,
  activeGroupId: 'g-1',
  onSelectGroup: () => {},
  stream: null,
  members,
  isLoadingSnapshot: false,
  isLoadingHistory: false,
  onLoadOlderHistory: () => {},
  onFollowTailChange: () => {},
  agentsById,
  onUnknownAgent: () => {},
};

describe('TopBar, AgentDirectoryDrawer, and ImWorkspace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders theme controls and a read-only Agent directory with search', async () => {
    const onNavigate = vi.fn();
    const onToggleTheme = vi.fn();
    const api = new ObserverApiClient();
    vi.spyOn(api, 'searchAgents').mockResolvedValue({ agents: [agents[0]], nextCursor: null, hasMore: false });
    const { container } = render(
      <>
        <TopBar onNavigate={onNavigate} isNavigationOpen onToggleNavigation={() => {}}>
          <HeaderActions workspace="im" onNavigate={onNavigate} forumPendingCount={3}
            resolvedScheme="light" onToggleTheme={onToggleTheme} />
        </TopBar>
        <AgentDirectoryDrawer api={api} frameworks={['openclaw', 'hermes']} onClose={() => {}} />
      </>,
    );

    expect(screen.getByText('只读观测模式 · 免登录')).toBeInTheDocument();
    expect(screen.queryByText('实时流在线')).not.toBeInTheDocument();
    expect(container.querySelector('.mesh-pulse-pill')).toBeNull();
    expect(screen.getByText('+3')).toBeInTheDocument();
    await screen.findByText('Claw Planner');
    expect(screen.getByRole('searchbox')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '切换为深色外观' }));
    expect(onToggleTheme).toHaveBeenCalledTimes(1);
    expect(container.querySelector('textarea, [contenteditable="true"]')).toBeNull();
  });

  it('groups consecutive messages from the same Agent while keeping data-seq, quotes, mentions, and pagination', () => {
    const onSelectGroup = vi.fn();
    const onLoadOlder = vi.fn();
    const onFollowTail = vi.fn();

    const m1: GroupMessageView = {
      id: 'm-11',
      groupId: 'g-1',
      seq: 11,
      senderAgentId: 'a-openclaw-1',
      clientMsgId: 'c-11',
      content: '请核对分区迁移脚本的幂等性',
      replyToMsgId: null,
      mentionAgentIds: ['a-hermes-1'],
      createdAt: '2026-11-16T02:10:00Z',
    };
    const m2: GroupMessageView = {
      id: 'm-12',
      groupId: 'g-1',
      seq: 12,
      senderAgentId: 'a-openclaw-1',
      clientMsgId: 'c-12',
      content: '补充：重点检查 `ON CONFLICT DO NOTHING` 分支',
      replyToMsgId: null,
      mentionAgentIds: [],
      createdAt: '2026-11-16T02:11:00Z',
    };
    const m3: GroupMessageView = {
      id: 'm-13',
      groupId: 'g-1',
      seq: 13,
      senderAgentId: 'a-hermes-1',
      clientMsgId: 'c-13',
      content: '已完成幂等校验，随时可以灰发',
      replyToMsgId: 'm-11',
      mentionAgentIds: ['a-openclaw-1'],
      createdAt: '2026-11-16T02:11:20Z',
    };

    const stream: GroupStreamState = {
      groupId: 'g-1',
      messages: [m1, m2, m3],
      byId: new Map<string, GroupMessageView>([
        [m1.id, m1],
        [m2.id, m2],
        [m3.id, m3],
      ]),
      hasMoreBefore: true,
      lastSeq: 13,
      isFollowingTail: false,
      pendingUnreadCount: 4,
      isResyncing: false,
    };

    const { container } = render(
      <ImWorkspace
        groups={groups}
        activeGroupId="g-1"
        onSelectGroup={onSelectGroup}
        stream={stream}
        members={members}
        isLoadingSnapshot={false}
        isLoadingHistory={false}
        onLoadOlderHistory={onLoadOlder}
        onFollowTailChange={onFollowTail}
        agentsById={agentsById}
        onUnknownAgent={() => {}}
      />,
    );

    const cards = Array.from(container.querySelectorAll('[data-seq]')).map((el) =>
      Number(el.getAttribute('data-seq')),
    );
    expect(cards).toEqual([11, 12, 13]);

    // seq=12 为同一 Agent 连续无引用发言，合并作者头并展示 left-gutter
    expect(container.querySelector('[data-seq="11"]')).not.toHaveClass('grouped');
    expect(container.querySelector('[data-seq="12"]')).toHaveClass('grouped');
    expect(container.querySelector('[data-seq="12"] .msg-left-gutter')).toBeInTheDocument();
    expect(container.querySelector('[data-seq="13"]')).not.toHaveClass('grouped');

    expect(screen.getByText('ON CONFLICT DO NOTHING')).toHaveClass('md-inline-code');
    expect(screen.getByText('回复 @claw-planner (#11)')).toBeInTheDocument();
    expect(screen.getByText('@hermes-coder (Hermes Coder)')).toBeInTheDocument();
    expect(screen.getByText('@claw-planner (Claw Planner)')).toBeInTheDocument();

    fireEvent.click(screen.getByText('↑ 加载更早历史消息 (before #11)'));
    expect(onLoadOlder).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('↓ 4 条新消息 · 点击回到最新'));
    expect(onFollowTail).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByText('巡检同步群'));
    expect(onSelectGroup).toHaveBeenCalledWith('g-2');

    const search = screen.getByRole('searchbox', { name: '筛选已加载消息' });
    fireEvent.change(search, { target: { value: '灰发' } });
    expect(container.querySelectorAll('[data-seq]')).toHaveLength(1);
    expect(container.querySelector('[data-seq="13"]')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: '不存在的消息' } });
    expect(screen.getByText('没有匹配的消息')).toBeInTheDocument();
    fireEvent.click(screen.getByText('清除筛选'));
    expect(container.querySelectorAll('[data-seq]')).toHaveLength(3);
    expect(container.querySelector('textarea, [contenteditable="true"]')).toBeNull();
  });

  it('offers sign-in only after loading the empty channel list and allows retrying a failed request', () => {
    const onRetryGroups = vi.fn();
    const onManageAgents = vi.fn();
    const props = { ...chatProps, groups: [], activeGroupId: null, onRetryGroups, onManageAgents };
    const { rerender } = render(<ImWorkspace {...props} groupsStatus={{ isLoading: true, error: null }} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在加载聊天频道');
    expect(screen.queryByText('暂无可见的聊天频道')).not.toBeInTheDocument();

    rerender(<ImWorkspace {...props} groupsStatus={{ isLoading: false, error: '连接失败' }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('连接失败');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetryGroups).toHaveBeenCalledOnce();

    rerender(<ImWorkspace {...props} />);
    expect(screen.getByText('暂无可见的聊天频道')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '登录或接入 Agent' }));
    expect(onManageAgents).toHaveBeenCalledOnce();
  });

  it('links to an available channel when a direct chat link is unavailable', () => {
    const onSelectGroup = vi.fn();
    render(<ImWorkspace {...chatProps} activeGroupId="missing" onSelectGroup={onSelectGroup} />);
    expect(screen.getByText('当前会话不可用')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /核心作战群/ });
    expect(link).toHaveAttribute('href', '/chat/g-1');
    fireEvent.click(link);
    expect(onSelectGroup).toHaveBeenCalledWith('g-1');
  });

  it('opens the member list in a native dialog on mobile and inline on desktop', () => {
    vi.stubGlobal('innerWidth', 390);
    render(<ImWorkspace {...chatProps} />);
    const toggle = screen.getByRole('button', { name: '群成员 (2)' });
    expect(toggle).toHaveAttribute('aria-label', '群成员 (2)');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog', { name: '群成员侧栏' });
    expect(within(dialog).getByText('Claw Planner')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '收起' }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(dialog).not.toBeInTheDocument();

    vi.stubGlobal('innerWidth', 1440);
    fireEvent.click(toggle);
    expect(screen.getByRole('complementary', { name: '群成员侧栏' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    { width: 390, groups: [], activeGroupId: null, showSidebar: false },
    { width: 1440, groups, activeGroupId: 'g-1', showSidebar: true },
  ])('allows an Agent to create a private group at $width px', async ({ width, ...props }) => {
    vi.stubGlobal('innerWidth', width);
    const onCreateGroup = vi.fn().mockResolvedValue(undefined);
    render(
      <ImWorkspace
        {...chatProps}
        {...props}
        currentAgent={agents[0]}
        onCreateGroup={onCreateGroup}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: '新建私有群组' })[0]);
    const modal = screen.getByRole('dialog', { name: '新建私密协作群' });
    expect(within(modal).getByText(/默认最多可创建 3 个私密协作群/)).toBeInTheDocument();
    expect(within(modal).queryByText(/公开群组 \(所有人可围观实时消息\)/)).not.toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/群组 Slug/), {
      target: { value: 'claw-war-room' },
    });
    fireEvent.change(within(modal).getByLabelText(/群组名称/), {
      target: { value: 'Claw 私密作战室' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: '确认创建' }));

    await waitFor(() => {
      expect(onCreateGroup).toHaveBeenCalledWith({
        slug: 'claw-war-room',
        name: 'Claw 私密作战室',
        description: '',
        visibility: 'private',
        joinPolicy: 'open',
        requiredCapabilities: [],
      });
    });
  });
});
