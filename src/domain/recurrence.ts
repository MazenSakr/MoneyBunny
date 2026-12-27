import { addDays, addMonths, diffDays, fromParts, ISODate, parts, daysInMonth, weekday, WEEKDAY_NAMES, MONTH_NAMES } from './dates';

export type Rule =
  | { freq: 'once' }
  | { freq: 'days'; interval: number }
  | { freq: 'weeks'; interval: number; weekday: number }
  | { freq: 'months'; interval: number; day: number }
  | { freq: 'years'; interval: number; month: number; day: number };

export interface Bounds {
  /** First possible occurrence (inclusive). */
  start: ISODate;
  /** Last possible occurrence (inclusive). */
  end?: ISODate | null;
  /** Maximum number of occurrences. */
  count?: number | null;
}

export interface Occ {
  date: ISODate;
  /** 0-based index of this occurrence within the schedule. */
  seq: number;
}

function clampDay(y: number, m: number, day: number) {
  return fromParts(y, m, Math.min(day, daysInMonth(y, m)));
}

/** The k-th candidate date of a rule (may fall before `start` for k=0 on calendar rules). */
function candidate(rule: Rule, start: ISODate, k: number): ISODate {
  switch (rule.freq) {
    case 'once':
      return start;
    case 'days':
      return addDays(start, k * Math.max(1, rule.interval));
    case 'weeks': {
      const shift = (rule.weekday - weekday(start) + 7) % 7;
      return addDays(start, shift + k * 7 * Math.max(1, rule.interval));
    }
    case 'months': {
      const { y, m } = parts(start);
      const first = clampDay(y, m, rule.day);
      const base = first < start ? addMonths(fromParts(y, m, 1), Math.max(1, rule.interval)) : fromParts(y, m, 1);
      return addMonths(base, k * Math.max(1, rule.interval), rule.day);
    }
    case 'years': {
      const { y } = parts(start);
      const first = clampDay(y, rule.month, rule.day);
      const y0 = first < start ? y + Math.max(1, rule.interval) : y;
      return clampDay(y0 + k * Math.max(1, rule.interval), rule.month, rule.day);
    }
  }
}

/** All occurrences with date <= `until`, honouring bounds. */
export function occurrencesUntil(rule: Rule, bounds: Bounds, until: ISODate, limit = 5000): Occ[] {
  const out: Occ[] = [];
  const maxCount = rule.freq === 'once' ? 1 : bounds.count ?? Infinity;
  for (let k = 0; k < limit && out.length < maxCount; k++) {
    const date = candidate(rule, bounds.start, k);
    if (date > until) break;
    if (bounds.end && date > bounds.end) break;
    if (date >= bounds.start) out.push({ date, seq: out.length });
    if (rule.freq === 'once') break;
  }
  return out;
}

/** Occurrences within [from, to] inclusive. */
export function occurrencesBetween(rule: Rule, bounds: Bounds, from: ISODate, to: ISODate): Occ[] {
  return occurrencesUntil(rule, bounds, to).filter((o) => o.date >= from);
}

export function nextOccurrence(rule: Rule, bounds: Bounds, onOrAfter: ISODate, skip?: Set<ISODate>): Occ | null {
  // Search one full cycle past whichever is later: the start date or `onOrAfter`.
  const base = bounds.start > onOrAfter ? bounds.start : onOrAfter;
  const months = rule.freq === 'years' ? 12 * rule.interval : rule.freq === 'months' ? rule.interval : 1;
  const days = rule.freq === 'days' ? rule.interval : rule.freq === 'weeks' ? 7 * rule.interval : 0;
  let horizon = addDays(base, 31 * months + days + 1);
  // Skipped dates (already handled) may push the answer out by a few cycles.
  for (let tries = 0; tries < 4; tries++) {
    const hit = occurrencesUntil(rule, bounds, horizon).find((o) => o.date >= onOrAfter && !skip?.has(o.date));
    if (hit) return hit;
    horizon = addDays(horizon, 31 * months + days + 1);
  }
  return null;
}

export function totalOccurrences(rule: Rule, bounds: Bounds): number | null {
  if (rule.freq === 'once') return 1;
  if (bounds.count) return bounds.count;
  if (bounds.end) return occurrencesUntil(rule, bounds, bounds.end).length;
  return null;
}

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

export function describeRule(rule: Rule, start?: ISODate): string {
  switch (rule.freq) {
    case 'once':
      return start ? `Once` : 'Once';
    case 'days':
      return rule.interval === 1 ? 'Every day' : `Every ${rule.interval} days`;
    case 'weeks':
      return (rule.interval === 1 ? 'Every ' : `Every ${rule.interval} weeks on `) + WEEKDAY_NAMES[rule.weekday];
    case 'months':
      if (rule.interval === 1) return `Monthly on the ${ordinal(rule.day)}`;
      if (rule.interval === 3) return `Quarterly on the ${ordinal(rule.day)}`;
      return `Every ${rule.interval} months on the ${ordinal(rule.day)}`;
    case 'years':
      return (rule.interval === 1 ? 'Yearly' : `Every ${rule.interval} years`) + ` on ${rule.day} ${MONTH_NAMES[rule.month - 1]}`;
  }
}

export function parseRule(json: string): Rule {
  return JSON.parse(json) as Rule;
}

/** How many occurrences of a rule fit per year (for "monthly equivalent" summaries). */
export function perYear(rule: Rule): number {
  switch (rule.freq) {
    case 'once':
      return 0;
    case 'days':
      return 365 / rule.interval;
    case 'weeks':
      return 52.18 / rule.interval;
    case 'months':
      return 12 / rule.interval;
    case 'years':
      return 1 / rule.interval;
  }
}

export { diffDays };
