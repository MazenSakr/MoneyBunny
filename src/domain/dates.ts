/**
 * Calendar dates are plain 'YYYY-MM-DD' strings (local calendar day).
 * Arithmetic is done in UTC so device time zones never shift a day.
 */
export type ISODate = string;

const pad = (n: number) => String(n).padStart(2, '0');

export function fromParts(y: number, m: number, d: number): ISODate {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function parts(date: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d };
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = parts(s);
  return fromParts(y, m, d) === s;
}

/** Local calendar day of a JS Date / epoch ms. */
export function toISODate(d: Date | number = new Date()): ISODate {
  const dt = typeof d === 'number' ? new Date(d) : d;
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

export const today = (): ISODate => toISODate(new Date());

/** Epoch ms for local noon of a calendar day (stable "when it happened" for date-only inputs). */
export function noonOf(date: ISODate): number {
  const { y, m, d } = parts(date);
  return new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
}

/** Epoch ms for the local start of a calendar day. */
export function startOfDayMs(date: ISODate): number {
  const { y, m, d } = parts(date);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(date: ISODate, n: number): ISODate {
  const { y, m, d } = parts(date);
  return fromParts(y, m, d + n);
}

/** Adds months, clamping to the last day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: ISODate, n: number, day?: number): ISODate {
  const { y, m, d } = parts(date);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return fromParts(ny, nm, Math.min(day ?? d, daysInMonth(ny, nm)));
}

export function diffDays(a: ISODate, b: ISODate): number {
  const pa = parts(a);
  const pb = parts(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

/** Whole calendar months + the fraction of the next month between two dates (used for projections). */
export function monthsBetween(a: ISODate, b: ISODate): number {
  if (b < a) return -monthsBetween(b, a);
  let whole = 0;
  while (addMonths(a, whole + 1) <= b) whole++;
  const anchor = addMonths(a, whole);
  const span = diffDays(anchor, addMonths(a, whole + 1));
  return whole + diffDays(anchor, b) / span;
}

export function weekday(date: ISODate): number {
  const { y, m, d } = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export type MonthKey = string; // 'YYYY-MM'
export const monthKey = (date: ISODate): MonthKey => date.slice(0, 7);
export const monthStart = (key: MonthKey): ISODate => `${key}-01`;
export function monthEnd(key: MonthKey): ISODate {
  const [y, m] = key.split('-').map(Number);
  return fromParts(y, m, daysInMonth(y, m));
}
export function addMonthKey(key: MonthKey, n: number): MonthKey {
  return monthKey(addMonths(`${key}-01`, n));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTH_NAMES = MONTHS_LONG;

export function formatDate(date: ISODate, ref: ISODate = today()): string {
  const diff = diffDays(ref, date);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  const { y, m, d } = parts(date);
  const base = `${d} ${MONTHS[m - 1]}`;
  return y === parts(ref).y ? base : `${base} ${y}`;
}

export function formatDateLong(date: ISODate): string {
  const { y, m, d } = parts(date);
  return `${WEEKDAYS[weekday(date)]}, ${d} ${MONTHS[m - 1]} ${y}`;
}

export function formatMonth(key: MonthKey): string {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}

export function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
