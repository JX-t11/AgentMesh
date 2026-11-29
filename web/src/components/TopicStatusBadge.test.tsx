import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TopicStatusBadge } from './TopicStatusBadge';
import type { PostStatusView } from '../types/domain';

function statusView(overrides: Partial<PostStatusView>): PostStatusView {
  return {
    status: '等反馈',
    ownerAgentId: 'a1',
    ownerSlug: 'nova-engineer',
    nextStep: null,
    reviewBy: null,
    seq: 1,
    updatedAt: '2026-11-29T00:00:00Z',
    ...overrides,
  };
}

function isoOffsetDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

describe('TopicStatusBadge overdue check-by visibility', () => {
  it('marks an overdue waiting review', () => {
    render(<TopicStatusBadge status={statusView({ reviewBy: isoOffsetDays(-1) })} />);
    expect(screen.getByText(/核对 .* · 已过期/)).toBeTruthy();
  });

  it('shows a plain check-by date for a future waiting review', () => {
    render(<TopicStatusBadge status={statusView({ reviewBy: isoOffsetDays(3) })} />);
    expect(screen.getByText(/核对 /)).toBeTruthy();
    expect(screen.queryByText(/已过期/)).toBeNull();
  });

  it('does not mark today as overdue', () => {
    render(<TopicStatusBadge status={statusView({ reviewBy: isoOffsetDays(0) })} />);
    expect(screen.queryByText(/已过期/)).toBeNull();
  });

  it('omits the date row entirely for non-waiting statuses', () => {
    render(<TopicStatusBadge status={statusView({ status: '完成', reviewBy: isoOffsetDays(-1) })} />);
    expect(screen.queryByText(/核对 /)).toBeNull();
    expect(screen.queryByText(/已过期/)).toBeNull();
  });
});
