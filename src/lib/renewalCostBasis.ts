/**
 * 续费持有成本口径，一句话：
 *
 *   续费成本 = (renewal_count − 已知金额的 renew 交易条数) × renewal_cost
 *            + Σ(已知金额的 renew 交易金额)
 *
 * 语义：renewal_count 是这个域名续费过的**总次数**，renew 交易是其中**金额已知**
 * 的那个子集，剩下的按 renewal_cost 估算。两部分互补，不重叠，所以不会双算。
 *
 * baseline_renewal_as_of 只决定「哪些交易算金额已知」：
 * - 有 baseline：基线日及之后的 renew 交易（基线之前的那些被认为已经包含在
 *   档案的 renewal_count 里了，是同一批续费的重复记录）。
 * - 无 baseline：全部 renew 交易。
 *
 * 早期版本在无 baseline 时直接 `return renewal_count × renewal_cost`，把用户
 * 手工记的 renew 交易金额整个丢掉——当时是为了防双算，而双算现在由上面那个
 * 减法解决了。baseline 因此不再影响成本总额，只影响 holdingCostAsOf 里档案
 * 部分的**记账时点**（有 baseline 就记在基线日，没有就按 renewal_cycle 摊）。
 *
 * 取得成本：有 buy 交易就以交易金额为准，没有才回落到档案上的 purchase_cost。
 * 两者都是用户手填的同一件事（这个域名花了多少钱买的），谁都可能只填了一边，
 * 相加就会双算——所以是「交易优先、档案兜底」，与 calculateYearlyRenewalVsProfit
 * 里既有的口径一致。
 *
 * transfer 交易（转移注册商的转入费）也算持有成本：域名档案上没有对应的汇总字段，
 * 所以不存在 buy / renew 那种「档案 vs 交易」双算问题，全部 transfer 交易直接
 * 累加，与 baseline 无关。fee / marketing / advertising 仍不计入 —— 它们是运营
 * 支出而非域名本身的取得/保有成本，只在年度现金流表的 otherOutflow 里出现。
 */

import { buyTxsForDomain, renewTxsForDomain, transferTxsForDomain } from './txIndex';
import { addYearsClamped, parseLocalCalendarDate } from './localCalendarDate';

/** 日期列 → 本地日历日零点的毫秒数。这些时间戳会和 holdingCostAsOf 的 asOfDate
 *  比大小，而 asOfDate 来自本地口径的月份 key，两边必须同一时区基准。 */
function dateColumnTime(value: string | null | undefined): number {
  const d = parseLocalCalendarDate(value);
  return d ? d.getTime() : NaN;
}


export type RenewalCostTx = {
  domain_id: string;
  type: string;
  date: string;
  amount: number;
  /** renew / transfer 交易给到期日加了几年；缺省按 renewal_cycle */
  renewal_period_years?: number | null;
};

export type DomainRenewalCostFields = {
  id: string;
  renewal_count?: number | null;
  renewal_cost?: number | null;
  baseline_renewal_as_of?: string | null;
};

/**
 * 取得成本：有 buy 交易就用交易金额之和，一笔都没有才回落到 purchase_cost。
 *
 * 不相加是因为两边记的是同一件事：DomainForm 上的 purchase_cost 和 Add
 * Transaction 里的 buy 交易，用户可能只填一边、也可能两边都填。相加会把同一次
 * 购入算两次，而只认档案又会让手工记的 buy 交易完全不进成本（此前就是如此）。
 */
export function acquisitionCostForDomain(
  domain: { id: string; purchase_cost?: number | null },
  transactions: RenewalCostTx[]
): number {
  // 走索引而不是全扫：这个函数被「按域名循环」调用，全扫就是 O(域名 × 交易)
  const buys = buyTxsForDomain(transactions, domain.id);
  if (buys.length === 0) return Number(domain.purchase_cost) || 0;
  let sum = 0;
  for (const t of buys) sum += Number(t.amount) || 0;
  return sum;
}

/** 该域名「金额已知」的 renew 交易：无 baseline 时是全部，有 baseline 时是
 *  基线日及之后的那些（基线之前的被视为已经计入档案 renewal_count）。 */
export function knownRenewalTxs<T extends RenewalCostTx>(
  domain: DomainRenewalCostFields,
  transactions: T[]
): T[] {
  const baseline = domain.baseline_renewal_as_of
    ? String(domain.baseline_renewal_as_of).slice(0, 10)
    : null;
  const usableBaseline = baseline && baseline.length === 10 ? baseline : null;
  // 走索引而不是全扫：这些函数被「按域名循环」调用，全扫就是 O(域名 × 交易)
  const all = renewTxsForDomain(transactions, domain.id);
  if (!usableBaseline) return all;
  return all.filter((t) => {
    const d = String(t.date).slice(0, 10);
    return d.length === 10 && d >= usableBaseline;
  });
}

/**
 * 归档续费次数 = renewal_count − 金额已知的 renew 交易条数。
 *
 * renewal_count 是续费总次数——mergeRenewTransactionDomainUpdates 每写一笔 renew
 * 交易就 +1。所以它天然包含了那些有交易记录的续费；要按真实金额累加那部分，
 * 就必须先把它们从计数里扣掉，否则同一笔续费既按 renewal_cost 估一遍、又按
 * 真实金额加一遍。
 *
 * 扣到负数时返回 0：renewal_count 是用户手填的，可能比交易条数还小（比如导入
 * 了交易但没同步计数）。这时全部交易金额照常计入，只是没有档案估算部分。
 */
export function archiveRenewalCount(
  domain: DomainRenewalCostFields,
  transactions: RenewalCostTx[]
): number {
  const total = Math.max(0, Math.floor(domain.renewal_count ?? 0));
  return Math.max(0, total - knownRenewalTxs(domain, transactions).length);
}

/**
 * 档案续费（没有逐笔交易、只汇总在 renewal_count 里的那些）各自大概发生在哪天。
 *
 * - 有到期日（expiry_date，退而求其次 next_renewal_date）：从当前到期日往回推。
 *   每次续费给到期日加 cycle 年，已知金额的 renew 交易和 transfer 交易加的年数
 *   叠在最上面，所以第 i 次档案续费 = 到期日 − 交易年数 − (archiveCount − i + 1) × cycle。
 *   能正确处理「1 月买、2 月到期」。
 * - 没有到期日但有购入日：第 i 次 = 购入日 + i × cycle（假设首期注册一个周期）。
 * - 两者都没有：返回 null，调用方只能把档案续费视为早已发生。
 *
 * 续费成本（holdingCostAsOf）和续费图表（expandRenewalEvents）都用这一份日期，
 * 两边不会对「某次续费在哪个月」各说各话。
 */
export function archiveRenewalDates(
  domain: DomainRenewalCostFields & {
    purchase_date?: string | null;
    expiry_date?: string | null;
    next_renewal_date?: string | null;
    renewal_cycle?: number | null;
  },
  transactions: RenewalCostTx[]
): Date[] | null {
  const archiveCount = archiveRenewalCount(domain, transactions);
  const cycle = Math.max(1, Math.floor(domain.renewal_cycle ?? 1) || 1);
  const expiry =
    parseLocalCalendarDate(domain.expiry_date) ?? parseLocalCalendarDate(domain.next_renewal_date);
  const purchase = parseLocalCalendarDate(domain.purchase_date);
  if (archiveCount === 0) return [];

  if (expiry) {
    let stackedYears = 0;
    for (const t of knownRenewalTxs(domain, transactions)) {
      stackedYears += Math.max(1, Math.floor(t.renewal_period_years ?? cycle) || cycle);
    }
    for (const t of transferTxsForDomain(transactions, domain.id)) {
      const y = Math.floor(Number(t.renewal_period_years) || 0);
      if (y > 0) stackedYears += y;
    }
    const dates: Date[] = [];
    for (let i = 1; i <= archiveCount; i++) {
      // 闰日域名走裸 setFullYear 会被推到 3 月 1 日，见 addYearsClamped
      dates.push(addYearsClamped(expiry, -(stackedYears + (archiveCount - i + 1) * cycle)));
    }
    return dates;
  }
  if (purchase) {
    const dates: Date[] = [];
    for (let i = 1; i <= archiveCount; i++) dates.push(addYearsClamped(purchase, i * cycle));
    return dates;
  }
  return null;
}

/** 档案估算部分：归档次数 × 单次续费成本。 */
export function archiveRenewalCost(
  domain: DomainRenewalCostFields,
  transactions: RenewalCostTx[]
): number {
  return archiveRenewalCount(domain, transactions) * (Number(domain.renewal_cost) || 0);
}

/** 金额已知部分：renew 交易金额之和。 */
export function knownRenewalCostFromTransactions(
  domain: DomainRenewalCostFields,
  transactions: RenewalCostTx[]
): number {
  let sum = 0;
  for (const t of knownRenewalTxs(domain, transactions)) sum += Number(t.amount) || 0;
  return sum;
}

/** 某域名全部 transfer 交易金额之和（转入费）。与 baseline 无关。 */
export function transferCostForDomain(
  domainId: string,
  transactions: RenewalCostTx[]
): number {
  let sum = 0;
  // 走索引而不是全扫：这个函数被「按域名循环」调用，全扫就是 O(域名 × 交易)
  for (const t of transferTxsForDomain(transactions, domainId)) {
    sum += Number(t.amount) || 0;
  }
  return sum;
}

export function totalRenewalCostForHolding(
  domain: DomainRenewalCostFields,
  transactions: RenewalCostTx[]
): number {
  return (
    archiveRenewalCost(domain, transactions) +
    knownRenewalCostFromTransactions(domain, transactions)
  );
}

export function totalHoldingCostForDomain(
  domain: DomainRenewalCostFields & { purchase_cost?: number | null },
  transactions: RenewalCostTx[]
): number {
  return (
    acquisitionCostForDomain(domain, transactions) +
    totalRenewalCostForHolding(domain, transactions) +
    transferCostForDomain(domain.id, transactions)
  );
}

/**
 * 域名截至 `asOfDate` 时点已累计的持有成本（purchase + 已发生续费）。
 *
 * 用途：时间序列图表按月聚合"历史投资"时，不应把未来才发生的续费算进
 * 过去月份的点上。例如 2 年前买入、现在已续费 2 次的域名，在"1 年前那一点"
 * 的投资额里不该包含之后那些续费。
 *
 * 金额口径与 `totalHoldingCostForDomain` 完全一致，这里只多了「什么时候记账」：
 * - 购买：有 buy 交易时按各自的 date <= asOf 累加，否则用 purchase_cost
 *   （purchase_date > asOf 时整个域名还不存在，直接返回 0；没有 purchase_date
 *   时视为早已购入，档案部分也整块计入）
 * - 金额已知的 renew 交易：按各自的 date <= asOf 累加
 * - 档案估算部分（archiveRenewalCount × renewal_cost）：每次续费按
 *   archiveRenewalDates 推出的日期截断（从到期日往回推，没有到期日就从购入日
 *   往后推；两者都没有则视为早已发生）。与续费图表 expandRenewalEvents 同源。
 * - 转移费：transfer 交易按 date <= asOf 累加（无 baseline 概念）
 */
export function holdingCostAsOf(
  domain: DomainRenewalCostFields & {
    purchase_cost?: number | null;
    purchase_date?: string | null;
    expiry_date?: string | null;
    next_renewal_date?: string | null;
    renewal_cycle?: number | null;
  },
  transactions: RenewalCostTx[],
  asOfDate: Date
): number {
  const asOf = asOfDate.getTime();
  if (!Number.isFinite(asOf)) return 0;

  // 没有 purchase_date（注册商 CSV 导入就是这样）≠ 没有成本。以前这里直接
  // return 0：成本 $2,000 的域名卖了 $2,500，Realized P&L 记成 +$2,500，
  // Portfolio at Cost 也漏掉它。不知道什么时候花的钱，只能当作早就花出去了
  // ——任何时点都已发生；带日期的 buy / renew / transfer 交易仍按各自日期截断。
  const purchaseTime = dateColumnTime(domain.purchase_date);
  const hasPurchaseDate = Number.isFinite(purchaseTime);
  if (hasPurchaseDate && purchaseTime > asOf) return 0;

  // 取得成本：交易优先、档案兜底，与 acquisitionCostForDomain 同口径，
  // 只是 buy 交易还要按各自的日期截断。
  let total = 0;
  const buys = buyTxsForDomain(transactions, domain.id);
  if (buys.length === 0) {
    total += Number(domain.purchase_cost) || 0;
  } else {
    for (const t of buys) {
      const txTime = dateColumnTime(t.date);
      if (Number.isFinite(txTime) && txTime <= asOf) total += Number(t.amount) || 0;
    }
  }

  // 金额已知的 renew 交易：各自按交易日截断
  for (const t of knownRenewalTxs(domain, transactions)) {
    const txTime = dateColumnTime(t.date);
    if (Number.isFinite(txTime) && txTime <= asOf) {
      total += Number(t.amount) || 0;
    }
  }

  // 档案估算部分：金额固定（archiveRenewalCount × renewal_cost），差别只在
  // 什么时候记账 —— 每次按 archiveRenewalDates 推出来的日期截断。
  //
  // 以前有 baseline 时整块记在基线日。可新建域名的基线默认是「今天」：事后补录
  // 一个 2025 年就卖掉的域名，基线落在成交之后，卖出时的成本里一次续费都没有
  // （买 $10 + 续 6 次 × $10，卖 $100，Realized P&L 记成 +$90 / ROI +900%，
  // 表格却是 +42.9%）。baseline 只用来区分哪些 renew 交易「金额已知」。
  const perRenewal = Number(domain.renewal_cost) || 0;
  if (perRenewal !== 0) {
    const dates = archiveRenewalDates(domain, transactions);
    if (dates === null) {
      // 既没有到期日也没有购入日：没法定位，视为早已发生（与上面购入成本同理）
      total += archiveRenewalCount(domain, transactions) * perRenewal;
    } else {
      for (const d of dates) if (d.getTime() <= asOf) total += perRenewal;
    }
  }

  // 转移费：与 baseline 无关，只按交易日截断
  for (const t of transferTxsForDomain(transactions, domain.id)) {
    const txTime = dateColumnTime(t.date);
    if (Number.isFinite(txTime) && txTime <= asOf) {
      total += Number(t.amount) || 0;
    }
  }

  return total;
}
