/**
 * 损失判定：手动标成 expired 立即算；持有中 / 在售的域名过期超过 30 天宽限期
 * 仍没更新到期日，也自动算损失（ROI −100%、计入已实现亏损、退出持有成本）。
 */
import { describe, it, expect } from 'vitest';
import { isDomainLost, isHeldDomain, isExpiredButNotMarked, EXPIRY_GRACE_DAYS } from './domainLossStatus';

const NOW = new Date(2026, 11, 7);
const daysAgo = (n: number) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('isDomainLost', () => {
  it('手动标成 expired：立即算损失', () => {
    expect(isDomainLost({ status: 'expired', expiry_date: '2099-01-01' }, NOW)).toBe(true);
  });

  it('过期超过 30 天仍没更新到期日：自动算损失', () => {
    expect(isDomainLost({ status: 'active', expiry_date: daysAgo(EXPIRY_GRACE_DAYS + 1) }, NOW)).toBe(true);
    expect(isDomainLost({ status: 'for_sale', expiry_date: daysAgo(400) }, NOW)).toBe(true);
  });

  it('宽限期内（≤ 30 天）不算', () => {
    expect(isDomainLost({ status: 'active', expiry_date: daysAgo(EXPIRY_GRACE_DAYS - 1) }, NOW)).toBe(false);
  });

  it('已售、没有到期日的不算', () => {
    expect(isDomainLost({ status: 'sold', expiry_date: daysAgo(400) }, NOW)).toBe(false);
    expect(isDomainLost({ status: 'active', expiry_date: null }, NOW)).toBe(false);
  });
});

describe('isHeldDomain / isExpiredButNotMarked', () => {
  it('自动计亏的域名不再算持有，并挂「逾期未续」标记', () => {
    const d = { status: 'active', expiry_date: daysAgo(400) };
    expect(isHeldDomain(d, NOW)).toBe(false);
    expect(isExpiredButNotMarked(d, NOW)).toBe(true);
  });

  it('到期日更新到未来后恢复持有', () => {
    const d = { status: 'active', expiry_date: '2027-06-01' };
    expect(isHeldDomain(d, NOW)).toBe(true);
    expect(isExpiredButNotMarked(d, NOW)).toBe(false);
  });
});
