import { describe, it, expect } from 'vitest';
import {
  tradeOutcomes,
  realizedROI,
  realizedROIFromTrades,
  totalRealizedPnL,
  realizedPnLByMonth,
  lostDomainOutcomes,
  portfolioAtCost,
} from './realizedPnL';
import { calculateBasicFinancialMetrics } from './coreCalculations';
import type { DomainWithTags } from '../types/dashboard';
import type { TransactionWithRequiredFields } from '../types/transaction';

function domain(over: Partial<DomainWithTags> & { id: string }): DomainWithTags {
  return {
    domain_name: `${over.id}.com`,
    registrar: 'Namecheap',
    purchase_date: '2024-01-10',
    purchase_cost: 100,
    renewal_cost: 0,
    renewal_cycle: 1,
    renewal_count: 0,
    status: 'sold',
    estimated_value: 0,
    tags: [],
    ...over,
  } as DomainWithTags;
}

function sell(
  over: Partial<TransactionWithRequiredFields> & { id: string; domain_id: string; date: string }
): TransactionWithRequiredFields {
  return {
    type: 'sell',
    amount: 0,
    currency: 'USD',
    created_at: '',
    updated_at: '',
    ...over,
  } as TransactionWithRequiredFields;
}

const ASOF = new Date(2026, 8, 6);

describe('净额 <= 0 的成交不再被静默丢弃', () => {
  // 回归：这类成交（白送、平台费吃光、记了退款）是真实完成的交易，
  // profit = sellNet − costBasis 是实打实的亏损。以前四个函数一律 continue，
  // 于是 Total Revenue 认这笔、Top Performers / Realized ROI / Realized P&L
  // 都不认，亏得最狠的那笔还永远当不上 worst sale。
  const domains = [domain({ id: 'giveaway', purchase_cost: 250 })];
  const txs = [sell({ id: 's1', domain_id: 'giveaway', date: '2025-05-20', amount: 0 })];

  it('进入 tradeOutcomes，profit 是整笔成本的亏损', () => {
    const trades = tradeOutcomes(domains, txs);
    expect(trades).toHaveLength(1);
    expect(trades[0].sellNet).toBe(0);
    expect(trades[0].profit).toBe(-250);
    expect(trades[0].roi).toBeCloseTo(-100, 9);
  });

  it('拉低 realized ROI，而不是被排除在分母外', () => {
    expect(realizedROI(domains, txs)).toBeCloseTo(-100, 9);
  });

  it('整笔落在成交月，不做到账分摊（share 的分母就是 sellNet）', () => {
    const byMonth = realizedPnLByMonth(domains, txs);
    expect(byMonth.get('2025-05')).toBe(-250);
    expect([...byMonth.values()].every((v) => Number.isFinite(v))).toBe(true);
    expect(totalRealizedPnL(domains, txs, ASOF)).toBe(-250);
  });

  it('asOf 早于成交月时不计入', () => {
    expect(totalRealizedPnL(domains, txs, new Date(2025, 0, 1))).toBe(0);
  });

  it('平台费吃光毛额（净额为负）同样算一笔亏损', () => {
    const d = [domain({ id: 'eaten', purchase_cost: 50 })];
    const t = [
      sell({ id: 's2', domain_id: 'eaten', date: '2025-07-01', amount: 100, platform_fee: 140 }),
    ];
    const trades = tradeOutcomes(d, t);
    expect(trades[0].sellNet).toBe(-40);
    expect(trades[0].profit).toBe(-90);
    expect(realizedPnLByMonth(d, t).get('2025-07')).toBe(-90);
  });

  it('与 totalRevenue 口径一致——两边都认这笔成交', () => {
    // 这是这组改动要守住的不变式：Total Revenue 从来不过滤净额 <= 0 的成交，
    // Realized 那一族以前过滤，同一屏上两个数字对不上。
    const basic = calculateBasicFinancialMetrics(domains, txs);
    const trades = tradeOutcomes(domains, txs);
    expect(basic.totalRevenue).toBe(0);
    expect(trades.map((tr) => tr.sellNet).reduce((s, v) => s + v, 0)).toBe(basic.totalRevenue);
  });
});

describe('正常成交的行为没有变', () => {
  const domains = [domain({ id: 'win', purchase_cost: 100 })];
  const txs = [sell({ id: 's1', domain_id: 'win', date: '2025-06-10', amount: 1100 })];

  it('profit / roi / 按月分摊都不受影响', () => {
    const trades = tradeOutcomes(domains, txs);
    expect(trades[0].profit).toBe(1000);
    expect(trades[0].roi).toBeCloseTo(1000, 9);
    expect(realizedPnLByMonth(domains, txs).get('2025-06')).toBeCloseTo(1000, 9);
    expect(totalRealizedPnL(domains, txs, ASOF)).toBeCloseTo(1000, 9);
  });
});

describe('realizedROIFromTrades', () => {
  it('与 realizedROI 给出同一个数', () => {
    // 两者原本是同一个循环写了两遍，改成后者由前者归约，杜绝各自漂移。
    const domains = [
      domain({ id: 'a', purchase_cost: 100 }),
      domain({ id: 'b', purchase_cost: 200 }),
      domain({ id: 'free', purchase_cost: 0 }),
    ];
    const txs = [
      sell({ id: 's1', domain_id: 'a', date: '2025-02-01', amount: 300 }),
      sell({ id: 's2', domain_id: 'b', date: '2025-03-01', amount: 150 }),
      sell({ id: 's3', domain_id: 'free', date: '2025-04-01', amount: 90 }),
    ];

    const trades = tradeOutcomes(domains, txs);
    expect(realizedROIFromTrades(trades)).toBe(realizedROI(domains, txs));
    // (200 − 50 + 90) / (100 + 200 + 0)
    expect(realizedROIFromTrades(trades)).toBeCloseTo((240 / 300) * 100, 9);
  });

  it('没有任何已了结的域名时返回 null（「还不知道」），不是 0 也不是 NaN', () => {
    // 以前返回 0，首页渲染成绿色的 +0.0%，读起来像「打平」
    expect(realizedROIFromTrades([])).toBeNull();
  });
});

describe('没有 purchase_date 的域名（注册商 CSV 导入）', () => {
  it('卖出时成本照算，不是把整笔售价都记成利润', () => {
    const domains = [domain({ id: 'imp', purchase_date: null as unknown as string, purchase_cost: 2000 })];
    const txs = [sell({ id: 's1', domain_id: 'imp', date: '2025-05-20', amount: 2500 })];
    const trades = tradeOutcomes(domains, txs);
    expect(trades[0].profit).toBe(500);
    expect(trades[0].roi).toBeCloseTo(25, 9);
  });
});

// 新建域名时表单把 baseline_renewal_as_of 默认填成今天。以前 holdingCostAsOf 把
// 档案续费（renewal_count × renewal_cost）整块记在基线日——事后补录一个早已卖掉的
// 域名，基线日在成交之后，于是卖出时的成本里一次续费都没有。
describe('事后补录的已售域名', () => {
  const d = domain({
    id: 'late',
    purchase_date: '2018-01-10',
    purchase_cost: 10,
    renewal_cost: 10,
    renewal_cycle: 1,
    renewal_count: 6,
    expiry_date: '2025-01-10',
    baseline_renewal_as_of: '2026-12-07',
  });
  const txs = [sell({ id: 's1', domain_id: 'late', date: '2025-03-01', amount: 100 })];

  it('卖出时的成本包含成交前的档案续费', () => {
    const [trade] = tradeOutcomes([d], txs);
    expect(trade.costBasisAtSale).toBe(70);
    expect(trade.profit).toBe(30);
  });

  it('没有到期日时按购入日往后推，同样不漏', () => {
    const [trade] = tradeOutcomes([{ ...d, expiry_date: null } as DomainWithTags], txs);
    expect(trade.costBasisAtSale).toBe(70);
  });
});

// 放弃 / 过期失效的域名是已实现亏损。以前 Realized P&L 只认 sell 交易：
// 买 20 个各 $100、卖 1 个 $1,000、放弃 19 个，首页写着 +$900 / ROI +900%，
// 实际是亏了 $1,000。
describe('失效域名计入已实现亏损', () => {
  const NOW = new Date(2026, 11, 7);
  const sold = domain({ id: 'win', purchase_cost: 100, purchase_date: '2024-01-10' });
  const dropped = Array.from({ length: 19 }, (_, i) =>
    domain({
      id: `drop${i}`,
      purchase_cost: 100,
      purchase_date: '2024-01-10',
      status: 'expired',
      expiry_date: '2025-01-10',
    })
  );
  const domains = [sold, ...dropped];
  const txs = [sell({ id: 's1', domain_id: 'win', date: '2025-05-20', amount: 1000 })];

  it('累计已实现盈亏 = 成交利润 − 失效成本', () => {
    expect(totalRealizedPnL(domains, txs, NOW)).toBe(900 - 1900);
  });

  it('已实现 ROI 的分母含失效域名的成本', () => {
    // (900 − 1900) / (100 + 1900)
    expect(realizedROI(domains, txs)).toBeCloseTo(-50, 6);
  });

  it('亏损落在失效月（到期日所在月）', () => {
    const byMonth = realizedPnLByMonth(domains, txs);
    expect(byMonth.get('2025-01')).toBe(-1900);
    expect(byMonth.get('2025-05')).toBe(900);
  });

  it('失效之前的时点不计这笔亏损', () => {
    expect(totalRealizedPnL(domains, txs, new Date(2024, 11, 31))).toBe(0);
  });

  it('只有失效、没有成交时 ROI 是 −100%，不是 null', () => {
    expect(realizedROI(dropped, [])).toBeCloseTo(-100, 6);
  });

  it('有过 sell 交易的域名不再重复记亏（成本已在成交里扣过）', () => {
    const relapsed = domain({ id: 'win', purchase_cost: 100, status: 'expired', expiry_date: '2025-06-01' });
    expect(lostDomainOutcomes([relapsed], txs, NOW)).toHaveLength(0);
  });

  it('持有中、未过宽限期的不算失效', () => {
    const held = domain({ id: 'h', status: 'active', expiry_date: '2027-01-10' });
    expect(lostDomainOutcomes([held], [], NOW)).toHaveLength(0);
  });
});

describe('过期未续但没标记失效的域名', () => {
  // 到期日可能只是没更新（在注册商那边续了没回来改）。只有用户标成 expired
  // 才算放弃；在那之前它照常算持有成本，不计入亏损。
  const lapsed = domain({ id: 'gone', status: 'active', purchase_cost: 300, expiry_date: '2023-05-01' });
  const held = domain({ id: 'h', status: 'active', purchase_cost: 50, expiry_date: '2099-01-01' });

  it('仍算持有成本', () => {
    expect(portfolioAtCost([lapsed, held], [])).toBe(350);
  });

  it('不计入已实现亏损', () => {
    expect(lostDomainOutcomes([lapsed], [])).toHaveLength(0);
    expect(totalRealizedPnL([lapsed], [])).toBe(0);
  });

  it('标成 expired 之后才计亏，并退出持有成本', () => {
    const marked = { ...lapsed, status: 'expired' } as DomainWithTags;
    expect(lostDomainOutcomes([marked], [])).toHaveLength(1);
    expect(portfolioAtCost([marked, held], [])).toBe(50);
  });
});
