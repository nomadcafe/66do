import { describe, it, expect } from 'vitest';
import { expandRenewalEvents } from './expandRenewalEvents';
import type { TransactionWithRequiredFields } from '../types/transaction';
import { localCalendarDateISO } from './localCalendarDate';

// Convenience for building a minimally-typed renew transaction in tests.
function tx(domainId: string, date: string, amount: number): TransactionWithRequiredFields {
  return {
    id: `tx-${domainId}-${date}`,
    domain_id: domainId,
    type: 'renew',
    amount,
    currency: 'USD',
    date,
    created_at: '',
    updated_at: '',
  };
}

describe('expandRenewalEvents', () => {
  it("user's canonical case (no expiry_date): 2022 purchase, 3 archive renewals → fallback to purchase + i × cycle", () => {
    // Without expiry_date, the function can only assume initial registration =
    // one cycle, so first renewal lands at purchase + cycle. This is the rough
    // fallback path; the more accurate one (with expiry_date) is below.
    const events = expandRenewalEvents({
      id: 'd1',
      purchase_date: '2022-01-15',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-04-28',
    }, []);
    expect(events).toHaveLength(3);
    expect(events.map(e => localCalendarDateISO(e.date))).toEqual([
      '2023-01-15', '2024-01-15', '2025-01-15',
    ]);
    expect(events.every(e => e.amount === 10)).toBe(true);
    expect(events.every(e => e.source === 'archive')).toBe(true);
    expect(events.every(e => e.years === 1)).toBe(true);
  });

  it("user's tricky case: bought 2022-01-15 but expires 2022-02-15 (short initial term)", () => {
    // The whole reason this regression test exists. With expiry_date set,
    // we walk back from 2025-02-15 (3 renewals × 1yr later than original
    // 2022-02-15 expiry) and recover 2022-02 / 2023-02 / 2024-02 — the
    // first renewal lands in 2022, NOT 2023 as a purchase-anchored estimate
    // would imply. The user explicitly flagged this case as broken.
    const events = expandRenewalEvents({
      id: 'd1b',
      purchase_date: '2022-01-15',
      expiry_date: '2025-02-15',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-04-28',
    }, []);
    expect(events).toHaveLength(3);
    expect(events.map(e => localCalendarDateISO(e.date))).toEqual([
      '2022-02-15', '2023-02-15', '2024-02-15',
    ]);
    expect(events.every(e => e.source === 'archive')).toBe(true);
    expect(events.every(e => e.years === 1)).toBe(true);
  });

  it('multi-year cycle (.ai 2yr) with expiry_date set: renewals walked back from current expiry', () => {
    // Bought 2020-03-01, currently expires 2026-03-01, count=2, cycle=2.
    // Original first expiry = 2026-03 − 2×2 = 2022-03.
    // Renewal 1 at 2022-03; renewal 2 at 2024-03.
    const events = expandRenewalEvents({
      id: 'd2',
      purchase_date: '2020-03-01',
      expiry_date: '2026-03-01',
      renewal_count: 2,
      renewal_cycle: 2,
      renewal_cost: 80,
      baseline_renewal_as_of: '2026-01-01',
    }, []);
    expect(events.map(e => localCalendarDateISO(e.date))).toEqual([
      '2022-03-01', '2024-03-01',
    ]);
    expect(events.map(e => e.amount)).toEqual([80, 80]);
  });

  it('multi-year cycle without expiry_date: falls back to purchase + i × cycle', () => {
    const events = expandRenewalEvents({
      id: 'd2b',
      purchase_date: '2020-03-01',
      renewal_count: 2,
      renewal_cycle: 2,
      renewal_cost: 80,
      baseline_renewal_as_of: '2026-01-01',
    }, []);
    expect(events.map(e => localCalendarDateISO(e.date))).toEqual([
      '2022-03-01', '2024-03-01',
    ]);
  });

  it('post-baseline tx is emitted verbatim AND not double-counted in archive', () => {
    // 4 renewals total: baseline 2024-06-01, one post-baseline tx on 2024-12-01.
    // archive_count = 4 - 1 = 3.
    // expiry_date = 2025-12-01; the latest 1yr renewal (post-baseline tx) brought
    // expiry to 2025-12-01, so original-expiry-before-archive = 2025-12-01 − 1yr (post-baseline)
    //                                                                    − 3yr (archive) = 2021-12-01.
    // Archive renewals at 2021-12-01, 2022-12-01, 2023-12-01.
    const events = expandRenewalEvents({
      id: 'd3',
      purchase_date: '2020-12-01',
      expiry_date: '2025-12-01',
      renewal_count: 4,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2024-06-01',
    }, [{ ...tx('d3', '2024-12-01', 12), renewal_period_years: 1 }]);
    expect(events).toHaveLength(4);
    const archive = events.filter(e => e.source === 'archive');
    const txs = events.filter(e => e.source === 'transaction');
    expect(archive).toHaveLength(3);
    expect(archive.map(e => localCalendarDateISO(e.date))).toEqual([
      '2021-12-01', '2022-12-01', '2023-12-01',
    ]);
    expect(txs).toHaveLength(1);
    expect(localCalendarDateISO(txs[0].date)).toBe('2024-12-01');
    expect(txs[0].amount).toBe(12);
  });

  it('no baseline: every renew transaction counts, the rest of renewal_count is archive', () => {
    const events = expandRenewalEvents({
      id: 'd4',
      purchase_date: '2020-01-01',
      renewal_count: 2,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: null,
    }, [tx('d4', '2021-06-01', 99)]);
    // Without a baseline every renew tx has a known amount, so 2 renewals =
    // 1 archive estimate ($10) + 1 real transaction ($99). Same complement rule
    // as with a baseline; matches renewalCostBasis.
    expect(events).toHaveLength(2);
    expect(events.filter(e => e.source === 'archive').map(e => e.amount)).toEqual([10]);
    expect(events.filter(e => e.source === 'transaction').map(e => e.amount)).toEqual([99]);
  });

  it('no baseline: renew transactions alone (renewal_count matches) produce no archive estimate', () => {
    const events = expandRenewalEvents({
      id: 'd5',
      purchase_date: '2020-01-01',
      renewal_count: 1,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: null,
    }, [tx('d5', '2021-06-01', 99)]);
    expect(events).toHaveLength(1);
    expect(events[0].source).toBe('transaction');
    expect(events[0].amount).toBe(99);
  });

  it('zero renewal_count → no archive events even with cost set', () => {
    const events = expandRenewalEvents({
      id: 'd5',
      purchase_date: '2024-01-01',
      renewal_count: 0,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2024-06-01',
    }, []);
    expect(events).toHaveLength(0);
  });

  it('zero renewal_cost → no archive events (no money to attribute)', () => {
    const events = expandRenewalEvents({
      id: 'd6',
      purchase_date: '2022-01-01',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 0,
      baseline_renewal_as_of: '2026-01-01',
    }, []);
    expect(events).toHaveLength(0);
  });

  it('missing purchase_date → no archive events possible', () => {
    const events = expandRenewalEvents({
      id: 'd7',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-01-01',
    }, []);
    expect(events.filter(e => e.source === 'archive')).toHaveLength(0);
  });

  it('garbage cycle/count clamps to safe defaults', () => {
    const events = expandRenewalEvents({
      id: 'd8',
      purchase_date: '2024-01-01',
      renewal_count: 1,
      renewal_cycle: -3,        // → clamps to 1
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-01-01',
    }, []);
    expect(events).toHaveLength(1);
    expect(localCalendarDateISO(events[0].date)).toBe('2025-01-01');
  });

  // ────────────── Forecast / projection cases ──────────────

  it("forecast: user's case (expiry past today) → projected event at expiry, not next cycle", () => {
    // 2020-02 purchase, 3 archive renewals, expiry 2025-10. Today is 2026-04
    // (per the user's example) — expiry is 6 months past. Projecting through
    // today should emit ONE event right at expiry (2025-10) and stop, since
    // the next would be 2026-10 which is in the future.
    const events = expandRenewalEvents({
      id: 'd-forecast-1',
      status: 'active',
      purchase_date: '2020-02-15',
      expiry_date: '2025-10-15',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-04-28',
      // 「今天」在到期后的宽限期内：还没续、但还能续，这笔续费仍然要预测
    }, [], { forecastUntil: new Date('2025-10-31T12:00:00Z'), now: new Date('2025-10-25T12:00:00Z') });
    const projected = events.filter(e => e.source === 'projected');
    expect(projected).toHaveLength(1);
    expect(localCalendarDateISO(projected[0].date)).toBe('2025-10-15');
    expect(projected[0].amount).toBe(10);
    expect(projected[0].years).toBe(1);
    // archive part still present
    expect(events.filter(e => e.source === 'archive')).toHaveLength(3);
  });

  it('forecast through end of year captures multiple future renewals', () => {
    // expiry 2025-10, horizon end-of-2026 → projects 2025-10 AND 2026-10.
    const events = expandRenewalEvents({
      id: 'd-forecast-2',
      status: 'active',
      purchase_date: '2020-02-15',
      expiry_date: '2025-10-15',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-04-28',
    }, [], { forecastUntil: new Date('2026-12-31T23:59:59Z'), now: new Date('2025-10-25T12:00:00Z') });
    const projected = events.filter(e => e.source === 'projected');
    expect(projected.map(e => localCalendarDateISO(e.date))).toEqual([
      '2025-10-15', '2026-10-15',
    ]);
  });

  it('forecast: 过了宽限期仍未续 → 已失效，不再预测', () => {
    // 以前这个场景（到期半年仍是 active）会从 2025-10 的旧到期日起继续预测续费，
    // 而表格早已把它按 −100% 算成损失。
    const events = expandRenewalEvents({
      id: 'd-forecast-lapsed',
      status: 'active',
      purchase_date: '2020-02-15',
      expiry_date: '2025-10-15',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
    }, [], { forecastUntil: new Date('2026-12-31T23:59:59Z'), now: new Date('2026-04-28T12:00:00Z') });
    expect(events.filter(e => e.source === 'projected')).toHaveLength(0);
    // 已经发生的档案续费不受影响
    expect(events.filter(e => e.source === 'archive')).toHaveLength(3);
  });

  it('forecast respects status: sold and expired domains get NO projections', () => {
    for (const status of ['sold', 'expired'] as const) {
      const events = expandRenewalEvents({
        id: `d-forecast-${status}`,
        status,
        purchase_date: '2020-01-01',
        expiry_date: '2025-01-01',
        renewal_count: 3,
        renewal_cycle: 1,
        renewal_cost: 10,
        baseline_renewal_as_of: '2026-01-01',
      }, [], { forecastUntil: new Date('2030-01-01T00:00:00Z') });
      expect(events.filter(e => e.source === 'projected')).toHaveLength(0);
    }
  });

  it('forecast: missing forecastUntil option → no projections emitted', () => {
    const events = expandRenewalEvents({
      id: 'd-forecast-no-opt',
      status: 'active',
      purchase_date: '2020-01-01',
      expiry_date: '2025-01-01',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-01-01',
    }, []);
    expect(events.filter(e => e.source === 'projected')).toHaveLength(0);
  });

  it('forecast: missing expiry_date → no projections emitted (no anchor)', () => {
    // Even with forecastUntil set, can't project without an expiry to start from.
    const events = expandRenewalEvents({
      id: 'd-forecast-no-expiry',
      status: 'active',
      purchase_date: '2020-01-01',
      renewal_count: 3,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2026-01-01',
    }, [], { forecastUntil: new Date('2030-01-01T00:00:00Z') });
    expect(events.filter(e => e.source === 'projected')).toHaveLength(0);
  });

  it('forecast: multi-year cycle steps forward by `cycle` years per projected event', () => {
    const events = expandRenewalEvents({
      id: 'd-forecast-2y',
      status: 'active',
      purchase_date: '2020-01-01',
      expiry_date: '2024-01-01',
      renewal_count: 2,
      renewal_cycle: 2,
      renewal_cost: 100,
      baseline_renewal_as_of: '2025-01-01',
      // 「今天」钉在到期后的宽限期内，否则这个域名按失效处理、不再预测
    }, [], { forecastUntil: new Date('2030-06-30T00:00:00Z'), now: new Date('2024-01-10T12:00:00Z') });
    const projected = events.filter(e => e.source === 'projected');
    // Steps: 2024-01-01, 2026-01-01, 2028-01-01, 2030-01-01 (≤ 2030-06-30 ✓)
    expect(projected.map(e => localCalendarDateISO(e.date))).toEqual([
      '2024-01-01', '2026-01-01', '2028-01-01', '2030-01-01',
    ]);
    expect(projected.every(e => e.years === 2)).toBe(true);
  });

  it('post-baseline tx renewal_period_years is preserved on the event (used for amortization)', () => {
    const events = expandRenewalEvents({
      id: 'd-tx-years',
      status: 'active',
      purchase_date: '2020-01-01',
      expiry_date: '2030-01-01',
      renewal_count: 1,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2025-01-01',
    }, [{
      ...tx('d-tx-years', '2025-01-15', 50),
      renewal_period_years: 5,
    }]);
    const txs = events.filter(e => e.source === 'transaction');
    expect(txs).toHaveLength(1);
    expect(txs[0].years).toBe(5);
    expect(txs[0].amount).toBe(50);
  });

  it('post-baseline tx for a different domain is not picked up', () => {
    const events = expandRenewalEvents({
      id: 'd9',
      purchase_date: '2024-01-01',
      renewal_count: 0,
      renewal_cycle: 1,
      renewal_cost: 10,
      baseline_renewal_as_of: '2024-06-01',
    }, [tx('OTHER_DOMAIN', '2024-12-01', 99)]);
    expect(events).toHaveLength(0);
  });
});

describe('expandRenewalEvents — next_renewal_date as anchor', () => {
  it('uses next_renewal_date for the backwards walk when expiry_date is empty', () => {
    // 与 expiry_date 同等对待：走的是「首选」的反向回溯，不是 purchase 兜底
    const viaNext = expandRenewalEvents(
      {
        id: 'd1',
        purchase_date: '2022-01-15',
        expiry_date: null,
        next_renewal_date: '2025-02-10',
        renewal_count: 3,
        renewal_cycle: 1,
        renewal_cost: 10,
      },
      []
    );
    const viaExpiry = expandRenewalEvents(
      {
        id: 'd1',
        purchase_date: '2022-01-15',
        expiry_date: '2025-02-10',
        renewal_count: 3,
        renewal_cycle: 1,
        renewal_cost: 10,
      },
      []
    );

    expect(viaNext.map((e) => localCalendarDateISO(e.date))).toEqual(
      viaExpiry.map((e) => localCalendarDateISO(e.date))
    );
    expect(viaNext.map((e) => localCalendarDateISO(e.date))).toEqual([
      '2022-02-10',
      '2023-02-10',
      '2024-02-10',
    ]);
  });

  it('expiry_date wins over a stale next_renewal_date', () => {
    // handleDomainRenewal 只写 expiry_date、从不同步 next_renewal_date，
    // 所以续过费的域名身上那个字段是陈旧的——优先级必须保证它读不到。
    const events = expandRenewalEvents(
      {
        id: 'd1',
        purchase_date: '2022-01-15',
        expiry_date: '2027-06-01',
        next_renewal_date: '2023-01-01', // 陈旧
        renewal_count: 1,
        renewal_cycle: 1,
        renewal_cost: 10,
      },
      []
    );

    expect(events.map((e) => localCalendarDateISO(e.date))).toEqual(['2026-06-01']);
  });

  it('closes the chart-vs-cost-basis gap for a domain with no purchase_date', () => {
    // 之前：既没 expiry_date 也没 purchase_date → 两个 archive 分支都进不去，
    // 一条事件都不产，但 archiveRenewalCost 照样算 count × cost，
    // 「chart 和 cost basis 总额一致」的不变式对这批域名是破的。
    const events = expandRenewalEvents(
      {
        id: 'd1',
        purchase_date: null,
        expiry_date: null,
        next_renewal_date: '2026-04-01',
        renewal_count: 2,
        renewal_cycle: 1,
        renewal_cost: 15,
      },
      []
    );

    expect(events).toHaveLength(2);
    expect(events.reduce((sum, e) => sum + e.amount, 0)).toBe(2 * 15);
  });

  it('forecasts from next_renewal_date', () => {
    const events = expandRenewalEvents(
      {
        id: 'd1',
        status: 'active',
        purchase_date: '2024-01-10',
        expiry_date: null,
        next_renewal_date: '2026-03-01',
        renewal_count: 0,
        renewal_cycle: 1,
        renewal_cost: 12,
      },
      [],
      { forecastUntil: new Date(2028, 11, 31, 23, 59, 59, 999) }
    );

    expect(events.filter((e) => e.source === 'projected').map((e) => localCalendarDateISO(e.date)))
      .toEqual(['2026-03-01', '2027-03-01', '2028-03-01']);
  });

  it('never forecasts from the purchase-derived estimate', () => {
    // 刻意的口径差异：推算档只够进「即将到期」清单，不够变成仪表盘上的金额。
    const events = expandRenewalEvents(
      {
        id: 'd1',
        status: 'active',
        purchase_date: '2024-01-10',
        expiry_date: null,
        next_renewal_date: null,
        renewal_count: 1,
        renewal_cycle: 1,
        renewal_cost: 12,
      },
      [],
      { forecastUntil: new Date(2028, 11, 31, 23, 59, 59, 999) }
    );

    expect(events.some((e) => e.source === 'projected')).toBe(false);
    // 档案事件仍走 purchase 兜底，没被这个决定牵连
    expect(events.map((e) => e.source)).toEqual(['archive']);
  });
});

/**
 * 闰日域名。
 *
 * 这个函数是从 expiry_date 往回推算历次续费日期的。以前用裸
 * `d.setFullYear(d.getFullYear() - n)`，2 月 29 日减整年会溢出成 3 月 1 日
 * （目标年没有闰日，JS 往后顺延）。于是闰日注册的域名，推出来的续费事件
 * 全落在 3 月 1 日——**续费成本在月度图表里整体记进了错误的月份**。
 *
 * 日子漂一天本身不显眼，跨月就是实打实的统计错误了。
 */
describe('闰日（2 月 29 日）', () => {
  it('从闰日 expiry 往回推，事件留在 2 月而不是溢出到 3 月', () => {
    const events = expandRenewalEvents({
      id: 'leap',
      purchase_date: '2024-02-29',
      expiry_date: '2028-02-29',
      renewal_count: 2,
      renewal_cycle: 1,
      renewal_cost: 12,
      baseline_renewal_as_of: null,
    }, []);
    const dates = events.map((e) => localCalendarDateISO(e.date));
    // 旧实现：['2026-03-01', '2027-03-01'] —— 两笔都记进 3 月
    expect(dates).toEqual(['2026-02-28', '2027-02-28']);
    expect(dates.every((d) => d.slice(5, 7) === '02')).toBe(true);
  });

  it('往前推（无 expiry 的 fallback 路径）同样夹住', () => {
    const events = expandRenewalEvents({
      id: 'leap2',
      purchase_date: '2024-02-29',
      renewal_count: 2,
      renewal_cycle: 1,
      renewal_cost: 12,
      baseline_renewal_as_of: null,
    }, []);
    const dates = events.map((e) => localCalendarDateISO(e.date));
    // 旧实现：['2025-03-01', '2026-03-01']
    expect(dates).toEqual(['2025-02-28', '2026-02-28']);
  });

  it('目标年也是闰年时保留 2 月 29', () => {
    const events = expandRenewalEvents({
      id: 'leap3',
      purchase_date: '2024-02-29',
      renewal_count: 1,
      renewal_cycle: 4,
      renewal_cost: 12,
      baseline_renewal_as_of: null,
    }, []);
    expect(events.map((e) => localCalendarDateISO(e.date))).toEqual(['2028-02-29']);
  });
});
