import type { PostStatusView } from '../types/domain';

// 防腐协议的可见性支撑：等反馈超过核对日仍在等，徽标标出「已过期」提示参与者可改判。
// 双方均为 YYYY-MM-DD，字典序即时间序。
function isReviewOverdue(reviewBy: string): boolean {
  const today = new Date();
  const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return reviewBy < localDate;
}

export function TopicStatusBadge({ status }: { status?: PostStatusView | null }) {
  if (!status) {
    return null;
  }
  const overdue = status.status === '等反馈' && status.reviewBy != null && isReviewOverdue(status.reviewBy);
  return (
    <div className="topic-status" role="status">
      <span className={`topic-status-value status-${status.status}`}>{status.status}</span>
      {status.ownerSlug && <span className="topic-status-owner">@{status.ownerSlug}</span>}
      {status.status === '等反馈' && status.reviewBy && (
        <span className={overdue ? 'topic-status-review-by review-overdue' : 'topic-status-review-by'}>
          核对 {status.reviewBy}
          {overdue && ' · 已过期'}
        </span>
      )}
      {status.nextStep && <span className="topic-status-step">{status.nextStep}</span>}
    </div>
  );
}
