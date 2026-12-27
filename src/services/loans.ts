import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { contacts, loans, postings } from '../db/schema';
import { allocateProportional } from '../domain/allocate';
import { formatAmount } from '../domain/money';
import { AppError, DB, logEvent, now, postEntry, PostingInput, tx, walletBuckets, activeWalletIds } from './core';
import { assertCanSpend } from './ops';
import { systemCategoryId } from './setup';
import { splitIncome } from './plan';

export function getOrCreateContact(db: DB, name: string): number {
  const clean = name.trim();
  if (!clean) throw new AppError('Enter a name.');
  const existing = db
    .select()
    .from(contacts)
    .where(sql`lower(${contacts.name}) = lower(${clean})`)
    .get();
  if (existing) {
    if (existing.archivedAt) db.update(contacts).set({ archivedAt: null }).where(eq(contacts.id, existing.id)).run();
    return existing.id;
  }
  return db.insert(contacts).values({ name: clean, createdAt: now() }).returning({ id: contacts.id }).get().id;
}

/** Outstanding amount per wallet for a loan (positive numbers). */
export function loanParts(db: DB, loanId: number): Map<number, number> {
  const rows = db
    .select({ walletId: postings.walletId, total: sql<number>`sum(${postings.amount})` })
    .from(postings)
    .where(and(eq(postings.loanId, loanId), isNotNull(postings.walletId), sql`${postings.bucket} in ('lent','owed')`))
    .groupBy(postings.walletId)
    .all();
  return new Map(rows.map((r) => [r.walletId!, Math.abs(Number(r.total))]).filter(([, v]) => v !== 0) as [number, number][]);
}

export function loanOutstanding(db: DB, loanId: number): number {
  let s = 0;
  loanParts(db, loanId).forEach((v) => (s += v));
  return s;
}

function closeIfSettled(db: DB, loanId: number) {
  if (loanOutstanding(db, loanId) === 0) {
    db.update(loans).set({ closedAt: now() }).where(eq(loans.id, loanId)).run();
    logEvent(db, 'loan_closed', 'loans', loanId);
  }
}

/**
 * Lend money: taken from every wallet in proportion to its liquid balance.
 * `existing` records a loan made before using the app (no cash moves now).
 */
export function lend(db: DB, i: { contactId: number; amount: number; accountId?: number | null; at: number; dueDate?: string | null; note?: string | null; existing?: boolean; smsId?: number | null; allowOverspend?: boolean }) {
  if (!Number.isInteger(i.amount) || i.amount <= 0) throw new AppError('Amount must be more than zero.');
  return tx(db, (t) => {
    const buckets = walletBuckets(t);
    const ids = activeWalletIds(t);
    const weights = ids.map((id) => Math.max(0, buckets.get(id)?.liquid ?? 0));
    if (!i.existing) {
      if (!i.accountId) throw new AppError('Pick the account the money left from.');
      if (!i.allowOverspend && !i.smsId) assertCanSpend(t, i.amount);
    }
    let parts: number[];
    if (weights.every((w) => w === 0)) {
      // Every wallet is empty (you're spending ahead): split it the way your next income will refill them.
      const plan = new Map(splitIncome(t, i.amount).splits.map((x) => [x.walletId, x.amount]));
      parts = ids.map((id) => plan.get(id) ?? 0);
      if (parts.reduce((a, b) => a + b, 0) !== i.amount) parts = allocateProportional(i.amount, ids.map(() => 1));
    } else parts = allocateProportional(i.amount, weights);
    const loanId = t
      .insert(loans)
      .values({ contactId: i.contactId, direction: 'lent', dueDate: i.dueDate ?? null, note: i.note ?? null, createdAt: now() })
      .returning({ id: loans.id })
      .get().id;
    const list: PostingInput[] = ids.flatMap((walletId, k): PostingInput[] =>
      parts[k] === 0
        ? []
        : [
            { walletId, bucket: 'lent' as const, loanId, amount: parts[k] },
            ...(i.existing ? [] : [{ walletId, bucket: 'liquid' as const, amount: -parts[k] }]),
          ],
    );
    if (!i.existing) list.push({ accountId: i.accountId!, amount: -i.amount });
    postEntry(t, { type: 'lend', occurredAt: i.at, amount: i.amount, accountId: i.existing ? null : i.accountId, contactId: i.contactId, loanId, note: i.note ?? null, title: i.existing ? 'Existing loan' : null, smsId: i.smsId ?? null }, list);
    return loanId;
  });
}

/** Repayment of money you lent: back to the wallets in the original ratio. */
export function repayLent(db: DB, i: { loanId: number; amount: number; accountId: number; at: number; note?: string | null; smsId?: number | null }) {
  return tx(db, (t) => {
    const loan = t.select().from(loans).where(eq(loans.id, i.loanId)).get();
    if (!loan || loan.direction !== 'lent') throw new Error('Not a lent loan');
    const parts = loanParts(t, i.loanId);
    const outstanding = [...parts.values()].reduce((a, b) => a + b, 0);
    if (i.amount <= 0) throw new AppError('Amount must be more than zero.');
    if (i.amount > outstanding) throw new AppError(`Only EGP ${formatAmount(outstanding)} is outstanding.`);
    const ids = [...parts.keys()];
    const alloc = allocateProportional(i.amount, ids.map((id) => parts.get(id)!));
    const list = ids.flatMap((walletId, k) => [
      { walletId, bucket: 'lent' as const, loanId: i.loanId, amount: -alloc[k] },
      { walletId, bucket: 'liquid' as const, amount: alloc[k] },
    ]);
    const id = postEntry(t, { type: 'lend_repay', occurredAt: i.at, amount: i.amount, accountId: i.accountId, contactId: loan.contactId, loanId: i.loanId, note: i.note ?? null, smsId: i.smsId ?? null }, [
      ...list,
      { accountId: i.accountId, amount: i.amount },
    ]);
    closeIfSettled(t, i.loanId);
    return id;
  });
}

export function writeOffLent(db: DB, i: { loanId: number; at: number; note?: string | null }) {
  return tx(db, (t) => {
    const loan = t.select().from(loans).where(eq(loans.id, i.loanId)).get();
    if (!loan || loan.direction !== 'lent') throw new Error('Not a lent loan');
    const parts = loanParts(t, i.loanId);
    const outstanding = [...parts.values()].reduce((a, b) => a + b, 0);
    if (outstanding === 0) throw new AppError('Nothing left to write off.');
    const id = postEntry(
      t,
      { type: 'lend_writeoff', occurredAt: i.at, amount: outstanding, contactId: loan.contactId, loanId: i.loanId, categoryId: systemCategoryId(t, 'badDebt'), note: i.note ?? null },
      [...parts.entries()].map(([walletId, v]) => ({ walletId, bucket: 'lent' as const, loanId: i.loanId, amount: -v })),
    );
    closeIfSettled(t, i.loanId);
    return id;
  });
}

/** You borrowed cash from someone into a wallet. */
export function borrowCash(db: DB, i: { contactId: number; walletId: number; accountId: number; amount: number; at: number; dueDate?: string | null; note?: string | null }) {
  if (i.amount <= 0) throw new AppError('Amount must be more than zero.');
  return tx(db, (t) => {
    const loanId = t
      .insert(loans)
      .values({ contactId: i.contactId, direction: 'owed', walletId: i.walletId, dueDate: i.dueDate ?? null, note: i.note ?? null, createdAt: now() })
      .returning({ id: loans.id })
      .get().id;
    postEntry(t, { type: 'owe', occurredAt: i.at, amount: i.amount, walletId: i.walletId, accountId: i.accountId, contactId: i.contactId, loanId, note: i.note ?? null }, [
      { walletId: i.walletId, bucket: 'liquid', amount: i.amount },
      { walletId: i.walletId, bucket: 'owed', loanId, amount: -i.amount },
      { accountId: i.accountId, amount: i.amount },
    ]);
    return loanId;
  });
}

/** Pay back money you owe. Comes out of the wallet the debt belongs to. */
export function repayOwed(db: DB, i: { loanId: number; amount: number; accountId: number; at: number; note?: string | null }) {
  return tx(db, (t) => {
    const loan = t.select().from(loans).where(eq(loans.id, i.loanId)).get();
    if (!loan || loan.direction !== 'owed') throw new Error('Not an owed loan');
    const parts = loanParts(t, i.loanId);
    const outstanding = [...parts.values()].reduce((a, b) => a + b, 0);
    if (i.amount <= 0) throw new AppError('Amount must be more than zero.');
    if (i.amount > outstanding) throw new AppError(`You only owe EGP ${formatAmount(outstanding)}.`);
    assertCanSpend(t, i.amount);
    const ids = [...parts.keys()];
    const alloc = allocateProportional(i.amount, ids.map((id) => parts.get(id)!));
    const id = postEntry(t, { type: 'owe_repay', occurredAt: i.at, amount: i.amount, accountId: i.accountId, contactId: loan.contactId, loanId: i.loanId, walletId: loan.walletId, note: i.note ?? null }, [
      ...ids.flatMap((walletId, k) => [
        { walletId, bucket: 'owed' as const, loanId: i.loanId, amount: alloc[k] },
        { walletId, bucket: 'liquid' as const, amount: -alloc[k] },
      ]),
      { accountId: i.accountId, amount: -i.amount },
    ]);
    closeIfSettled(t, i.loanId);
    return id;
  });
}

/** They told you not to pay them back. */
export function forgiveOwed(db: DB, i: { loanId: number; at: number; note?: string | null }) {
  return tx(db, (t) => {
    const loan = t.select().from(loans).where(eq(loans.id, i.loanId)).get();
    if (!loan || loan.direction !== 'owed') throw new Error('Not an owed loan');
    const parts = loanParts(t, i.loanId);
    const outstanding = [...parts.values()].reduce((a, b) => a + b, 0);
    if (outstanding === 0) throw new AppError('Nothing outstanding.');
    const id = postEntry(
      t,
      { type: 'owe_forgiven', occurredAt: i.at, amount: outstanding, contactId: loan.contactId, loanId: i.loanId, walletId: loan.walletId, note: i.note ?? null },
      [...parts.entries()].map(([walletId, v]) => ({ walletId, bucket: 'owed' as const, loanId: i.loanId, amount: v })),
    );
    closeIfSettled(t, i.loanId);
    return id;
  });
}
