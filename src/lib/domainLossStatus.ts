// 域名是否构成"已实现损失"的统一判定。
//
// 只认用户手动标记的「已失效」（status = expired）。
//
// 以前过期超过 30 天宽限期、状态仍是 active / for_sale 的也自动算损失。但判断
// 依据是库里的 expiry_date，而它很可能是旧的：很多人在注册商那边续费后没回来
// 更新，重新导入 CSV 也不会刷新到期日。于是仍在手上的域名被当成放弃，从持有
// 成本里拿掉、计入亏损。现在这类域名照常算持有，只挂一个「逾期未续」标记
// （isExpiredButNotMarked）提醒用户核对：真放弃了就标成已失效，续过了就更新
// 到期日。

import { parseLocalCalendarDate } from './localCalendarDate';

const DAY_MS = 86_400_000;

/** 过期后到计入损失之间的宽限天数。续费会延长 expiry_date，从而自动退出该窗口。 */
export const EXPIRY_GRACE_DAYS = 30;

/**
 * 该域名是否已构成损失：仅当用户手动标成「已失效」（status === 'expired'）。
 * 已售的盈亏走交易口径；过期未续但没标记的仍算持有（见文件头注释）。
 */
export function isDomainLost(domain: { status: string }): boolean {
  return domain.status === 'expired';
}

/**
 * 还在手上：active / for_sale。过期未续但用户没标记失效的也算——到期日可能
 * 只是没更新，真放弃了用户会标成 expired。
 */
export function isHeldDomain(domain: { status: string }): boolean {
  return domain.status === 'active' || domain.status === 'for_sale';
}

/**
 * 过期超过宽限期仍未续、但用户没标成已失效的域名：status 仍是 active / for_sale。
 * 不算损失、照常算持有成本，只用来：
 * - 在界面上挂「逾期未续」标记，提醒用户核对到期日或标记放弃
 * - 跳过续费预测（从早已过去的到期日往后推出来的续费是凭空编的）
 */
export function isExpiredButNotMarked(
  domain: { status: string; expiry_date?: string | null },
  now: Date = new Date(),
  graceDays: number = EXPIRY_GRACE_DAYS
): boolean {
  if (domain.status !== 'active' && domain.status !== 'for_sale') return false;
  if (!domain.expiry_date) return false;
  const expiry = parseLocalCalendarDate(domain.expiry_date);
  if (!expiry) return false;
  return now.getTime() - expiry.getTime() > graceDays * DAY_MS;
}
