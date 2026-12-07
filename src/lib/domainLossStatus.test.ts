import { describe, it, expect } from 'vitest';
import { isDomainLost, isHeldDomain, isExpiredButNotMarked } from './domainLossStatus';

const NOW = new Date(2026, 11, 7);

describe('domainLossStatus', () => {
  it('只有手动标成 expired 才算损失', () => {
    expect(isDomainLost({ status: 'expired' })).toBe(true);
    expect(isDomainLost({ status: 'active' })).toBe(false);
    expect(isDomainLost({ status: 'sold' })).toBe(false);
  });

  it('过期很久但仍是 active：不算损失、仍算持有，挂「逾期未续」', () => {
    const d = { status: 'active', expiry_date: '2023-05-01' };
    expect(isDomainLost(d)).toBe(false);
    expect(isHeldDomain(d)).toBe(true);
    expect(isExpiredButNotMarked(d, NOW)).toBe(true);
  });

  it('宽限期内不挂标记', () => {
    expect(isExpiredButNotMarked({ status: 'active', expiry_date: '2026-11-20' }, NOW)).toBe(false);
  });

  it('已售 / 已失效 / 没有到期日的不挂标记', () => {
    expect(isExpiredButNotMarked({ status: 'sold', expiry_date: '2023-05-01' }, NOW)).toBe(false);
    expect(isExpiredButNotMarked({ status: 'expired', expiry_date: '2023-05-01' }, NOW)).toBe(false);
    expect(isExpiredButNotMarked({ status: 'active', expiry_date: null }, NOW)).toBe(false);
  });
});
