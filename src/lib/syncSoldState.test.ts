import { describe, it, expect } from 'vitest';
import { syncSoldState } from './syncSoldState';
import type { DomainWithTags, TransactionWithRequiredFields } from '../types/dashboard';

const dom = (id: string, status = 'active') =>
  ({ id, domain_name: `${id}.com`, status, tags: [] }) as unknown as DomainWithTags;
const sellTx = (id: string, domain_id: string, date: string, amount: number, over = {}) =>
  ({ id, domain_id, type: 'sell', date, amount, platform_fee: 0, currency: 'USD', ...over }) as unknown as TransactionWithRequiredFields;

describe('syncSoldState', () => {
  it('出售改挂到另一个域名：原域名回到持有中，新域名标成已售', () => {
    const domains = [dom('wrong', 'sold'), dom('right')];
    const txs = [sellTx('s1', 'right', '2026-05-01', 900)];
    const out = syncSoldState(domains, txs, ['wrong', 'right']);
    expect(out.find((d) => d.id === 'wrong')!.status).toBe('active');
    expect(out.find((d) => d.id === 'wrong')!.sale_price).toBeNull();
    expect(out.find((d) => d.id === 'right')!.status).toBe('sold');
    expect(out.find((d) => d.id === 'right')!.sale_price).toBe(900);
  });

  it('还有另一笔出售时不会被改回持有中，成交字段取最近一笔', () => {
    const txs = [sellTx('a', 'd', '2025-01-01', 100), sellTx('b', 'd', '2026-01-01', 300)];
    const [d] = syncSoldState([dom('d', 'sold')], txs, ['d']);
    expect(d.status).toBe('sold');
    expect(d.sale_price).toBe(300);
  });

  it('取消的分期不算有效出售', () => {
    const txs = [sellTx('a', 'd', '2026-01-01', 1200, { payment_plan: 'installment', installment_status: 'cancelled' })];
    expect(syncSoldState([dom('d', 'sold')], txs, ['d'])[0].status).toBe('active');
  });

  it('没有出售、本来也不是已售的域名不动', () => {
    expect(syncSoldState([dom('d', 'for_sale')], [], ['d'])[0].status).toBe('for_sale');
  });

  it('不在名单里的域名原样返回', () => {
    const d = dom('x', 'sold');
    expect(syncSoldState([d], [], ['other'])[0]).toBe(d);
  });
});
