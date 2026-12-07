import type { DomainWithTags, TransactionWithRequiredFields } from '../types/dashboard';

/**
 * 按 sell 交易重新推出若干域名的「已售」状态。
 *
 * 「已售」和 sell 交易是同一件事的两处记录。以前每种编辑情形各写一个分支，
 * 漏掉的就对不上：
 * - 把一笔出售改挂到另一个域名：只有「同一域名 sell→sell」那支会更新，于是
 *   原域名仍显示已售，新域名仍是持有中
 * - 把出售改成别的类型：无条件改回 active，哪怕这个域名还有另一笔出售
 *
 * 规则：
 * - 有「有效」的 sell 交易（取消的分期不算）→ sold，成交字段取最近一笔
 * - 没有、但当前是 sold → 改回 active，清掉成交字段
 * - 没有、也不是 sold → 不动（for_sale / expired 由用户维护）
 */
export function syncSoldState(
  domains: DomainWithTags[],
  transactions: TransactionWithRequiredFields[],
  domainIds: Iterable<string | null | undefined>
): DomainWithTags[] {
  const ids = new Set([...domainIds].filter((id): id is string => !!id));
  if (ids.size === 0) return domains;
  return domains.map((domain) => {
    if (!ids.has(domain.id)) return domain;
    const liveSells = transactions
      .filter(
        (t) =>
          t.type === 'sell' &&
          t.domain_id === domain.id &&
          !(t.payment_plan === 'installment' && t.installment_status === 'cancelled')
      )
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    if (liveSells.length > 0) {
      const latest = liveSells[0];
      return {
        ...domain,
        status: 'sold' as const,
        sale_date: latest.date,
        sale_price: latest.amount,
        platform_fee: latest.platform_fee || 0,
      };
    }
    if (domain.status === 'sold') {
      return { ...domain, status: 'active' as const, sale_date: null, sale_price: null, platform_fee: null };
    }
    return domain;
  });
}
