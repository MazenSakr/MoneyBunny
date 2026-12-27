import { and, asc, eq, isNull, or, lte, sql } from 'drizzle-orm';
import { accounts, entries, installmentPlans, investments, occurrences, postings, Schedule, ScheduleKind, schedules, wallets } from '../db/schema';
import { splitEqual } from '../domain/allocate';
import { addDays, addMonthKey, diffDays, ISODate, monthEnd, monthKey, monthStart, noonOf, startOfDayMs, today } from '../domain/dates';
import { Bounds, nextOccurrence, occurrencesBetween, occurrencesUntil, parseRule, Rule } from '../domain/recurrence';
import { AppError, DB, getSetting, logAudit, logEvent, now, postEntry, setSetting, tx, walletBuckets } from './core';
import { addExpense, transferAccount, transferWallet } from './ops';
import { redeem } from './investments';
import { cardStatus, noteShortPayment } from './card';
import { splitIncome } from './plan';

export const INCOME_LIKE: ScheduleKind[] = ['income', 'investment_payout'];

export interface ScheduleInput {
  kind: ScheduleKind;
  name: string;
  amount: number;
  rule: Rule;
  startDate: ISODate;
  endDate?: ISODate | null;
  count?: number | null;
  mode: 'auto' | 'confirm';
  walletId?: number | null;
  categoryId?: number | null;
  accountId?: number | null;
  toAccountId?: number | null;
  note?: string | null;
}

function validate(i: ScheduleInput) {
  if (!i.name.trim()) throw new AppError('Give it a name.');
  if (i.kind !== 'card_payment' && (!Number.isInteger(i.amount) || i.amount <= 0)) throw new AppError('Amount must be more than zero.');
  if ((i.kind === 'bill' || i.kind === 'installment') && !i.walletId) throw new AppError('Pick a wallet.');
  if (!i.accountId) throw new AppError('Pick an account.');
  if (i.kind === 'card_payment' && !i.toAccountId) throw new AppError('Pick the card.');
}

export function createSchedule(db: DB, i: ScheduleInput): number {
  validate(i);
  const id = db
    .insert(schedules)
    .values({ ...i, name: i.name.trim(), rule: JSON.stringify(i.rule), createdAt: now() })
    .returning({ id: schedules.id })
    .get().id;
  logAudit(db, 'schedules', id, null, i);
  return id;
}

export function updateSchedule(db: DB, id: number, i: ScheduleInput) {
  validate(i);
  const before = db.select().from(schedules).where(eq(schedules.id, id)).get();
  db.update(schedules)
    .set({ ...i, name: i.name.trim(), rule: JSON.stringify(i.rule) })
    .where(eq(schedules.id, id))
    .run();
  logAudit(db, 'schedules', id, before, i);
}

export function archiveSchedule(db: DB, id: number) {
  db.update(schedules).set({ archivedAt: now() }).where(eq(schedules.id, id)).run();
  logAudit(db, 'schedules', id, null, { archived: true });
}

export function boundsOf(s: Schedule): Bounds {
  return { start: s.startDate, end: s.endDate, count: s.count };
}

/** Expected amount of the seq-th occurrence. */
export function expectedAmount(db: DB, s: Schedule, seq: number): number {
  if (s.kind === 'installment' && s.installmentPlanId) {
    const plan = db.select().from(installmentPlans).where(eq(installmentPlans.id, s.installmentPlanId)).get();
    if (plan) return splitEqual(plan.total - plan.downPayment, plan.count)[seq] ?? s.amount;
  }
  if (s.kind === 'card_payment' && s.toAccountId) {
    const card = db.select().from(accounts).where(eq(accounts.id, s.toAccountId)).get();
    // What's still left of the statement after earlier payments and credits.
    return cardStatus(db, s.toAccountId)?.remaining ?? card?.statementAmount ?? s.amount;
  }
  if (s.kind === 'investment_maturity' && s.investmentId) {
    const r = db
      .select({ total: sql<number>`coalesce(sum(${postings.amount}), 0)` })
      .from(postings)
      .where(and(eq(postings.investmentId, s.investmentId), sql`${postings.bucket} in ('soft_invested','hard_invested')`))
      .get();
    return Number(r?.total ?? s.amount);
  }
  return s.amount;
}

// ---------- installments ----------
export interface InstallmentInput {
  name: string;
  total: number;
  downPayment: number;
  count: number;
  rule: Rule;
  firstDueDate: ISODate;
  walletId: number;
  categoryId?: number | null;
  accountId: number;
  mode: 'auto' | 'confirm';
  downPaymentAt: number;
}

export function createInstallmentPlan(db: DB, i: InstallmentInput): number {
  if (!i.name.trim()) throw new AppError('Give it a name.');
  if (i.total <= 0) throw new AppError('Total must be more than zero.');
  if (i.downPayment < 0 || i.downPayment >= i.total) throw new AppError('Down payment must be less than the total.');
  if (!Number.isInteger(i.count) || i.count < 1) throw new AppError('Number of installments must be at least 1.');
  return tx(db, (t) => {
    let downPaymentEntryId: number | null = null;
    if (i.downPayment > 0)
      downPaymentEntryId = addExpense(t, {
        walletId: i.walletId,
        categoryId: i.categoryId,
        accountId: i.accountId,
        amount: i.downPayment,
        at: i.downPaymentAt,
        title: `${i.name.trim()} · down payment`,
      });
    const planId = t
      .insert(installmentPlans)
      .values({
        name: i.name.trim(),
        total: i.total,
        downPayment: i.downPayment,
        count: i.count,
        walletId: i.walletId,
        categoryId: i.categoryId ?? null,
        accountId: i.accountId,
        downPaymentEntryId,
        createdAt: now(),
      })
      .returning({ id: installmentPlans.id })
      .get().id;
    const sid = createSchedule(t, {
      kind: 'installment',
      name: i.name,
      amount: splitEqual(i.total - i.downPayment, i.count)[0],
      rule: i.rule,
      startDate: i.firstDueDate,
      count: i.count,
      mode: i.mode,
      walletId: i.walletId,
      categoryId: i.categoryId ?? null,
      accountId: i.accountId,
    });
    t.update(schedules).set({ installmentPlanId: planId }).where(eq(schedules.id, sid)).run();
    return planId;
  });
}

// ---------- materializing occurrences ----------
/** Income schedules with a wallet go straight into it; everything else follows the plan. */
const directWallet = (s: Schedule) => (s.kind === 'income' ? s.walletId : null);

function postExpected(db: DB, s: Schedule, occId: number, amount: number, due: ISODate) {
  if (amount <= 0) return null;
  const { versionId, splits } = splitIncome(db, amount, undefined, directWallet(s));
  return postEntry(
    db,
    { type: 'income_expected', occurredAt: noonOf(due), occurredOn: due, amount, accountId: s.accountId, walletId: directWallet(s), planVersionId: versionId, occurrenceId: occId, investmentId: s.investmentId, title: s.name },
    splits.map((x) => ({ walletId: x.walletId, bucket: 'pending' as const, amount: x.amount })),
  );
}

export interface ResolveInput {
  amount: number;
  date: ISODate;
  accountId?: number | null;
}

/** Turns a due occurrence into a real entry (used for both auto and manual confirmation). */
export function confirmOccurrence(db: DB, occId: number, r: ResolveInput, via: 'auto' | 'user' = 'user'): number | null {
  return tx(db, (t) => {
    const occ = t.select().from(occurrences).where(eq(occurrences.id, occId)).get();
    if (!occ) throw new Error('Occurrence not found');
    if (occ.status !== 'due') throw new AppError('This was already handled.');
    const s = t.select().from(schedules).where(eq(schedules.id, occ.scheduleId)).get()!;
    if (!Number.isInteger(r.amount) || r.amount < 0) throw new AppError('Amount cannot be negative.');
    const at = r.date === today() && via === 'user' ? now() : noonOf(r.date);
    const accountId = r.accountId ?? s.accountId!;
    let entryId: number | null = null;

    if (INCOME_LIKE.includes(s.kind)) {
      // Swap the pending split for real liquid, re-split with the same plan version.
      const pendingRows = occ.pendingEntryId ? t.select().from(postings).where(eq(postings.entryId, occ.pendingEntryId)).all() : [];
      const pendingEntry = occ.pendingEntryId ? t.select().from(entries).where(eq(entries.id, occ.pendingEntryId)).get() : null;
      const { versionId, splits } = splitIncome(t, r.amount, pendingEntry?.planVersionId ?? undefined, directWallet(s));
      if (r.amount > 0 || pendingRows.length)
        entryId = postEntry(
          t,
          {
            type: s.kind === 'investment_payout' ? 'payout' : 'income',
            occurredAt: at,
            amount: r.amount,
            accountId,
            walletId: directWallet(s),
            planVersionId: versionId,
            occurrenceId: occ.id,
            investmentId: s.investmentId,
            title: s.name,
          },
          [
            ...pendingRows.map((p) => ({ walletId: p.walletId, bucket: 'pending' as const, amount: -p.amount })),
            ...splits.map((x) => ({ walletId: x.walletId, bucket: 'liquid' as const, amount: x.amount })),
            { accountId, amount: r.amount },
          ],
        );
    } else if (r.amount === 0) {
      entryId = null;
    } else if (s.kind === 'bill' || s.kind === 'installment') {
      entryId = addExpense(t, {
        walletId: s.walletId!,
        categoryId: s.categoryId,
        accountId,
        amount: r.amount,
        at,
        title: s.kind === 'installment' ? `${s.name} · ${occ.seq + 1}/${s.count ?? '?'}` : s.name,
        occurrenceId: occ.id,
        enforceLimit: false,
      });
    } else if (s.kind === 'card_payment') {
      // Judge it against what's still left of the statement, not the whole statement.
      const left = cardStatus(t, s.toAccountId!)?.remaining ?? occ.expectedAmount;
      entryId = transferAccount(t, { fromAccountId: accountId, toAccountId: s.toAccountId!, amount: r.amount, at, title: s.name, occurrenceId: occ.id });
      if (left > 0) noteShortPayment(t, s.toAccountId!, left, r.amount);
    } else if (s.kind === 'investment_maturity') {
      entryId = redeem(t, { investmentId: s.investmentId!, received: r.amount, accountId, at, full: true, type: 'maturity', occurrenceId: occ.id });
    }

    t.update(occurrences).set({ status: 'confirmed', entryId, resolvedAt: now() }).where(eq(occurrences.id, occ.id)).run();
    logEvent(t, via === 'auto' ? 'occurrence_auto_posted' : 'occurrence_confirmed', 'occurrences', occ.id, {
      expected: occ.expectedAmount,
      actual: r.amount,
      dueDate: occ.dueDate,
      date: r.date,
      delayDays: Math.round((noonOf(r.date) - noonOf(occ.dueDate)) / 86400000),
    });
    return entryId;
  });
}

/** It never came / won't be paid. Income-like occurrences remove their pending money. */
export function writeOffOccurrence(db: DB, occId: number, note?: string | null) {
  tx(db, (t) => {
    const occ = t.select().from(occurrences).where(eq(occurrences.id, occId)).get();
    if (!occ || occ.status !== 'due') throw new AppError('This was already handled.');
    const s = t.select().from(schedules).where(eq(schedules.id, occ.scheduleId)).get()!;
    let entryId: number | null = null;
    if (occ.pendingEntryId) {
      const rows = t.select().from(postings).where(eq(postings.entryId, occ.pendingEntryId)).all();
      entryId = postEntry(
        t,
        { type: 'income_writeoff', occurredAt: now(), amount: occ.expectedAmount, occurrenceId: occ.id, title: s.name, note: note ?? null },
        rows.map((p) => ({ walletId: p.walletId, bucket: 'pending' as const, amount: -p.amount })),
      );
    }
    t.update(occurrences)
      .set({ status: INCOME_LIKE.includes(s.kind) ? 'written_off' : 'skipped', entryId, resolvedAt: now() })
      .where(eq(occurrences.id, occ.id))
      .run();
    logEvent(t, 'occurrence_written_off', 'occurrences', occ.id, { note });
  });
}

export function snoozeOccurrence(db: DB, occId: number, until: ISODate) {
  db.update(occurrences).set({ snoozedUntil: until }).where(eq(occurrences.id, occId)).run();
  logEvent(db, 'occurrence_snoozed', 'occurrences', occId, { until });
}

/**
 * How to treat occurrences that are already due when a schedule is created:
 * - normal: like any catch-up (confirm ones wait in Needs attention, auto ones post)
 * - paid_now: it happened and isn't logged yet, so log it now
 * - already_logged: you logged it yourself before adding the schedule, so skip it (no double count)
 */
export type PastHandling = 'normal' | 'paid_now' | 'already_logged';

function materializeSchedule(db: DB, s: Schedule, asOf: ISODate, handling: PastHandling = 'normal'): number {
  const occs = occurrencesUntil(parseRule(s.rule), boundsOf(s), asOf);
  if (!occs.length) return 0;
  const existing = new Set(db.select({ d: occurrences.dueDate }).from(occurrences).where(eq(occurrences.scheduleId, s.id)).all().map((r) => r.d));
  let created = 0;
  for (const o of occs) {
    if (existing.has(o.date)) continue;
    tx(db, (t) => {
      const expected = expectedAmount(t, s, o.seq);
      if (handling === 'already_logged') {
        const occId = t
          .insert(occurrences)
          .values({ scheduleId: s.id, dueDate: o.date, seq: o.seq, expectedAmount: expected, status: 'skipped', createdAt: now(), resolvedAt: now() })
          .returning({ id: occurrences.id })
          .get().id;
        logEvent(t, 'occurrence_already_logged', 'occurrences', occId, { scheduleId: s.id, dueDate: o.date });
        return;
      }
      const occId = t
        .insert(occurrences)
        .values({ scheduleId: s.id, dueDate: o.date, seq: o.seq, expectedAmount: expected, status: 'due', createdAt: now() })
        .returning({ id: occurrences.id })
        .get().id;
      logEvent(t, 'occurrence_created', 'occurrences', occId, { scheduleId: s.id, dueDate: o.date, expected });
      if (INCOME_LIKE.includes(s.kind)) {
        const pid = postExpected(t, s, occId, expected, o.date);
        if (pid) t.update(occurrences).set({ pendingEntryId: pid }).where(eq(occurrences.id, occId)).run();
      }
      if (handling === 'paid_now' && expected > 0) confirmOccurrence(t, occId, { amount: expected, date: o.date });
      else if (s.mode === 'auto') {
        if (expected > 0) confirmOccurrence(t, occId, { amount: expected, date: o.date }, 'auto');
        else t.update(occurrences).set({ status: 'skipped', resolvedAt: now() }).where(eq(occurrences.id, occId)).run();
      }
    });
    created++;
  }
  return created;
}

/** Creates every occurrence due up to `asOf`. Idempotent. Auto ones are posted immediately. */
export function materialize(db: DB, asOf: ISODate = today()): number {
  let created = 0;
  for (const s of db.select().from(schedules).where(isNull(schedules.archivedAt)).all()) created += materializeSchedule(db, s, asOf);
  return created;
}

/** Catch a just-created schedule up to today, applying your answer about payments already due. */
export function catchUpNewSchedule(db: DB, scheduleId: number, handling: PastHandling, asOf: ISODate = today()): number {
  const s = db.select().from(schedules).where(eq(schedules.id, scheduleId)).get();
  return s ? materializeSchedule(db, s, asOf, handling) : 0;
}

/** How many occurrences of a not-yet-saved schedule would already be due (to ask about them). */
export function dueAlready(rule: Rule, bounds: Bounds, asOf: ISODate = today()): number {
  return occurrencesUntil(rule, bounds, asOf).length;
}

// ---------- monthly rollover ----------
/** On each new calendar month, move each opted-in wallet's leftover liquid into its target. */
export function runRollovers(db: DB, asOf: ISODate = today()): number {
  const current = monthKey(asOf);
  let last = getSetting(db, 'lastRolloverMonth');
  if (!last) {
    setSetting(db, 'lastRolloverMonth', current);
    return 0;
  }
  let posted = 0;
  while (last < current) {
    const next = addMonthKey(last, 1);
    const boundary = startOfDayMs(monthStart(next));
    tx(db, (t) => {
      const opted = t
        .select()
        .from(wallets)
        .where(and(isNull(wallets.archivedAt), sql`${wallets.rolloverToWalletId} is not null`))
        .all();
      if (opted.length) {
        const asOfBoundary = walletBuckets(t, boundary);
        for (const w of opted) {
          const target = t.select().from(wallets).where(eq(wallets.id, w.rolloverToWalletId!)).get();
          if (!target || target.archivedAt || target.id === w.id) continue;
          const nowLiquid = walletBuckets(t).get(w.id)?.liquid ?? 0;
          const amount = Math.min(asOfBoundary.get(w.id)?.liquid ?? 0, nowLiquid);
          if (amount <= 0) continue;
          transferWallet(t, { fromWalletId: w.id, toWalletId: target.id, amount, at: boundary - 1, type: 'rollover', note: `Leftover of ${last}` });
          posted++;
        }
      }
      setSetting(t, 'lastRolloverMonth', next);
    });
    last = next;
  }
  return posted;
}

/** Everything the app does on open / on a timer. */
export function catchUp(db: DB, asOf: ISODate = today()) {
  const rolled = runRollovers(db, asOf);
  const created = materialize(db, asOf);
  return { rolled, created };
}

// ---------- read models ----------
export interface DueItem {
  occurrence: typeof occurrences.$inferSelect;
  schedule: Schedule;
}

export function dueItems(db: DB, asOf: ISODate = today()): DueItem[] {
  return db
    .select({ occurrence: occurrences, schedule: schedules })
    .from(occurrences)
    .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
    .where(and(eq(occurrences.status, 'due'), or(isNull(occurrences.snoozedUntil), lte(occurrences.snoozedUntil, asOf))))
    .orderBy(asc(occurrences.dueDate))
    .all();
}

export interface UpcomingItem {
  schedule: Schedule;
  date: ISODate;
  seq: number;
  amount: number;
}

/** Future (not yet materialized) occurrences in (from, from+days]. */
export function upcoming(db: DB, days = 30, from: ISODate = today()): UpcomingItem[] {
  const to = addDays(from, days);
  const out: UpcomingItem[] = [];
  for (const s of db.select().from(schedules).where(isNull(schedules.archivedAt)).all()) {
    for (const o of occurrencesBetween(parseRule(s.rule), boundsOf(s), addDays(from, 1), to)) {
      out.push({ schedule: s, date: o.date, seq: o.seq, amount: expectedAmount(db, s, o.seq) });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Next occurrence that hasn't been created yet (already-due ones live in Needs attention). */
export function nextDue(db: DB, s: Schedule, from: ISODate = today()) {
  const existing = new Set(db.select({ d: occurrences.dueDate }).from(occurrences).where(eq(occurrences.scheduleId, s.id)).all().map((r) => r.d));
  return nextOccurrence(parseRule(s.rule), boundsOf(s), from, existing);
}

/** Remaining future installments + bills in the current month per wallet (commitments). */
export function commitments(db: DB, from: ISODate = today()) {
  const byWallet = new Map<number, { installmentsLeft: number; billsThisMonth: number }>();
  const end = monthEnd(monthKey(from));
  for (const s of db.select().from(schedules).where(isNull(schedules.archivedAt)).all()) {
    if (!s.walletId) continue;
    const cur = byWallet.get(s.walletId) ?? { installmentsLeft: 0, billsThisMonth: 0 };
    if (s.kind === 'installment') {
      const rest = occurrencesUntil(parseRule(s.rule), boundsOf(s), '9999-12-31').filter((o) => o.date > from);
      cur.installmentsLeft += rest.reduce((sum, o) => sum + expectedAmount(db, s, o.seq), 0);
    }
    if (s.kind === 'bill') {
      const rest = occurrencesBetween(parseRule(s.rule), boundsOf(s), addDays(from, 1), end);
      cur.billsThisMonth += rest.reduce((sum, o) => sum + expectedAmount(db, s, o.seq), 0);
    }
    byWallet.set(s.walletId, cur);
  }
  return byWallet;
}

export function investmentOfSchedule(db: DB, s: Schedule) {
  return s.investmentId ? db.select().from(investments).where(eq(investments.id, s.investmentId)).get() : undefined;
}

/**
 * Bills and installments still to come out of your wallets this calendar month: the ones
 * due and not yet paid, plus every one scheduled up to month end. Card payments are left
 * out: card purchases already left your wallets when you made them.
 */
export function dueThisMonth(db: DB, asOf: ISODate = today()): { total: number; count: number } {
  const kinds: ScheduleKind[] = ['bill', 'installment'];
  let total = 0;
  let count = 0;
  const waiting = db
    .select({ occurrence: occurrences, schedule: schedules })
    .from(occurrences)
    .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
    .where(eq(occurrences.status, 'due'))
    .all();
  for (const { occurrence: o, schedule: s } of waiting) {
    if (!kinds.includes(s.kind)) continue;
    total += o.expectedAmount;
    count++;
  }
  const end = monthEnd(monthKey(asOf));
  for (const u of upcoming(db, Math.max(0, diffDays(asOf, end)), asOf)) {
    if (!kinds.includes(u.schedule.kind)) continue;
    total += u.amount;
    count++;
  }
  return { total, count };
}
