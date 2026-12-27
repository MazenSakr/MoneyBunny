import { addMonths, diffDays, ISODate, monthsBetween } from './dates';
import { Piasters } from './money';
import { Rule } from './recurrence';

export type PayoutEvery = 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'maturity';

export const PAYOUT_MONTHS: Record<Exclude<PayoutEvery, 'maturity'>, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
};

export const PAYOUT_LABEL: Record<PayoutEvery, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  semiannual: 'Every 6 months',
  yearly: 'Yearly',
  maturity: 'At maturity',
};

/** Simple annual interest for one payout period. */
export function periodicPayout(principal: Piasters, rateBp: number, every: Exclude<PayoutEvery, 'maturity'>): Piasters {
  return Math.round((principal * rateBp * PAYOUT_MONTHS[every]) / (10000 * 12));
}

/** Simple interest over the whole term, paid once at maturity (day-count actual/365). */
export function maturityPayout(principal: Piasters, rateBp: number, start: ISODate, maturity: ISODate): Piasters {
  return Math.round((principal * rateBp * diffDays(start, maturity)) / (10000 * 365));
}

/** Payout rule for a hard investment: first payout one period after the start date. */
export function payoutRule(every: PayoutEvery, start: ISODate, maturity: ISODate): { rule: Rule; start: ISODate; end: ISODate } {
  if (every === 'maturity') return { rule: { freq: 'once' }, start: maturity, end: maturity };
  const months = PAYOUT_MONTHS[every];
  const day = Number(start.slice(8, 10));
  // Payouts start strictly after the start date.
  return { rule: { freq: 'months', interval: months, day }, start: addMonths(start, months, day), end: maturity };
}

/**
 * Soft investments reinvest their returns: the value compounds monthly at the
 * annual rate, starting from the latest known valuation.
 */
export function projectedValue(base: Piasters, baseDate: ISODate, rateBp: number, on: ISODate): Piasters {
  const months = Math.max(0, monthsBetween(baseDate, on));
  return Math.round(base * Math.pow(1 + rateBp / 10000 / 12, months));
}

/**
 * When redeeming `received` from a soft investment worth `value` with `principal` invested,
 * the principal portion returns to its wallet and the rest is profit (or loss if negative).
 */
export function redemptionSplit(principal: Piasters, value: Piasters, received: Piasters, full: boolean) {
  const principalPart = full || value <= 0 ? principal : Math.min(principal, Math.round((principal * received) / value));
  return { principalPart, profit: received - principalPart };
}
