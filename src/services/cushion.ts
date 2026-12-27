import { and, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { entries, historyTxns, investments, occurrences, schedules, wallets } from '../db/schema';
import { addMonthKey, diffDays, ISODate, monthEnd, monthKey, monthStart, today } from '../domain/dates';
import { parseRule, perYear } from '../domain/recurrence';
import { DB, reversedEntryIds, walletBuckets } from './core';
import { currentValue } from './investments';
import { expectedAmount, upcoming } from './scheduling';

/**
 * "If no income arrived, would I cover everything due until the end of next month?"
 *
 * Have: real money only. Expected-but-unconfirmed income, money lent out and locked
 *       bonds don't count. Everyday = everyday + essential wallets. Reserve = reserve
 *       wallets plus soft investments (withdrawable in a day or two).
 * Need: bills and installments unpaid or due until the end of next month, plus your usual
 *       essential spending (3-month average of essential wallets, scheduled items excluded)
 *       for the rest of this month and all of next month.
 * The credit card statement isn't counted: card purchases already left the wallets.
 */

export type CushionStatus = 'covered' | 'tight' | 'reserve' | 'short';

export interface Cushion {
  /** Everyday + essential wallets' real money. */
  everyday: number;
  /** Reserve wallets' real money + soft investments' current value. */
  reserve: number;
  /** Bills/installments to pay until the end of next month. */
  scheduled: number;
  scheduledCount: number;
  /** Usual essential spending still to come until the end of next month. */
  essentials: number;
  /** Monthly average of essential spending (for the explanation). */
  essentialsMonthly: number;
  needed: number;
  /** "Safe to spend": everyday money left after everything needed. Negative = not covered. */
  safeToSpend: number;
  /** Everything left after needs, reserve included. */
  spareWithReserve: number;
  status: CushionStatus;
  /** Recurring bills + running installments, per month on average. */
  monthlyBills: number;
  /** monthlyBills + usual essential spending: what a month costs you no matter what. */
  monthlyFixed: number;
  /** How many months your money (everyday + reserve) covers fixed costs with no income. */
  runwayMonths: number | null;
  horizon: ISODate;
}

const TIGHT_SHARE = 0.15;

/** Spendable minus expected income: what a wallet really holds for paying things now. */
function realMoney(b: { liquid: number; fronted: number; owed_internal: number; owed: number }) {
  return b.liquid + b.fronted + b.owed_internal + b.owed;
}

/** Average monthly spending in essential wallets over the last 3 full months (bills excluded). */
export function essentialMonthlyAverage(db: DB, asOf: ISODate = today()): number {
  const ids = db.select({ id: wallets.id }).from(wallets).where(eq(wallets.role, 'essential')).all().map((w) => w.id);
  if (!ids.length) return 0;
  const current = monthKey(asOf);
  const from = monthStart(addMonthKey(current, -3));
  const to = monthStart(current);
  const rows = db
    .select()
    .from(entries)
    .where(and(inArray(entries.type, ['expense', 'refund']), inArray(entries.walletId, ids), isNull(entries.occurrenceId), gte(entries.occurredOn, from), lt(entries.occurredOn, to)))
    .all();
  const reversed = reversedEntryIds(db, rows.map((r) => r.id));
  let total = 0;
  const months = new Set<string>();
  for (const r of rows) {
    if (reversed.has(r.id)) continue;
    total += r.type === 'refund' ? -r.amount : r.amount;
    months.add(r.occurredOn.slice(0, 7));
  }
  // Before the app: labeled bank history in those wallets.
  for (const h of db
    .select()
    .from(historyTxns)
    .where(and(inArray(historyTxns.kind, ['expense', 'refund']), inArray(historyTxns.walletId, ids), gte(historyTxns.occurredOn, from), lt(historyTxns.occurredOn, to)))
    .all()) {
    total += (h.kind === 'refund' ? -1 : 1) * (h.amount ?? 0);
    months.add(h.occurredOn.slice(0, 7));
  }
  return months.size ? Math.round(total / months.size) : 0;
}

/** Essential spending already done this month (to not count it again). */
function essentialSpentThisMonth(db: DB, asOf: ISODate): number {
  const ids = db.select({ id: wallets.id }).from(wallets).where(eq(wallets.role, 'essential')).all().map((w) => w.id);
  if (!ids.length) return 0;
  const rows = db
    .select()
    .from(entries)
    .where(and(inArray(entries.type, ['expense', 'refund']), inArray(entries.walletId, ids), isNull(entries.occurrenceId), gte(entries.occurredOn, monthStart(monthKey(asOf)))))
    .all();
  const reversed = reversedEntryIds(db, rows.map((r) => r.id));
  return rows.filter((r) => !reversed.has(r.id)).reduce((s, r) => s + (r.type === 'refund' ? -r.amount : r.amount), 0);
}

export function cushion(db: DB, asOf: ISODate = today()): Cushion {
  const horizon = monthEnd(addMonthKey(monthKey(asOf), 1));

  // ---- have ----
  const roles = new Map(db.select({ id: wallets.id, role: wallets.role }).from(wallets).all().map((w) => [w.id, w.role]));
  let everyday = 0;
  let reserve = 0;
  walletBuckets(db).forEach((b, id) => {
    if (roles.get(id) === 'reserve') reserve += realMoney(b);
    else everyday += realMoney(b);
  });
  for (const inv of db.select().from(investments).where(and(eq(investments.kind, 'soft'), sql`${investments.closedAt} is null`)).all()) {
    reserve += currentValue(db, inv.id, asOf);
  }

  // ---- need: scheduled ----
  const kinds = ['bill', 'installment'] as const;
  let scheduled = 0;
  let scheduledCount = 0;
  const active = new Set<number>();
  for (const { o } of db
    .select({ o: occurrences, k: schedules.kind })
    .from(occurrences)
    .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
    .where(and(eq(occurrences.status, 'due'), inArray(schedules.kind, [...kinds])))
    .all()) {
    scheduled += o.expectedAmount;
    scheduledCount++;
    active.add(o.scheduleId);
  }
  for (const u of upcoming(db, Math.max(0, diffDays(asOf, horizon)), asOf)) {
    if (!(kinds as readonly string[]).includes(u.schedule.kind)) continue;
    scheduled += u.amount;
    scheduledCount++;
    active.add(u.schedule.id);
  }

  // ---- need: essentials ----
  const essentialsMonthly = essentialMonthlyAverage(db, asOf);
  const essentials = Math.max(0, essentialsMonthly - essentialSpentThisMonth(db, asOf)) + essentialsMonthly;

  const needed = scheduled + essentials;
  const safeToSpend = everyday - needed;
  const spareWithReserve = everyday + reserve - needed;
  const status: CushionStatus =
    safeToSpend >= 0 ? (needed > 0 && safeToSpend < needed * TIGHT_SHARE ? 'tight' : 'covered') : spareWithReserve >= 0 ? 'reserve' : 'short';

  // ---- runway: months of fixed costs (recurring bills/installments per month + essentials) ----
  let monthlyBills = 0;
  // Only schedules still running (something due or coming up), so finished installment plans don't count.
  for (const s of db.select().from(schedules).where(and(isNull(schedules.archivedAt), inArray(schedules.kind, [...kinds]))).all()) {
    if (!active.has(s.id)) continue;
    monthlyBills += (expectedAmount(db, s, 0) * perYear(parseRule(s.rule))) / 12;
  }
  monthlyBills = Math.round(monthlyBills);
  const monthlyFixed = monthlyBills + essentialsMonthly;
  const runwayMonths = monthlyFixed > 0 ? Math.max(0, (everyday + reserve) / monthlyFixed) : null;

  return { everyday, reserve, scheduled, scheduledCount, essentials, essentialsMonthly, needed, safeToSpend, spareWithReserve, status, monthlyBills, monthlyFixed, runwayMonths, horizon };
}
