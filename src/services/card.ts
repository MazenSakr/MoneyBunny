import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { accounts, entries, occurrences, postings, schedules } from '../db/schema';
import { diffDays, ISODate, toISODate, today } from '../domain/dates';
import { DB, logEvent, now, reversedEntryIds } from './core';

/**
 * Credit card health. The bank auto-pays the last statement on the due date; anything
 * left unpaid after that accrues interest. We don't model the interest itself, but
 * paying less than the full statement is flagged as a serious issue.
 */

/** Sets the card's statement. A repeat of the same amount (reminder SMS) keeps the original date. */
export function setStatement(db: DB, cardAccountId: number, amount: number, opts: { at?: number; dueDate?: ISODate | null } = {}) {
  const card = db.select().from(accounts).where(eq(accounts.id, cardAccountId)).get();
  if (!card) return;
  const same = card.statementAmount === amount && card.statementSetAt != null;
  db.update(accounts)
    .set({
      statementAmount: amount,
      statementSetAt: same ? card.statementSetAt : opts.at ?? now(),
      statementDueDate: opts.dueDate ?? (same ? card.statementDueDate : null),
    })
    .where(eq(accounts.id, cardAccountId))
    .run();
  // A card payment that's already due picks up the new amount too.
  db.update(occurrences)
    .set({ expectedAmount: amount })
    .where(
      and(
        eq(occurrences.status, 'due'),
        sql`${occurrences.scheduleId} in (select id from schedules where kind = 'card_payment' and to_account_id = ${cardAccountId})`,
      ),
    )
    .run();
}

export type CardHealth = 'paid' | 'due' | 'partial' | 'overdue';

export interface CardStatus {
  cardAccountId: number;
  statement: number;
  paid: number;
  remaining: number;
  dueDate: ISODate | null;
  status: CardHealth;
  /** Not paid in full after the deadline (or a payment for this cycle came up short). */
  serious: boolean;
  daysLate: number;
}

export function cardStatus(db: DB, cardAccountId: number, asOf: ISODate = today()): CardStatus | null {
  const card = db.select().from(accounts).where(eq(accounts.id, cardAccountId)).get();
  if (!card || card.type !== 'credit_card' || !card.statementAmount) return null;
  const since = card.statementSetAt ?? 0;
  // Payments into the card, plus credits you put on it yourself (points, cashback): the bank takes
  // both off what the statement still asks for. Merchant refunds don't count; they go against new spending.
  const payments = db
    .select({ id: entries.id, amount: postings.amount })
    .from(postings)
    .innerJoin(entries, eq(entries.id, postings.entryId))
    .where(and(eq(postings.accountId, cardAccountId), sql`${postings.amount} > 0`, inArray(entries.type, ['transfer_account', 'income', 'deposit']), gte(entries.occurredAt, since)))
    .all();
  const reversed = reversedEntryIds(db, payments.map((p) => p.id));
  const paid = payments.filter((p) => !reversed.has(p.id)).reduce((s, p) => s + p.amount, 0);
  // Under EGP 1 left is rounding (e.g. a statement typed as 11,056 for 11,055.81), not a debt.
  const left = card.statementAmount - paid;
  const remaining = left < 100 ? 0 : left;

  // This cycle's scheduled payment: the first card payment due on/after the statement.
  const sinceDay = toISODate(since);
  const cycle = db
    .select({ o: occurrences })
    .from(occurrences)
    .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
    .where(and(eq(schedules.kind, 'card_payment'), eq(schedules.toAccountId, cardAccountId), gte(occurrences.dueDate, sinceDay)))
    .orderBy(occurrences.dueDate)
    .limit(1)
    .get()?.o;
  const dueDate = card.statementDueDate ?? cycle?.dueDate ?? null;

  let status: CardHealth = 'due';
  if (remaining === 0) status = 'paid';
  else if (cycle && cycle.status !== 'due' && paid > 0) status = 'partial';
  else if (dueDate && asOf > dueDate) status = 'overdue';
  const daysLate = dueDate && remaining > 0 ? Math.max(0, diffDays(dueDate, asOf)) : 0;
  return { cardAccountId, statement: card.statementAmount, paid, remaining, dueDate, status, serious: status === 'partial' || status === 'overdue', daysLate };
}

export function allCardIssues(db: DB, asOf: ISODate = today()): CardStatus[] {
  return db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.type, 'credit_card'), isNull(accounts.archivedAt)))
    .all()
    .map((a) => cardStatus(db, a.id, asOf))
    .filter((s): s is CardStatus => !!s && s.serious);
}

/** Records (for later analysis) that a card payment came up short of the statement. */
export function noteShortPayment(db: DB, cardAccountId: number, statement: number, paid: number) {
  if (paid >= statement) return;
  logEvent(db, 'card_paid_less_than_statement', 'accounts', cardAccountId, { statement, paid, shortfall: statement - paid });
}
