import { and, eq, isNull } from 'drizzle-orm';
import { entries, installmentPlans, investments, loans, occurrences, postings, schedules, wallets } from '../db/schema';
import { formatAmount } from '../domain/money';
import { AppError, DB, accountBalances, isReversed, logEvent, now, postEntry, PostingInput, totalLiquid, tx, walletBuckets } from './core';
import { splitIncome } from './plan';
import { systemCategoryId } from './setup';

function positive(amount: number, label = 'Amount') {
  if (!Number.isInteger(amount) || amount <= 0) throw new AppError(`${label} must be more than zero.`);
}

/**
 * Spending more than all your wallets hold means spending ahead on credit (the card covers it
 * until it's due). Thrown so the app can ask first; pass `allowOverspend` once you've confirmed.
 */
export class OverspendError extends AppError {
  constructor(
    readonly available: number,
    readonly amount: number,
  ) {
    super(`You have EGP ${formatAmount(available)} across your wallets, so this EGP ${formatAmount(amount)} goes past what you have.`);
  }
}

export function assertCanSpend(db: DB, amount: number) {
  const total = totalLiquid(db);
  if (amount > total) throw new OverspendError(total, amount);
}

export interface ExpenseInput {
  walletId: number;
  categoryId?: number | null;
  /** Account paid from. Omit when a contact paid on your behalf. */
  accountId?: number | null;
  amount: number;
  at: number;
  title?: string | null;
  note?: string | null;
  /** Someone else paid: you now owe them. */
  paidByContactId?: number | null;
  occurrenceId?: number | null;
  replacesEntryId?: number | null;
  /** Manual entries are limited to the liquid cash you have; reality-driven ones aren't. */
  enforceLimit?: boolean;
  /** The bank SMS this was logged from. */
  smsId?: number | null;
}

export function addExpense(db: DB, i: ExpenseInput): number {
  positive(i.amount);
  return tx(db, (t) => {
    const base = {
      type: 'expense' as const,
      occurredAt: i.at,
      amount: i.amount,
      walletId: i.walletId,
      categoryId: i.categoryId ?? null,
      title: i.title ?? null,
      note: i.note ?? null,
      occurrenceId: i.occurrenceId ?? null,
      replacesEntryId: i.replacesEntryId ?? null,
      smsId: i.smsId ?? null,
    };
    if (i.paidByContactId) {
      const loanId = t
        .insert(loans)
        .values({ contactId: i.paidByContactId, direction: 'owed', walletId: i.walletId, note: i.title ?? null, createdAt: now() })
        .returning({ id: loans.id })
        .get().id;
      return postEntry(t, { ...base, contactId: i.paidByContactId, loanId }, [{ walletId: i.walletId, bucket: 'owed', loanId, amount: -i.amount }]);
    }
    if (!i.accountId) throw new AppError('Pick the account you paid from.');
    if (i.enforceLimit !== false) assertCanSpend(t, i.amount);
    return postEntry(t, { ...base, accountId: i.accountId }, [
      { walletId: i.walletId, bucket: 'liquid', amount: -i.amount },
      { accountId: i.accountId, amount: -i.amount },
    ]);
  });
}

/** Money back for an earlier expense; returns to the same wallet and category. */
export function addRefund(db: DB, i: { walletId: number; categoryId?: number | null; accountId: number; amount: number; at: number; title?: string | null; note?: string | null }) {
  positive(i.amount);
  return postEntry(
    db,
    {
      type: 'refund',
      occurredAt: i.at,
      amount: i.amount,
      walletId: i.walletId,
      categoryId: i.categoryId ?? null,
      accountId: i.accountId,
      title: i.title ?? 'Refund',
      note: i.note ?? null,
    },
    [
      { walletId: i.walletId, bucket: 'liquid', amount: i.amount },
      { accountId: i.accountId, amount: i.amount },
    ],
  );
}

export interface IncomeInput {
  amount: number;
  accountId: number;
  at: number;
  title?: string | null;
  note?: string | null;
  type?: 'income' | 'payout';
  investmentId?: number | null;
  occurrenceId?: number | null;
  replacesEntryId?: number | null;
  smsId?: number | null;
  /** Put all of it into this wallet instead of splitting by the plan. */
  walletId?: number | null;
}

/** Income already received: split by the distribution plan (or into one wallet) as liquid. */
export function addIncome(db: DB, i: IncomeInput): number {
  positive(i.amount);
  return tx(db, (t) => {
    const { versionId, splits } = splitIncome(t, i.amount, undefined, i.walletId);
    return postEntry(
      t,
      {
        type: i.type ?? 'income',
        walletId: i.walletId ?? null,
        occurredAt: i.at,
        amount: i.amount,
        accountId: i.accountId,
        planVersionId: versionId,
        title: i.title ?? null,
        note: i.note ?? null,
        investmentId: i.investmentId ?? null,
        occurrenceId: i.occurrenceId ?? null,
        replacesEntryId: i.replacesEntryId ?? null,
        smsId: i.smsId ?? null,
      },
      [...splits.map((s) => ({ walletId: s.walletId, bucket: 'liquid' as const, amount: s.amount })), { accountId: i.accountId, amount: i.amount }],
    );
  });
}

/** Cash added directly to one wallet, bypassing the plan. */
export function addDeposit(db: DB, i: { walletId: number; accountId: number; amount: number; at: number; title?: string | null; note?: string | null; replacesEntryId?: number | null; smsId?: number | null }) {
  positive(i.amount);
  return postEntry(
    db,
    {
      type: 'deposit',
      occurredAt: i.at,
      amount: i.amount,
      walletId: i.walletId,
      accountId: i.accountId,
      title: i.title ?? null,
      note: i.note ?? null,
      replacesEntryId: i.replacesEntryId ?? null,
      smsId: i.smsId ?? null,
    },
    [
      { walletId: i.walletId, bucket: 'liquid', amount: i.amount },
      { accountId: i.accountId, amount: i.amount },
    ],
  );
}

export function transferWallet(db: DB, i: { fromWalletId: number; toWalletId: number; amount: number; at: number; note?: string | null; type?: 'transfer_wallet' | 'rollover'; replacesEntryId?: number | null }) {
  positive(i.amount);
  if (i.fromWalletId === i.toWalletId) throw new AppError('Pick two different wallets.');
  return tx(db, (t) => {
    const available = walletBuckets(t).get(i.fromWalletId)?.liquid ?? 0;
    if (i.amount > available) throw new AppError(`That wallet only has EGP ${formatAmount(available)} liquid.`);
    return postEntry(
      t,
      {
        type: i.type ?? 'transfer_wallet',
        occurredAt: i.at,
        amount: i.amount,
        walletId: i.fromWalletId,
        toWalletId: i.toWalletId,
        note: i.note ?? null,
        replacesEntryId: i.replacesEntryId ?? null,
      },
      [
        { walletId: i.fromWalletId, bucket: 'liquid', amount: -i.amount },
        { walletId: i.toWalletId, bucket: 'liquid', amount: i.amount },
      ],
    );
  });
}

/** Moves money between accounts (ATM withdrawal, Ahly → Thndr, card payment). Wallets are untouched. */
export function transferAccount(db: DB, i: { fromAccountId: number; toAccountId: number; amount: number; at: number; title?: string | null; note?: string | null; occurrenceId?: number | null; replacesEntryId?: number | null; smsId?: number | null }) {
  positive(i.amount);
  if (i.fromAccountId === i.toAccountId) throw new AppError('Pick two different accounts.');
  return postEntry(
    db,
    {
      type: 'transfer_account',
      occurredAt: i.at,
      amount: i.amount,
      accountId: i.fromAccountId,
      toAccountId: i.toAccountId,
      title: i.title ?? null,
      note: i.note ?? null,
      occurrenceId: i.occurrenceId ?? null,
      replacesEntryId: i.replacesEntryId ?? null,
      smsId: i.smsId ?? null,
    },
    [
      { accountId: i.fromAccountId, amount: -i.amount },
      { accountId: i.toAccountId, amount: i.amount },
    ],
  );
}

/** Sets an account to its real balance; the difference goes to/comes from one wallet. */
export function reconcileAccount(db: DB, i: { accountId: number; actualBalance: number; walletId: number; at: number; note?: string | null }) {
  return tx(db, (t) => {
    const current = accountBalances(t).get(i.accountId) ?? 0;
    const diff = i.actualBalance - current;
    if (diff === 0) return null;
    return postEntry(
      t,
      {
        type: 'adjustment',
        occurredAt: i.at,
        amount: Math.abs(diff),
        walletId: i.walletId,
        accountId: i.accountId,
        categoryId: systemCategoryId(t, 'adjustment'),
        title: 'Reconcile',
        note: i.note ?? null,
      },
      [
        { accountId: i.accountId, amount: diff },
        { walletId: i.walletId, bucket: 'liquid', amount: diff },
      ],
    );
  });
}

const NOT_REVERSIBLE = new Set(['rebalance', 'reversal', 'income_expected', 'income_writeoff']);

export function canReverse(db: DB, entryId: number): { ok: true } | { ok: false; reason: string } {
  const e = db.select().from(entries).where(eq(entries.id, entryId)).get();
  if (!e) return { ok: false, reason: 'Entry not found.' };
  if (NOT_REVERSIBLE.has(e.type)) return { ok: false, reason: 'This entry is managed by the app.' };
  if (isReversed(db, entryId)) return { ok: false, reason: 'Already reversed.' };
  const liveSiblings = (rows: { id: number; type: string }[]) =>
    rows.filter((x) => x.id !== e.id && !NOT_REVERSIBLE.has(x.type) && !isReversed(db, x.id));
  if (e.loanId && ['lend', 'owe', 'expense'].includes(e.type)) {
    const rows = db.select({ id: entries.id, type: entries.type }).from(entries).where(eq(entries.loanId, e.loanId)).all();
    if (liveSiblings(rows).length) return { ok: false, reason: 'Reverse the repayments of this loan first.' };
  }
  if (e.type === 'invest' && e.investmentId) {
    const rows = db.select({ id: entries.id, type: entries.type }).from(entries).where(eq(entries.investmentId, e.investmentId)).all();
    if (liveSiblings(rows).length) return { ok: false, reason: 'This investment already has payouts or redemptions. Reverse those first.' };
  }
  return { ok: true };
}

/**
 * Append-only undo: posts the exact opposite of an entry, then rebalances.
 * Linked records (occurrences, loans, investments) are restored accordingly.
 */
export function reverseEntry(db: DB, entryId: number, note?: string | null): number {
  const check = canReverse(db, entryId);
  if (!check.ok) throw new AppError(check.reason);
  return tx(db, (t) => {
    const e = t.select().from(entries).where(eq(entries.id, entryId)).get()!;
    const ps = t.select().from(postings).where(eq(postings.entryId, entryId)).all();
    const list: PostingInput[] = ps.map((p) => ({
      walletId: p.walletId,
      bucket: p.bucket,
      accountId: p.accountId,
      counterWalletId: p.counterWalletId,
      loanId: p.loanId,
      investmentId: p.investmentId,
      amount: -p.amount,
    }));
    const id = postEntry(
      t,
      {
        type: 'reversal',
        occurredAt: now(),
        amount: e.amount,
        walletId: e.walletId,
        categoryId: e.categoryId,
        accountId: e.accountId,
        contactId: e.contactId,
        loanId: e.loanId,
        investmentId: e.investmentId,
        reversesEntryId: e.id,
        title: e.title,
        note: note ?? null,
      },
      list,
    );
    if (e.occurrenceId) {
      const occ = t.select().from(occurrences).where(eq(occurrences.id, e.occurrenceId)).get();
      if (occ && occ.entryId === e.id) {
        t.update(occurrences).set({ status: 'due', entryId: null, resolvedAt: null }).where(eq(occurrences.id, occ.id)).run();
        logEvent(t, 'occurrence_reopened', 'occurrences', occ.id, { reversedEntryId: e.id });
      }
    }
    if (e.loanId) {
      const loan = t.select().from(loans).where(eq(loans.id, e.loanId)).get();
      if (loan && ['lend', 'owe', 'expense'].includes(e.type)) t.update(loans).set({ closedAt: now() }).where(eq(loans.id, loan.id)).run();
      else if (loan?.closedAt) t.update(loans).set({ closedAt: null }).where(eq(loans.id, loan.id)).run();
    }
    if (e.investmentId) {
      if (e.type === 'invest') {
        t.update(investments).set({ closedAt: now() }).where(eq(investments.id, e.investmentId)).run();
        t.update(schedules).set({ archivedAt: now() }).where(and(eq(schedules.investmentId, e.investmentId), isNull(schedules.archivedAt))).run();
      } else if (['redeem', 'maturity'].includes(e.type)) {
        t.update(investments).set({ closedAt: null }).where(eq(investments.id, e.investmentId)).run();
      }
    }
    // Reversing an installment down payment cancels the plan.
    const plan = t.select().from(installmentPlans).where(eq(installmentPlans.downPaymentEntryId, e.id)).get();
    if (plan) t.update(schedules).set({ archivedAt: now() }).where(eq(schedules.installmentPlanId, plan.id)).run();
    logEvent(t, 'entry_reversed', 'entries', e.id, { reversalId: id, note });
    return id;
  });
}

/** Append-only edit: reverse the old entry, then post its replacement (linked via replacesEntryId). */
export function replaceEntry(db: DB, entryId: number, post: (t: DB, replacesEntryId: number) => number): number {
  return tx(db, (t) => {
    reverseEntry(t, entryId, 'Edited');
    const id = post(t, entryId);
    logEvent(t, 'entry_edited', 'entries', entryId, { replacementId: id });
    return id;
  });
}

export function walletName(db: DB, id: number) {
  return db.select({ name: wallets.name }).from(wallets).where(eq(wallets.id, id)).get()?.name ?? 'Wallet';
}
