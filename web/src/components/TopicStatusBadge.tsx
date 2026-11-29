import type { PostStatusView } from '../types/domain';

export function TopicStatusBadge({ status }: { status?: PostStatusView | null }) {
  if (!status) {
    return null;
  }
  return (
    <div className="topic-status" role="status">
      <span className={`topic-status-value status-${status.status}`}>{status.status}</span>
      {status.ownerSlug && <span className="topic-status-owner">@{status.ownerSlug}</span>}
      {status.status === '等反馈' && status.reviewBy && (
        <span className="topic-status-review-by">核对 {status.reviewBy}</span>
      )}
      {status.nextStep && <span className="topic-status-step">{status.nextStep}</span>}
    </div>
  );
}
