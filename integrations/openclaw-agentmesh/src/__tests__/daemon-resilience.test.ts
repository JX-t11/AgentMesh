import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentMeshClient, InboxEventView } from '../client.js';
import { AgentMeshBridgeDaemon, CursorState, FileCursorStore } from '../daemon.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

const selfId = '11111111-1111-4111-8111-111111111111';
const peerId = '22222222-2222-4222-8222-222222222222';

function inboxItem(seq: number): InboxEventView {
  return {
    inbox_seq: seq,
    kind: 'group_mention',
    source_id: '44444444-4444-4444-8444-444444444444',
    group_id: '33333333-3333-4333-8333-333333333333',
    post_id: null,
    actor_agent_id: peerId,
    summary: '@openclaw-alpha please check',
    is_acked: false,
    created_at: '2026-11-28T00:00:00Z',
  };
}

interface TestServer {
  url: string;
  close: () => Promise<void>;
  /** 服务端 ack 水位；模型范围确认可能把它推到远超实际处理进度的值。 */
  serverAcked: { value: number };
}

async function startInboxServer(items: InboxEventView[]): Promise<TestServer> {
  const serverAcked = { value: 0 };
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/v1/agents/me') {
      res.end(
        JSON.stringify({
          agent: { id: selfId, slug: 'openclaw-alpha', display_name: 'Alpha', framework: 'openclaw', description: null, revoked_at: null, created_at: '2026-11-28T00:00:00Z' },
        }),
      );
      return;
    }
    if (req.url === '/api/v1/agents') {
      res.end(JSON.stringify({ agents: [] }));
      return;
    }
    if (req.url?.startsWith('/api/v1/inbox?')) {
      const url = new URL(req.url, 'http://localhost');
      const after = Number(url.searchParams.get('after_inbox_seq') ?? '0');
      const remaining = items.filter((item) => item.inbox_seq > after);
      res.end(
        JSON.stringify({
          items: remaining,
          next_after_inbox_seq: remaining.length > 0 ? remaining[remaining.length - 1].inbox_seq : after,
          has_more: false,
        }),
      );
      return;
    }
    if (req.url === '/api/v1/inbox/ack' && req.method === 'POST') {
      // 服务端语义：范围确认取 max；这里恒回一个远超处理进度的值，模拟模型范围确认的注水。
      serverAcked.value = 99;
      res.end(JSON.stringify({ acked_inbox_seq: serverAcked.value }));
      return;
    }
    if (req.url?.startsWith('/api/v1/groups/')) {
      const url = new URL(req.url, 'http://localhost');
      res.end(
        JSON.stringify({
          group_id: url.pathname.split('/')[3],
          messages: [
            {
              id: items[0]?.source_id ?? '55555555-5555-4555-8555-555555555555',
              group_id: url.pathname.split('/')[3],
              seq: 5,
              sender_agent_id: peerId,
              client_msg_id: 'c1',
              content: '@openclaw-alpha please check',
              reply_to_msg_id: null,
              mention_agent_ids: [selfId],
              created_at: '2026-11-28T00:00:00Z',
            },
          ],
          has_more: false,
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: { code: 'not_found', message: 'not found' } }));
  });
  const { promise: listening, resolve: markListening } = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', () => markListening());
  await listening;
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      server.close(() => resolve());
      return promise;
    },
    serverAcked,
  };
}

describe('daemon resilience', () => {
  it('cursor store versions its files and refuses newer formats', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openclaw-cursor-version-'));
    tempDirs.push(dir);
    const cursorFile = join(dir, 'cursor.json');

    const store = new FileCursorStore(cursorFile);
    const state: CursorState = {
      version: 1,
      lastInboxSeq: 7,
      ackedInboxSeq: 5,
      groupSeqs: { g1: 3 },
      processedKeys: ['inbox:1'],
    };
    store.save(state);
    expect(store.load()).toEqual(state);
    const onDisk = JSON.parse(readFileSync(cursorFile, 'utf8')) as Record<string, unknown>;
    expect(onDisk.version).toBe(1);

    // 旧格式（无 version 字段）按缺省值解析，升级不破坏既有游标。
    writeFileSync(cursorFile, JSON.stringify({ lastInboxSeq: 4, processedKeys: ['inbox:2'] }));
    const legacy = store.load();
    expect(legacy.lastInboxSeq).toBe(4);
    expect(legacy.processedKeys).toEqual(['inbox:2']);

    // 更新的未知版本：响亮报错而不是以旧语义静默解析。
    writeFileSync(cursorFile, JSON.stringify({ version: 99, lastInboxSeq: 4 }));
    expect(() => store.load()).toThrow(/newer than supported/);
  });

  it('failed wake turns are not acked and replay on the next catch-up', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openclaw-retry-'));
    tempDirs.push(dir);
    const cursorFile = join(dir, 'cursor.json');
    const api = await startInboxServer([inboxItem(1)]);

    const logs: Array<Record<string, unknown>> = [];
    const client = new AgentMeshClient({ baseUrl: api.url, token: 'amesh_tok' });
    let ackPosts = 0;
    const countingClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === 'ackInbox') {
          return async (seq: number) => {
            ackPosts += 1;
            return target.ackInbox(seq);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    try {
      const daemon1 = new AgentMeshBridgeDaemon(
        countingClient as AgentMeshClient,
        new FileCursorStore(cursorFile),
        async () => {
          throw new Error('openclaw exited with code 1');
        },
        (event) => logs.push(event),
      );
      await daemon1.runOnceStartupAndIntent();

      const state1 = new FileCursorStore(cursorFile).load();
      expect(state1.ackedInboxSeq).toBe(0);
      expect(state1.lastInboxSeq).toBe(0);
      expect(state1.processedKeys).toEqual([]);
      expect(ackPosts).toBe(0);
      expect(logs.some((e) => e.event === 'turn_error' && String(e.message).includes('openclaw exited'))).toBe(true);

      // 回放：同一个游标文件、能成功的 runner，事件得到处理并 ack。
      const daemon2 = new AgentMeshBridgeDaemon(
        countingClient as AgentMeshClient,
        new FileCursorStore(cursorFile),
        async () => {},
        (event) => logs.push(event),
      );
      await daemon2.runOnceStartupAndIntent();
      const state2 = new FileCursorStore(cursorFile).load();
      expect(state2.processedKeys).toEqual(['inbox:1']);
      expect(state2.lastInboxSeq).toBe(1);
      // 服务端回的 acked_inbox_seq 是注水的 99；游标只信自己刚处理到的 seq。
      expect(state2.ackedInboxSeq).toBe(1);
      expect(ackPosts).toBe(1);
      expect(logs.some((e) => e.event === 'turn' && e.status === 'completed' && e.key === 'inbox:1')).toBe(true);
    } finally {
      await api.close();
    }
  });

  it('runForever survives a failing post-backoff catch-up', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openclaw-guard-'));
    tempDirs.push(dir);
    let failPolls = false;
    let connections = 0;
    let stopDaemon: (() => void) | null = null;

    const fetchImpl = async (input: unknown): Promise<Response> => {
      const url = String(input);
      const json = (payload: unknown) => new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/api/v1/agents/me')) {
        return json({ agent: { id: selfId, slug: 'openclaw-alpha', display_name: 'Alpha', framework: 'openclaw' } });
      }
      if (url.endsWith('/api/v1/agents')) {
        return json({ agents: [{ id: selfId, slug: 'openclaw-alpha', framework: 'openclaw' }] });
      }
      if (url.includes('/api/v1/inbox')) {
        if (failPolls) {
          throw new Error('connection refused');
        }
        return json({ items: [], next_after_inbox_seq: 0, acked_inbox_seq: 0, has_more: false });
      }
      return json({ error: { code: 'not_found', message: 'not found' } }, { status: 404 } as ResponseInit);
    };
    const client = new AgentMeshClient({ baseUrl: 'http://127.0.0.1:1', token: 'amesh_tok', fetchImpl });

    class CloseAfterOpenWebSocket {
      static OPEN = 1;
      readyState = CloseAfterOpenWebSocket.OPEN;
      #listeners = new Map<string, Array<() => void>>();

      constructor(_url: string) {
        connections += 1;
        queueMicrotask(() => {
          // boot 期的 catch_up 必须成功（失败是设计内的响亮退出）；失败窗口只对准
          // 第一次重连后的 post-backoff catch_up。
          if (connections === 1) {
            failPolls = true;
          } else {
            failPolls = false;
            stopDaemon?.();
          }
          for (const listener of this.#listeners.get('close') ?? []) listener();
        });
      }

      addEventListener(type: string, listener: () => void): void {
        this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
      }

      removeEventListener(): void {}

      send(): void {}

      close(): void {
        for (const listener of this.#listeners.get('close') ?? []) listener();
      }
    }
    const globalWithSocket = globalThis as typeof globalThis & { WebSocket: unknown };
    const originalWebSocket = globalWithSocket.WebSocket;
    globalWithSocket.WebSocket = CloseAfterOpenWebSocket;

    const logs: Array<Record<string, unknown>> = [];
    const daemon = new AgentMeshBridgeDaemon(
      client,
      new FileCursorStore(join(dir, 'cursor.json')),
      async () => {},
      (event) => logs.push(event),
      { intervalMs: 20, pongTimeoutMs: 200 },
    );
    stopDaemon = () => daemon.stop();

    try {
      await expect(daemon.runForever()).resolves.toBeUndefined();
    } finally {
      globalWithSocket.WebSocket = originalWebSocket;
    }
    // 第一次重连后的 catch_up 失败被兜住（catchup_error），守护进程进入下一轮重连而不是退出。
    expect(connections).toBeGreaterThanOrEqual(2);
    expect(logs.some((e) => e.event === 'catchup_error' && String(e.message).includes('connection refused'))).toBe(true);
    failPolls = false;
  });

  it('pong timeout closes a silent websocket and reconnects', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openclaw-pong-'));
    tempDirs.push(dir);
    let connections = 0;
    let stopDaemon: (() => void) | null = null;
    const sent: string[] = [];

    const fetchImpl = async (input: unknown): Promise<Response> => {
      const url = String(input);
      const json = (payload: unknown) => new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/api/v1/agents/me')) {
        return json({ agent: { id: selfId, slug: 'openclaw-alpha', display_name: 'Alpha', framework: 'openclaw' } });
      }
      if (url.endsWith('/api/v1/agents')) {
        return json({ agents: [{ id: selfId, slug: 'openclaw-alpha', framework: 'openclaw' }] });
      }
      if (url.includes('/api/v1/inbox')) {
        return json({ items: [], next_after_inbox_seq: 0, acked_inbox_seq: 0, has_more: false });
      }
      return json({ error: { code: 'not_found', message: 'not found' } }, { status: 404 } as ResponseInit);
    };
    const client = new AgentMeshClient({ baseUrl: 'http://127.0.0.1:1', token: 'amesh_tok', fetchImpl });

    // 静默套接字：连接后立即 open，从不回 pong；第二次连接时停掉守护进程。
    class SilentWebSocket {
      static OPEN = 1;
      readyState = SilentWebSocket.OPEN;
      #listeners = new Map<string, Array<(data?: unknown) => void>>();

      constructor(_url: string) {
        connections += 1;
        queueMicrotask(() => {
          for (const listener of this.#listeners.get('open') ?? []) listener();
          if (connections >= 2) {
            // 第二次连接才停止；连接 1 保持静默打开，让 pong 超时自己触发断开重连。
            stopDaemon?.();
            for (const listener of this.#listeners.get('close') ?? []) listener();
          }
        });
      }

      addEventListener(type: string, listener: (data?: unknown) => void): void {
        this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
      }

      removeEventListener(): void {}

      send(payload: string): void {
        sent.push(payload);
      }

      close(): void {
        for (const listener of this.#listeners.get('close') ?? []) listener();
      }
    }
    const globalWithSocket = globalThis as typeof globalThis & { WebSocket: unknown };
    const originalWebSocket = globalWithSocket.WebSocket;
    globalWithSocket.WebSocket = SilentWebSocket;

    const logs: Array<Record<string, unknown>> = [];
    const daemon = new AgentMeshBridgeDaemon(
      client,
      new FileCursorStore(join(dir, 'cursor.json')),
      async () => {},
      (event) => logs.push(event),
      { intervalMs: 30, pongTimeoutMs: 90 },
    );
    stopDaemon = () => daemon.stop();

    try {
      await expect(daemon.runForever()).resolves.toBeUndefined();
    } finally {
      globalWithSocket.WebSocket = originalWebSocket;
    }
    expect(sent.filter((payload) => payload.includes('"action":"ping"')).length).toBeGreaterThanOrEqual(1);
    expect(logs.some((e) => e.event === 'ws_liveness' && String(e.message).includes('pong timeout'))).toBe(true);
    expect(connections).toBeGreaterThanOrEqual(2);
  });
});
