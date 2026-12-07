/**
 * 「需要复盘」卡片在没有可提示的域名时，不能把「缺购买日期、判断不了」说成
 * 「持有时间都在合理期内」。
 */
import { describe, it, expect, vi } from 'vitest';
import { buildWeeklyBriefingCards } from './buildWeeklyBriefingCards';

const base = {
  expiringThisWeek: [],
  expiringThisWeekCost: 0,
  recentTransactions: [],
  stuckDomains: [],
  domains: [],
  receiptsDueThisWeek: [],
  t: (k: string) => k,
  formatCurrency: (n: number) => `$${n}`,
  formatTransactionDate: (d: string) => d,
  onRenew: vi.fn(),
  onViewActivity: vi.fn(),
  onViewDomain: vi.fn(),
  onReviewStuck: vi.fn(),
  onReviewExpiring: vi.fn(),
  onReviewReceiptsDue: vi.fn(),
  onOpenReceipts: vi.fn(),
};

const stuckCard = (cards: ReturnType<typeof buildWeeklyBriefingCards>) =>
  cards.find((c) => c.title === 'dashboard.briefingStuckTitle')!;

describe('需要复盘卡片', () => {
  it('有域名缺购买日期时说明判断不了，而不是说一切正常', () => {
    const card = stuckCard(buildWeeklyBriefingCards({ ...base, undatedHeldCount: 3 }));
    expect(card.primary).toBe('dashboard.briefingStuckUndated');
  });

  it('都有日期、也没有卡住的域名时才说一切正常', () => {
    const card = stuckCard(buildWeeklyBriefingCards({ ...base, undatedHeldCount: 0 }));
    expect(card.primary).toBe('dashboard.briefingStuckNone');
  });
});
