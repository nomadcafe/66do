import { useMemo } from 'react';
import { DomainWithTags, TransactionWithRequiredFields } from '../types/dashboard';
import { calculateBasicFinancialMetrics } from '../lib/coreCalculations';
import { realizedROI } from '../lib/realizedPnL';
import { isHeldDomain } from '../lib/domainLossStatus';

export interface DomainStats {
  totalDomains: number;
  /** 仍在手上的域名数 = active + for_sale。全站（portfolioAtCost、持仓分布、
   *  renewalCostService 的 activeDomains）都把 for_sale 当持有，这里以前只数
   *  status === 'active'，是唯一的例外。 */
  heldDomains: number;
  soldDomains: number;
  totalRevenue: number;
  /** Realized ROI over closed-out domains: sold ones plus dropped / lapsed ones
   *  (a full loss). null when nothing has been closed out yet — "unknown", not
   *  break-even. Aligns with Hero's Realized P&L.
   *  The previous basic.roi (= totalRevenue/totalInvestment − 1) included
   *  cost basis of held inventory, so it could be deeply negative while
   *  Realized P&L is positive. */
  roi: number | null;
}

export function useDomainStats(
  domains: DomainWithTags[],
  transactions: TransactionWithRequiredFields[]
): DomainStats {
  return useMemo(() => {
    const basic = calculateBasicFinancialMetrics(domains, transactions);
    return {
      totalDomains: domains.length,
      heldDomains: domains.filter((d) => isHeldDomain(d)).length,
      soldDomains: domains.filter((d) => d.status === 'sold').length,
      totalRevenue: basic.totalRevenue,
      roi: realizedROI(domains, transactions),
    };
  }, [domains, transactions]);
}
