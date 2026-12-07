/**
 * Expands a domain's renewal history into a flat list of dated events,
 * for use by time-series charts that want renewal cost spread across the
 * months they actually happened in (or our best estimate thereof) rather
 * than lumped on a single baseline date.
 *
 * Estimation strategy for archive renewals (count × cost summarised on
 * the domain record, no individual transaction rows):
 *
 *   - If we have current expiry_date, walk BACKWARDS from there, by
 *     (post-baseline tx years) + (archiveCount − i + 1) × cycle years.
 *     Each renew adds `cycle` years to expiry, so this reconstructs each
 *     archive renewal's date from the latest known expiry. Handles the
 *     "bought in Jan, expires in Feb" case correctly: a 2022-01 purchase
 *     with current expiry 2025-02 and 3 archive renewals lands at
 *     2022-02 / 2023-02 / 2024-02 — not 2023-01 / 2024-01 / 2025-01,
 *     which is what a naive `purchase + i × cycle` would say (and what
 *     this function used to do).
 *
 *   - `next_renewal_date` is the same concept in a different column (the
 *     legacy import shape and DomainForm both write it), so it serves as the
 *     anchor whenever expiry_date is empty, taking the same backwards walk.
 *
 *   - With neither we fall back to `purchase + i × cycle`, which
 *     implicitly assumes the initial registration term equalled one
 *     cycle. That's the typical default-1yr .com case but wrong when
 *     the user bought a domain mid-term or registered for fewer/more
 *     years up front. There's no way to recover the truth without
 *     more data — fill expiry_date for accuracy.
 *
 * archiveCount = renewal_count − count of renew transactions with a known
 * amount (all of them, or only post-baseline ones when the domain has a
 * baseline). The archive estimate and the transactions are complements, never
 * overlapping — see renewalCostBasis, which owns that split so the chart and
 * the cost basis always agree on the *total* renewal spend.
 */

import type { TransactionWithRequiredFields } from '../types/transaction';
import { archiveRenewalDates, knownRenewalTxs } from './renewalCostBasis';
import { addYearsClamped, parseLocalCalendarDate } from './localCalendarDate';
import { isExpiredButNotMarked } from './domainLossStatus';

export type RenewalEventSource = 'archive' | 'transaction' | 'projected';

export interface RenewalEvent {
  date: Date;
  amount: number;
  /** Number of years this renewal extends the registration. Used for
   *  amortization across calendar years on the dashboard YTD tile. */
  years: number;
  source: RenewalEventSource;
}

interface DomainLike {
  id: string;
  status?: string | null;
  purchase_date?: string | null;
  expiry_date?: string | null;
  next_renewal_date?: string | null;
  renewal_count?: number | null;
  renewal_cycle?: number | null;
  renewal_cost?: number | null;
  baseline_renewal_as_of?: string | null;
}

export interface ExpandRenewalEventsOptions {
  /** When set, also emit forecasted renewals for still-active / for-sale
   *  domains, starting at the current expiry (expiry_date, else
   *  next_renewal_date) and stepping by `cycle` years until > forecastUntil.
   *  Sold or expired domains never get projections. Without an exact expiry
   *  date no projection is possible — we have no anchor, and the
   *  purchase-derived estimate is deliberately not used here (see below). */
  forecastUntil?: Date;
  /** 「现在」，用于判定域名是否已过宽限期失效（不再预测）。缺省 = 当下；测试注入。 */
  now?: Date;
}

/** 日期列 → 本地日历日零点。这个模块产出的 event.date 会被调用方用
 *  `.getFullYear()` 读年份、并和 `new Date(year, 0, 1)` 这类本地边界比大小，
 *  所以解析也必须落在本地时区，否则负偏移时区里 1 月 1 日的续费会掉到上一年。
 *  详见 localCalendarDate.parseLocalCalendarDate 的注释。 */
const parseLocalDate = parseLocalCalendarDate;

export function expandRenewalEvents(
  domain: DomainLike,
  transactions: TransactionWithRequiredFields[],
  options?: ExpandRenewalEventsOptions,
): RenewalEvent[] {
  const events: RenewalEvent[] = [];
  // 锚点 = expiry_date，退而求其次 next_renewal_date。后者是同一个概念的另一列
  // （DomainForm 有输入框、domainPayloads/validation 都当一等字段落库），是用户
  // 给的**精确**日期，所以和 expiry_date 同等对待。
  //
  // 刻意不接 getEffectiveExpiry 的第三档 `purchase + (count+1) × cycle`：那是
  // 推算值，而这里的 projected 事件会直接变成仪表盘上的金额。清单里多列一行的
  // 代价是用户瞟一眼去核对，预估里多加一笔的代价是一个被悄悄抬高的数字——两者
  // 容错标准不同。推算档的域名仍然只走下面 `else if (purchase)` 的档案兜底。
  // 与 upcomingRenewals 的口径差异就只剩这一档，且是有意为之。
  //
  // 陈旧风险已在写入端消除：handleDomainRenewal 续费后会清掉 next_renewal_date，
  // 因为那时 expiry_date 才是权威值。这里的优先级顺序与它保持一致。
  const expiry = parseLocalDate(domain.expiry_date) ?? parseLocalDate(domain.next_renewal_date);
  const renewalCount = Math.max(0, Math.floor(domain.renewal_count ?? 0));
  const cycle = Math.max(1, Math.floor(domain.renewal_cycle ?? 1) || 1);
  const perRenewal = Number(domain.renewal_cost) || 0;

  const costFields = {
    id: domain.id,
    renewal_count: renewalCount,
    renewal_cost: domain.renewal_cost,
    baseline_renewal_as_of: domain.baseline_renewal_as_of,
  };

  // The renew transactions whose amount we know — all of them, or only the
  // post-baseline ones for a domain that has a baseline. renewalCostBasis owns
  // that split so the chart and the cost basis can't drift apart.
  const knownTxs = knownRenewalTxs(costFields, transactions);

  // Archive renewals: total count − the ones we have a transaction for. Their
  // dates come from renewalCostBasis.archiveRenewalDates (walk back from expiry,
  // else forward from purchase) — the same dates the cost basis uses, so the
  // chart and Realized P&L agree on which month each renewal landed in.
  if (perRenewal > 0) {
    for (const d of archiveRenewalDates({ ...costFields, purchase_date: domain.purchase_date, expiry_date: domain.expiry_date, next_renewal_date: domain.next_renewal_date, renewal_cycle: cycle }, transactions) ?? []) {
      events.push({ date: d, amount: perRenewal, years: cycle, source: 'archive' });
    }
  }

  // Renew transactions with a known amount — the complement of archiveCount, so
  // this never double-counts against the archive events emitted above.
  for (const t of knownTxs) {
    const txDate = parseLocalDate(t.date);
    if (!txDate) continue;
    const txYears = Math.max(1, Math.floor(t.renewal_period_years ?? cycle) || cycle);
    events.push({
      date: txDate,
      amount: Number(t.amount) || 0,
      years: txYears,
      source: 'transaction',
    });
  }

  // Forecasted future renewals.
  // Only for active / for_sale domains (sold and expired ones aren't being kept
  // alive). Anchor is current expiry: the next renewal happens AT expiry, the
  // one after at expiry + cycle, etc. Step forward until past forecastUntil.
  // Without an exact expiry there's no anchor, so we don't try to forecast.
  if (options?.forecastUntil && expiry && perRenewal > 0) {
    const status = domain.status ?? 'active';
    // 过了宽限期仍未续：要么已经放弃，要么续过了但到期日没更新。两种情况下从
    // 旧到期日往后推出来的续费都是凭空编的（2023 年过期的域名，2024 / 2025 各
    // 多一笔支出），不预测；用户更新到期日后自然回到预测里。
    const lapsed = isExpiredButNotMarked({ status, expiry_date: domain.expiry_date }, options.now);
    if ((status === 'active' || status === 'for_sale') && !lapsed) {
      const horizonMs = options.forecastUntil.getTime();
      // Bump forward step by step from expiry. Cap iterations as a defensive
      // measure against pathological cycle/horizon combos.
      let next = new Date(expiry);
      let safety = 100;
      while (next.getTime() <= horizonMs && safety-- > 0) {
        events.push({
          date: new Date(next),
          amount: perRenewal,
          years: cycle,
          source: 'projected',
        });
        next = addYearsClamped(next, cycle);
      }
    }
  }

  return events;
}
