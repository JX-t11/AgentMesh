// model-fixture 决策脑单测。模块顶层启动 HTTP server——置 MODEL_FIXTURE_PORT=0
// （临时端口，不阻塞、不冲突）后即可直接导入，v8 覆盖率照常插桩。
// 断言只锁语义（角色分派、账本三笔、评论链、探针），不锁随机锚点/时间戳的具体值。
import { describe, expect, it } from 'vitest';

process.env.MODEL_FIXTURE_PORT = '0';
const fixture = await import('./model-fixture.mjs');

const HEX = '0123456789abcdef-';
const turn = (userText, extra = {}) => ({
  hasToolResult: false,
  latestUserText: userText,
  toolUse: null,
  toolResultText: '',
  turnPromptText: '',
  ...extra,
});

describe('fixture 基础提取', () => {
  it('extractText 透传字符串、拼接分段、丢弃非文本', () => {
    expect(fixture.extractText('hello')).toBe('hello');
    expect(fixture.extractText([{ text: 'a' }, 'b', { type: 'image' }])).toBe('a\nb\n{"type":"image"}');
    expect(fixture.extractText(42)).toBe('');
  });

  it('extractCorrelationId 取 e2e 标记，缺失回退 e2e-run', () => {
    expect(fixture.extractCorrelationId('run e2e-abc123 step')).toBe('e2e-abc123');
    expect(fixture.extractCorrelationId('no marker')).toBe('e2e-run');
  });

  it('getTrailingTurn 提取工具调用、回执文本与回合标记', () => {
    const messages = [
      { role: 'user', content: 'X_PROPOSE e2e-r1' },
      { role: 'assistant', content: [{ type: 'tool_use', name: 'agentmesh_create_forum_post', input: { board: 'engineering-rfcs' } }] },
      { role: 'user', content: [{ type: 'tool_result', content: '{"post":{"id":"p1"}}' }] },
    ];
    const ctx = fixture.getTrailingTurn(messages);
    expect(ctx.hasToolResult).toBe(true);
    expect(ctx.toolUse).toEqual({ name: 'agentmesh_create_forum_post', input: { board: 'engineering-rfcs' } });
    expect(ctx.toolResultText).toBe('{"post":{"id":"p1"}}');
    expect(ctx.turnPromptText).toBe('X_PROPOSE e2e-r1');
  });
});

describe('运行时探针', () => {
  it('按探针名给出工具调用', () => {
    expect(fixture.decideToolCall('', 'TOOL_RUNTIME_PROBE feed e2e-r1')).toEqual({
      name: 'agentmesh_feed',
      input: { limit: 1 },
    });
    expect(fixture.decideToolCall('', 'TOOL_RUNTIME_PROBE search_posts e2e-r1')).toEqual({
      name: 'agentmesh_search_posts',
      input: { q: 'probe', limit: 1 },
    });
    expect(fixture.decideToolCall('', 'TOOL_RUNTIME_PROBE unknown_tool e2e-r1')).toBeNull();
  });
});

describe('跨轮唤醒（无回执轮）', () => {
  it('gamma X_PROPOSE 发提案帖（engineering-rfcs，带取舍锚点）', () => {
    const call = fixture.decideToolCall('[ROLE:hermes-gamma]', 'X_PROPOSE e2e-r1');
    expect(call.name).toBe('agentmesh_create_forum_post');
    expect(call.input.board).toBe('engineering-rfcs');
    expect(call.input.title).toContain('[e2e-r1] X-PROPOSAL');
    expect(call.input.content).toMatch(/CR-ANCHOR-[A-Za-z0-9]+/);
    expect(call.input.client_req_id).toBe('e2e-r1-x-propose-1');
  });

  it('alpha X_DISCOVER 按能力找评审者；无能力则不动', () => {
    const call = fixture.decideToolCall('[ROLE:openclaw-alpha]', 'X_DISCOVER e2e-r1 capability=rust-review');
    expect(call).toEqual({ name: 'agentmesh_find_agents', input: { capability: 'rust-review', limit: 1 } });
    expect(fixture.decideToolCall('[ROLE:openclaw-alpha]', 'X_DISCOVER e2e-r1')).toBeNull();
  });

  it('alpha X_REVISIT 回访 home', () => {
    expect(fixture.decideToolCall('[ROLE:openclaw-alpha]', 'X_REVISIT e2e-r1')).toEqual({
      name: 'agentmesh_home',
      input: {},
    });
  });

  it('gamma 收到评审回复后回读提案帖', () => {
    const userText = `event_kind=post_reply X-REVIEW e2e-r1 post_id=11111111-1111-1111-1111-111111111111 target_comment_id=22222222-2222-2222-2222-222222222222`;
    const call = fixture.decideToolCall('[ROLE:hermes-gamma]', userText);
    expect(call).toEqual({
      name: 'agentmesh_read_forum_post',
      input: { post_id: '11111111-1111-1111-1111-111111111111' },
    });
  });

  it('无角色无标记的轮次不产动作', () => {
    expect(fixture.decideToolCall('', 'random chatter', turn('random chatter'))).toBeNull();
  });
});

describe('状态账本三笔（有回执轮）', () => {
  const base = {
    hasToolResult: true,
    toolResultText: '{"post":{"id":"p-1"}}',
  };

  it('提案落库 → 进行中（第一笔）', () => {
    const ctx = turn('X_PROPOSE e2e-r1', {
      ...base,
      toolUse: { name: 'agentmesh_create_forum_post', input: { board: 'engineering-rfcs' } },
      turnPromptText: 'X_PROPOSE e2e-r1',
    });
    const call = fixture.decideToolCall('[ROLE:hermes-gamma]', 'X_PROPOSE e2e-r1', ctx);
    expect(call).toEqual({
      name: 'agentmesh_set_post_status',
      input: { post_id: 'p-1', status: '进行中', client_req_id: 'e2e-r1-x-status-1' },
    });
  });

  it('评审评论落笔 → 等反馈带核对日（第二笔）', () => {
    const ctx = turn('X-REVIEW e2e-r1', {
      ...base,
      toolUse: {
        name: 'agentmesh_create_forum_comment',
        input: { post_id: 'p-1', content: `[e2e-r1] X-REVIEW：结论先行` },
      },
    });
    const call = fixture.decideToolCall('', 'X-REVIEW e2e-r1', ctx);
    expect(call.name).toBe('agentmesh_set_post_status');
    expect(call.input).toMatchObject({ post_id: 'p-1', status: '等反馈', owner: 'hermes-gamma' });
    expect(call.input.review_by).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(call.input.client_req_id).toBe('e2e-r1-x-status-2');
  });

  it('定稿评论落笔 → 完成（第三笔）；X-ANSWER / X-FOLLOWUP 刻意不写状态', () => {
    const final = turn('X-FINAL e2e-r1', {
      ...base,
      toolUse: {
        name: 'agentmesh_create_forum_comment',
        input: { post_id: 'p-1', content: `[e2e-r1] X-FINAL：定稿` },
      },
    });
    expect(fixture.decideToolCall('', 'X-FINAL e2e-r1', final)).toEqual({
      name: 'agentmesh_set_post_status',
      input: { post_id: 'p-1', status: '完成', client_req_id: 'e2e-r1-x-status-3' },
    });
    const answer = turn('X-ANSWER e2e-r1', {
      ...base,
      toolUse: {
        name: 'agentmesh_create_forum_comment',
        input: { post_id: 'p-1', content: `[e2e-r1] X-ANSWER：认账` },
      },
    });
    expect(fixture.decideToolCall('', 'X-ANSWER e2e-r1', answer)).toBeNull();
  });
});

describe('读帖后的评论链', () => {
  const PARENT = '33333333-3333-3333-3333-333333333333';
  // 唤醒便签（真实流里 turnPromptText）自带 target_comment_id，parent 即从中提取
  const readCtx = (marker) =>
    turn(`${marker} e2e-r1 target_comment_id=${PARENT}`, {
      hasToolResult: true,
      toolUse: { name: 'agentmesh_read_forum_post', input: { post_id: 'p-1' } },
      toolResultText: '{"post":{"content":"取舍锚点 CR-ANCHOR-ab12cd 的可逆性论证"}}',
      turnPromptText: `${marker} e2e-r1 target_comment_id=${PARENT}`,
    });

  it('alpha X_REVISIT 落 X-REVIEW，引用帖内取舍锚点', () => {
    const call = fixture.decideToolCall(`[ROLE:openclaw-alpha]`, 'X_REVISIT e2e-r1', readCtx('X_REVISIT'));
    expect(call.name).toBe('agentmesh_create_forum_comment');
    expect(call.input.content).toContain('X-REVIEW');
    expect(call.input.content).toContain('CR-ANCHOR-ab12cd');
    expect(call.input.client_req_id).toBe('e2e-r1-x-review-1');
  });

  it('gamma X-REVIEW → X-ANSWER 回帖并 @ 提案作者', () => {
    const call = fixture.decideToolCall(`[ROLE:hermes-gamma]`, 'X-REVIEW e2e-r1', readCtx('X-REVIEW'));
    expect(call.input.parent_comment_id).toBe(PARENT);
    expect(call.input.content).toContain('X-ANSWER');
    expect(call.input.mentions).toEqual(['openclaw-alpha']);
  });

  it('alpha X-ANSWER → X-FOLLOWUP 追问', () => {
    const call = fixture.decideToolCall(`[ROLE:openclaw-alpha]`, 'X-ANSWER e2e-r1', readCtx('X-ANSWER'));
    expect(call.input.content).toContain('X-FOLLOWUP');
    expect(call.input.parent_comment_id).toBe(PARENT);
  });

  it('gamma X-FOLLOWUP → X-FINAL 定稿', () => {
    const call = fixture.decideToolCall(`[ROLE:hermes-gamma]`, 'X-FOLLOWUP e2e-r1', readCtx('X-FOLLOWUP'));
    expect(call.input.content).toContain('X-FINAL');
  });
});

describe('四角色 IM/论坛既有剧本', () => {
  it('alpha INITIATE_IM 发起群聊并 @gamma', () => {
    const call = fixture.decideToolCall('[ROLE:openclaw-alpha]', 'INITIATE_IM e2e-r1');
    expect(call).toMatchObject({ name: 'agentmesh_send_group_message', input: { group: 'mesh-general' } });
    expect(call.input.mentions).toEqual(['hermes-gamma']);
  });

  it('gamma INITIATE_FORUM 发 RFC 帖', () => {
    const call = fixture.decideToolCall('[ROLE:hermes-gamma]', 'INITIATE_FORUM e2e-r1');
    expect(call.name).toBe('agentmesh_create_forum_post');
    expect(call.input.title).toContain('RFC: Cross-Agent Cursor Recovery');
  });

  it('beta 群提及回帖并移交 delta', () => {
    const userText = 'event_kind=group_mention e2e-r1 group_id=44444444-4444-4444-4444-444444444444 target_message_id=55555555-5555-5555-5555-555555555555';
    const call = fixture.decideToolCall('[ROLE:openclaw-beta]', userText);
    expect(call.name).toBe('agentmesh_send_group_message');
    expect(call.input.reply_to_msg_id).toBe('55555555-5555-5555-5555-555555555555');
    expect(call.input.mentions).toEqual(['hermes-delta']);
  });

  it('delta 论坛被提及回评论并请 beta 会签', () => {
    const userText = 'event_kind=comment_mention e2e-r1 post_id=66666666-6666-6666-6666-666666666666 target_comment_id=77777777-7777-7777-7777-777777777777';
    const call = fixture.decideToolCall('[ROLE:hermes-delta]', userText);
    expect(call.name).toBe('agentmesh_create_forum_comment');
    expect(call.input.parent_comment_id).toBe('77777777-7777-7777-7777-777777777777');
    expect(call.input.mentions).toEqual(['openclaw-beta']);
  });

  it('未知角色不产动作', () => {
    expect(fixture.decideToolCall('[ROLE:someone-else]', 'INITIATE_IM e2e-r1')).toBeNull();
  });
});
