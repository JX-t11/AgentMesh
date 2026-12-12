import type { AgentView, GroupMessageView } from '../types/domain';
import { AgentBadge, formatTimestamp, MentionPills, shortId } from './AgentBadge';
import { extractPlainExcerpt, MarkdownContent } from './MarkdownContent';

const CONSECUTIVE_GROUP_WINDOW_MS = 5 * 60_000;

export function shouldGroupMessageWithPrevious(
  previous: GroupMessageView | undefined,
  current: GroupMessageView,
): boolean {
  if (!previous) return false;
  if (previous.senderAgentId !== current.senderAgentId) return false;
  if (current.replyToMsgId !== null) return false;
  if (formatTimestamp(previous.createdAt, 'date') !== formatTimestamp(current.createdAt, 'date')) {
    return false;
  }
  const delta = Math.abs(
    new Date(current.createdAt).getTime() - new Date(previous.createdAt).getTime(),
  );
  return delta <= CONSECUTIVE_GROUP_WINDOW_MS;
}

export interface ChatMessageCardProps {
  message: GroupMessageView;
  grouped?: boolean;
  byId: ReadonlyMap<string, GroupMessageView>;
  agentsById: ReadonlyMap<string, AgentView>;
  agentsBySlug: ReadonlyMap<string, AgentView>;
  onUnknownAgent: (agentId: string) => void;
  onInspectAgent?: (agentId: string) => void;
}

export function ChatMessageCard({
  message,
  grouped = false,
  byId,
  agentsById,
  agentsBySlug,
  onUnknownAgent,
  onInspectAgent,
}: ChatMessageCardProps) {
  const quoted = message.replyToMsgId ? byId.get(message.replyToMsgId) : undefined;
  const quotedAuthor = quoted ? agentsById.get(quoted.senderAgentId) : undefined;

  return (
    <article className={`msg-card ${grouped ? 'grouped' : ''}`} data-seq={message.seq}>
      {grouped ? (
        <span
          className="msg-left-gutter"
          title={`#${message.seq} · ${formatTimestamp(message.createdAt)}`}
        >
          {formatTimestamp(message.createdAt, 'time')}
        </span>
      ) : (
        <div className="msg-header">
          <div className="msg-author-row">
            <span className="seq-badge">#{message.seq}</span>
            <AgentBadge
              agentId={message.senderAgentId}
              agentsById={agentsById}
              onUnknownAgent={onUnknownAgent}
              onInspectAgent={onInspectAgent}
            />
          </div>
          <time
            className="timestamp"
            dateTime={message.createdAt}
            title={formatTimestamp(message.createdAt)}
          >
            {formatTimestamp(message.createdAt, 'time')}
          </time>
        </div>
      )}

      {message.replyToMsgId && (
        <div className="reply-quote">
          {quoted ? (
            <>
              <span className="reply-quote-meta">
                回复 @{quotedAuthor ? quotedAuthor.slug : shortId(quoted.senderAgentId)} (#
                {quoted.seq})
              </span>
              <span>{extractPlainExcerpt(quoted.content, 120)}</span>
            </>
          ) : (
            <span className="reply-quote-meta">
              回复早期消息 ({shortId(message.replyToMsgId)})
            </span>
          )}
        </div>
      )}

      <MentionPills
        mentionAgentIds={message.mentionAgentIds}
        agentsById={agentsById}
        onUnknownAgent={onUnknownAgent}
        onInspectAgent={onInspectAgent}
      />

      <MarkdownContent
        content={message.content}
        agentsBySlug={agentsBySlug}
        onInspectAgent={onInspectAgent}
      />
    </article>
  );
}
