'use client';

import { useState, useMemo, memo } from 'react';
import { Globe, Calendar, CalendarClock, Tag, Edit, Trash2, RefreshCw, Share2, AlertTriangle } from 'lucide-react';
import DomainShareModal from '../share/DomainShareModal';
import { DomainWithTags } from '../../types/dashboard';
import { useI18nContext } from '../../contexts/I18nProvider';
import { domainRoiWithKind, soldGrossRevenueOf, soldNetRevenueOf } from '../../lib/financialCalculations';
import { totalHoldingCostForDomain } from '../../lib/renewalCostBasis';
import { domainStatusLabel as statusLabel } from '../../lib/domainStatusLabel';
import { daysUntilEffectiveExpiry } from '../../lib/effectiveExpiry';
import { getExpiryBadge, EXPIRY_TONE_CLASS } from '../../lib/expiryBadge';
import { isExpiredButNotMarked } from '../../lib/domainLossStatus';
import { parseLocalCalendarDate } from '../../lib/localCalendarDate';
import type { TransactionWithRequiredFields } from '../../types/transaction';

/** Days past effective expiry after which a still-active domain is "stale".
 *  Picked to avoid noise on weekend/timezone slop and to give the user a
 *  reasonable grace window before yelling at them. */
const STALE_GRACE_DAYS = 14;

interface DomainCardProps {
  domain: DomainWithTags;
  /** 用于基线续费口径；不传则与仅档案一致 */
  transactions?: TransactionWithRequiredFields[];
  /** 分期按实际已收折算后的交易副本（transactionsForMetrics）。**只**用于
   *  分享卡片上的利润 / ROI —— 那张图是要发出去给别人看的，按合同全额算会
   *  把还没收到的钱也写成利润。列表本身的其它计算仍走原始 transactions。
   *  与 TransactionList 的同名 prop 是同一套约定。 */
  metricsTransactions?: TransactionWithRequiredFields[];

  onEdit: (domain: DomainWithTags) => void;
  onDelete: (id: string) => void;
  onView: (domain: DomainWithTags) => void;
  onRenew?: (domain: DomainWithTags) => void;
}

const DomainCard = memo(function DomainCard({ domain, transactions = [], metricsTransactions, onEdit, onDelete, onRenew }: DomainCardProps) {
  const [showShareModal, setShowShareModal] = useState(false);
  const { t, locale } = useI18nContext();
  const localeTag = locale === 'zh' ? 'zh-CN' : 'en-US';

  // 与 ROI 同源的出售金额：全部 sell 交易合计，存档字段只作兜底。
  // net 用于算利润（已扣平台费），gross 用于显示"成交价"——两者不能混。
  // 利润 / ROI 走按已收折算的交易（分期只算已经到手的钱，与 Insights 同口径）；
  // 成交价仍显示合同金额。
  const roiTransactions = metricsTransactions ?? transactions;
  const soldRevenue = useMemo(
    () =>
      domain.status === 'sold'
        ? {
            net: soldNetRevenueOf(domain, roiTransactions),
            gross: soldGrossRevenueOf(domain, transactions),
          }
        : { net: 0, gross: 0 },
    [domain, transactions, roiTransactions]
  );

  // 计算总持有成本 - 使用useMemo优化
  const totalHoldingCost = useMemo(
    () => totalHoldingCostForDomain(domain, transactions),
    [domain, transactions]
  );

  // "Stale": still-listed domain whose effective expiry is well past today.
  // Most likely the user renewed at the registrar without recording the
  // renew transaction here — we can't know which way to fix it, so prompt.
  const expiryBadge = useMemo(() => getExpiryBadge(domain), [domain]);

  const staleDaysPastExpiry = useMemo(() => {
    if (domain.status !== 'active' && domain.status !== 'for_sale') return null;
    const days = daysUntilEffectiveExpiry(domain);
    if (days === null) return null;
    if (days >= -STALE_GRACE_DAYS) return null;
    return -days; // positive number of days past expiry
  }, [domain]);

  // 与 status chip 滤镜带 + Hero 持仓 donut + DomainTable + IA 状态饼图对齐：
  // active=teal（持有中=品牌主色）, for_sale=amber（待处理）,
  // sold=emerald（已变现=正盈亏色）, expired=rose（损失/告警）。
  // 统一 100/700 强度，跟项目其他地方的 status 色保持一致。
  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return 'bg-teal-100 text-teal-700';
      case 'for_sale':
        return 'bg-amber-100 text-amber-700';
      case 'sold':
        return 'bg-emerald-100 text-emerald-700';
      case 'expired':
        return 'bg-rose-100 text-rose-700';
      default:
        return 'bg-stone-100 text-stone-700';
    }
  };

  // 左边条颜色：跟 status pill 同语义，更饱和（用 500 而非 100/700 双色）。
  // 让用户扫一列卡片时一眼识别每张的 status，不用读底部 pill 文字。
  const getEdgeAccent = (status: string) => {
    switch (status) {
      case 'active':
        return 'border-l-teal-500';
      case 'for_sale':
        return 'border-l-amber-500';
      case 'sold':
        return 'border-l-emerald-500';
      case 'expired':
        return 'border-l-rose-400';
      default:
        return 'border-l-stone-300';
    }
  };

  const formatDate = (dateString: string) => {
    return parseLocalCalendarDate(dateString)?.toLocaleDateString(localeTag) ?? dateString;
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat(localeTag, {
      style: 'currency',
      currency: 'USD'
    }).format(amount);
  };

  return (
    <div
      className={`relative h-full flex flex-col bg-white rounded-2xl border border-stone-200/80 border-l-4 ${getEdgeAccent(
        domain.status
      )} p-5 shadow-sm hover:shadow-md hover:-translate-y-0.5 hover:border-stone-300 transition-all duration-200`}
    >
      {/* 标题行：操作按钮和域名放在同一个 flex 行里。以前按钮是 absolute 定位、
          标题用 pr-20 预留 80px——已售域名多一个分享按钮就超出预留，长域名
          被按钮盖住。放进同一行后标题自然让出按钮的宽度。 */}
      <div className="flex items-start gap-3 mb-4">
        <div className="hidden sm:block p-2 bg-stone-100 rounded-xl flex-shrink-0">
          <Globe className="h-5 w-5 text-stone-600" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-base font-semibold text-stone-900 break-words leading-tight">
            {domain.domain_name}
          </h3>
          <p className="text-sm text-stone-500 mt-1 break-words">{domain.registrar}</p>
        </div>
        <div className="-mt-1 -mr-1 flex items-center gap-0.5 flex-shrink-0">
          {/* 「查看」与「编辑」是同一个表单，这个位置换成续费 */}
          {onRenew && (domain.status === 'active' || domain.status === 'for_sale') && (
            <button onClick={() => onRenew(domain)} className="p-2 lg:p-1.5 text-stone-400 hover:text-teal-600 hover:bg-teal-50 rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500" aria-label={`${t('domainList.table.renewDomain')} ${domain.domain_name}`} title={t('domainList.table.renewDomain')}>
              <RefreshCw className="h-4 w-4" />
            </button>
          )}
          <button onClick={() => onEdit(domain)} className="p-2 lg:p-1.5 text-stone-400 hover:text-teal-600 hover:bg-teal-50 rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500" aria-label={`${t('domainList.table.editDomain')} ${domain.domain_name}`} title={t('domainList.table.editDomain')}>
            <Edit className="h-4 w-4" />
          </button>
          {domain.status === 'sold' && (
            <button onClick={() => setShowShareModal(true)} className="p-2 lg:p-1.5 text-stone-400 hover:text-teal-600 hover:bg-teal-50 rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500" aria-label={`${t('domainList.table.shareSale')} ${domain.domain_name}`} title={t('domainList.table.shareSale')}>
              <Share2 className="h-4 w-4" />
            </button>
          )}
          {/* 删除和其它按钮隔开，手机上不容易误点 */}
          <span className="mx-0.5 h-4 w-px bg-stone-200" aria-hidden="true" />
          <button onClick={() => onDelete(domain.id)} className="p-2 lg:p-1.5 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500" aria-label={`${t('domainList.table.deleteDomain')} ${domain.domain_name}`} title={t('domainList.table.deleteDomain')}>
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Metadata block: headline = total holding cost (the "what this domain
          actually costs me" number), caption = supporting facts (purchase
          date, original cost, renewal count). DollarSign icons removed —
          tabular nums + the dollar sign in formatCurrency carry the meaning. */}
      <div className="mb-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-stone-500">
          {t('domain.totalHoldingCost')}
        </p>
        <p className="mt-0.5 text-xl font-bold tabular-nums text-stone-900">
          {formatCurrency(totalHoldingCost)}
        </p>
        <p className="mt-1.5 text-xs text-stone-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1">
            <Calendar className="h-3 w-3 flex-shrink-0" />
            {formatDate(domain.purchase_date || '')}
          </span>
          <span className="text-stone-300">·</span>
          <span className="tabular-nums">{formatCurrency(domain.purchase_cost || 0)}</span>
          <span className="text-stone-300">·</span>
          <span>
            {t('domain.renewalCount')}: {domain.renewal_count}
          </span>
        </p>
        {/* 到期信息。卡片以前完全不显示这个，而手机上列表被强制成卡片视图
            （DomainList: isMobile ? 'grid' : viewMode）——也就是说在手机上
            打开域名列表，看不到任何一个域名什么时候到期。域名生意里最有
            时效性的就是这条。判定和表格共用 getExpiryBadge。 */}
        {expiryBadge && (
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-stone-500">
            <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{t('domain.expiryDate')}</span>
            <span className="tabular-nums">{formatDate(domain.expiry_date || '')}</span>
            <span className="text-stone-300">·</span>
            <span className={`font-medium tabular-nums ${EXPIRY_TONE_CLASS[expiryBadge.tone]}`}>
              {expiryBadge.expired
                ? t('domainList.table.expiredText')
                : t('domain.expiresInDays').replace('{days}', String(expiryBadge.days))}
            </span>
          </p>
        )}
      </div>

      {staleDaysPastExpiry !== null && (
        <div className="mb-4 p-3 bg-amber-50 border border-amber-200/80 rounded-xl">
          <div className="flex items-start gap-2 text-amber-800">
            <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium">
                {t('domain.staleExpiryTitle')
                  .replace('{days}', String(staleDaysPastExpiry))}
              </p>
              <p className="text-xs text-amber-700 mt-1">
                {t('domain.staleExpiryHint')}
              </p>
              <button
                onClick={() => onEdit(domain)}
                className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-100 text-amber-800 hover:bg-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <Edit className="h-3 w-3" />
                {t('domain.staleExpiryAction')}
              </button>
            </div>
          </div>
        </div>
      )}

      {domain.status === 'sold' && soldRevenue.gross > 0 && (() => {
        // netProfit 和 roi 必须同源。以前 netProfit 直接读域名行上的
        // sale_price / platform_fee 存档字段，而 roi 按 sell 交易算，于是同一
        // 域名卖过两轮时（sale_price 只留得住最后一次、持有成本却是累计的）
        // 这张绿框里会并排印着「+$2,000」和「ROI +700.0%」。
        //
        // 渲染条件也一起换掉：原来卡在 `domain.sale_date && domain.sale_price`
        // 上，sale_price 没回写（导入数据 / 补录的 sell 交易）时整块直接不显示。
        const netProfit = soldRevenue.net - totalHoldingCost;
        const roiInfo = domainRoiWithKind(domain, roiTransactions);
        const profitPositive = netProfit >= 0;
        return (
          <div
            className={`mb-4 p-4 rounded-xl border ${
              profitPositive
                ? 'bg-emerald-50/70 border-emerald-200/80'
                : 'bg-rose-50/70 border-rose-200/80'
            }`}
          >
            <p
              className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${
                profitPositive ? 'text-emerald-700/80' : 'text-rose-700/80'
              }`}
            >
              {t('domain.netProfit')}
            </p>
            <div className="mt-0.5 flex items-baseline gap-2">
              <p
                className={`text-2xl font-bold tabular-nums ${
                  profitPositive ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {profitPositive ? '+' : '−'}
                {formatCurrency(Math.abs(netProfit))}
              </p>
              <span
                className={`text-xs font-medium tabular-nums ${
                  profitPositive ? 'text-emerald-700/80' : 'text-rose-700/80'
                }`}
              >
                {/* cost basis 为 0（抢注 / 白嫖，或成本没录）时比值除不了，
                    利润金额照样是准的——所以只把百分比打成「—」。 */}
                ROI{' '}
                {roiInfo.roi === null
                  ? '—'
                  : `${roiInfo.roi >= 0 ? '+' : ''}${roiInfo.roi.toFixed(1)}%`}
              </span>
            </div>
            <p className={`mt-1.5 text-xs ${profitPositive ? 'text-emerald-700/70' : 'text-rose-700/70'}`}>
              {t('domain.salePrice')} {formatCurrency(soldRevenue.gross)}
              {domain.sale_date ? ` · ${formatDate(domain.sale_date)}` : ''}
            </p>
          </div>
        );
      })()}

      {(() => {
        const tagsArray = domain.tags;
        return tagsArray.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 mb-4">
            {tagsArray.map((tag, index) => (
              <span key={index} className="inline-flex items-center px-2 py-0.5 rounded-lg text-xs bg-stone-100 text-stone-700">
                <Tag className="h-3 w-3 mr-1" />
                {tag}
              </span>
            ))}
          </div>
        ) : null;
      })()}

      <div className="mt-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getStatusColor(domain.status)}`}>
              {statusLabel(domain.status, t)}
            </span>
            {isExpiredButNotMarked(domain) && (
              <span
                title={t('common.overdueUnrenewedTooltip')}
                className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200"
              >
                {t('common.overdueUnrenewed')}
              </span>
            )}
            {(() => {
              // sold 域名如果还在分期收款，加一枚薄荷色 chip 提示。同 DomainTable
              // 的视觉语言一致，让用户扫卡片网格也能一眼看到"还有钱在路上"。
              const activeInstallment = transactions.find(
                (tx) =>
                  tx.domain_id === domain.id &&
                  tx.type === 'sell' &&
                  tx.payment_plan === 'installment' &&
                  tx.installment_status !== 'cancelled' &&
                  tx.installment_status !== 'completed'
              );
              if (!activeInstallment) return null;
              const total = activeInstallment.installment_period ?? 0;
              const paid = activeInstallment.receipts?.length ?? 0;
              if (total > 0 && paid >= total) return null;
              return (
                <span
                  className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-full bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                  title={t('transaction.installmentConfig')}
                >
                  {t('transaction.installment')} {paid}/{total}
                </span>
              );
            })()}
          </div>
          {domain.status !== 'sold' && (domain.estimated_value || 0) > 0 && (
            <div className="text-right shrink-0">
              <p className="text-xs text-stone-500">{t('domainList.table.estimatedValue')}</p>
              <p className="text-sm font-semibold text-stone-900">{formatCurrency(domain.estimated_value!)}</p>
            </div>
          )}
        </div>
      </div>

      {/* Domain Share Modal */}
      <DomainShareModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        domain={domain}
        transactions={transactions}
        metricsTransactions={metricsTransactions}
      />
    </div>
  );
});

export default DomainCard;