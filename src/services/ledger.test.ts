import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, entries, occurrences, wallets } from '../db/schema';
import { noonOf } from '../domain/dates';
import { makeDb } from '../test/testDb';
import { accountBalances, ConfirmError, DB, internalClaims, setClock, spendableOf, totalLiquid, walletBuckets } from './core';
import { createInvestment, currentValue, redeem, revalue, topUp } from './investments';
import { borrowCash, getOrCreateContact, lend, loanOutstanding, repayLent, repayOwed, writeOffLent } from './loans';
import { addDeposit, addExpense, addIncome, OverspendError, reconcileAccount, replaceEntry, reverseEntry, transferAccount, transferWallet } from './ops';
import { savePlan } from './plan';
import { catchUp, confirmOccurrence, createInstallmentPlan, createSchedule, dueItems, writeOffOccurrence } from './scheduling';
import { completeOnboarding } from './setup';

const EGP = (n: number) => Math.round(n * 100);

let db: DB;
let W: Record<string, number>;
let A: Record<string, number>;

function buckets(name: string) {
  return walletBuckets(db).get(W[name])!;
}
function spendable(name: string) {
  return spendableOf(buckets(name));
}
function liquid(name: string) {
  return buckets(name).liquid;
}
/** Σ wallet liquid must always equal Σ accounts. */
function checkInvariant() {
  let acc = 0;
  accountBalances(db).forEach((v) => (acc += v));
  expect(totalLiquid(db)).toBe(acc);
  // Every fronted claim is mirrored by an owed_internal debt, and claims only go one way.
  const claims = internalClaims(db);
  claims.forEach((m, a) =>
    m.forEach((v, b) => {
      expect(v).toBeGreaterThan(0);
      expect(claims.get(b)?.get(a) ?? 0).toBe(0);
    }),
  );
}

beforeEach(() => {
  let t = new Date(2026, 10, 4, 10, 0, 0).getTime();
  setClock(() => (t += 1000));
  db = makeDb();
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.name.split(' ')[0], a.id]));
  completeOnboarding(db, {
    accountBalances: [
      { accountId: A.Al, balance: EGP(60000) },
      { accountId: A.Cash, balance: EGP(2000) },
      { accountId: A.Credit, balance: EGP(-2000) },
    ],
    walletBalances: [
      { walletId: W.Donations, balance: EGP(5000) },
      { walletId: W.Living, balance: EGP(10000) },
      { walletId: W.Fun, balance: EGP(0) },
      { walletId: W.Personal, balance: EGP(5000) },
      { walletId: W.Life, balance: EGP(10000) },
      { walletId: W.Savings, balance: EGP(30000) },
    ],
    salary: { amount: EGP(40000), day: 5, accountId: A.Al },
    cardPayment: { cardAccountId: A.Credit, fromAccountId: A.Al, day: 25, statementAmount: EGP(2000) },
  });
});

describe('opening balances', () => {
  it('rejects wallets that do not add up', () => {
    const db2 = makeDb();
    expect(() =>
      completeOnboarding(db2, { accountBalances: [{ accountId: 1, balance: 100 }], walletBalances: [{ walletId: 1, balance: 50 }] }),
    ).toThrow(/add up/);
  });
  it('posts balances', () => {
    expect(liquid('Savings')).toBe(EGP(30000));
    expect(accountBalances(db).get(A.Credit)).toBe(EGP(-2000));
    checkInvariant();
  });
});

describe('income and the plan', () => {
  it('splits received income 15/15/15/15/20/20', () => {
    addIncome(db, { amount: EGP(10000), accountId: A.Al, at: Date.now() });
    expect(liquid('Donations')).toBe(EGP(6500));
    expect(liquid('Savings')).toBe(EGP(32000));
    checkInvariant();
  });

  it('periodic income becomes pending, then liquid on confirm with an edited amount', () => {
    catchUp(db, '2026-11-05');
    const due = dueItems(db, '2026-11-05');
    expect(due).toHaveLength(1);
    expect(due[0].schedule.name).toBe('Salary');
    expect(buckets('Fun').pending).toBe(EGP(6000));
    expect(spendable('Fun')).toBe(EGP(6000));

    confirmOccurrence(db, due[0].occurrence.id, { amount: EGP(42000), date: '2026-11-06' });
    expect(buckets('Fun').pending).toBe(0);
    expect(liquid('Fun')).toBe(EGP(6300)); // re-split with the same rules
    expect(accountBalances(db).get(A.Al)).toBe(EGP(102000));
    checkInvariant();
    // idempotent
    catchUp(db, '2026-11-20');
    expect(dueItems(db, '2026-11-20')).toHaveLength(0);
  });

  it('writing off late income removes the virtual money', () => {
    catchUp(db, '2026-11-05');
    const [d] = dueItems(db, '2026-11-05');
    writeOffOccurrence(db, d.occurrence.id);
    expect(buckets('Fun').pending).toBe(0);
    expect(db.select().from(occurrences).all()[0].status).toBe('written_off');
    checkInvariant();
  });

  it('new plan versions do not change past splits', () => {
    catchUp(db, '2026-11-05');
    savePlan(db, [
      { walletId: W.Savings, kind: 'percent', value: 5000 },
      { walletId: W.Living, kind: 'remainder', value: 0 },
    ]);
    const [d] = dueItems(db, '2026-11-05');
    confirmOccurrence(db, d.occurrence.id, { amount: EGP(40000), date: '2026-11-05' });
    expect(liquid('Fun')).toBe(EGP(6000)); // used the version recorded when it became pending
    addIncome(db, { amount: EGP(1000), accountId: A.Al, at: Date.now() });
    expect(liquid('Savings')).toBe(EGP(30000 + 8000 + 500));
  });
});

describe('spending virtual money (fronting)', () => {
  it('fronts the shortfall from other wallets proportional to liquid, then settles on income', () => {
    catchUp(db, '2026-11-05'); // Fun: 0 liquid, 6000 pending
    addExpense(db, { walletId: W.Fun, accountId: A.Al, amount: EGP(600), at: Date.now() });

    expect(liquid('Fun')).toBe(0);
    expect(buckets('Fun').owed_internal).toBe(EGP(-600));
    expect(spendable('Fun')).toBe(EGP(5400));
    // Others: liquid 5000/10000/5000/10000/30000 of 60000 → front 50/100/50/100/300
    expect(liquid('Savings')).toBe(EGP(29700));
    expect(buckets('Savings').fronted).toBe(EGP(300));
    expect(spendable('Savings')).toBe(EGP(30000 + 8000)); // unchanged: their money (+ pending salary), just backing Fun
    checkInvariant();

    const [d] = dueItems(db, '2026-11-05');
    confirmOccurrence(db, d.occurrence.id, { amount: EGP(40000), date: '2026-11-05' });
    expect(buckets('Fun').owed_internal).toBe(0);
    expect(liquid('Fun')).toBe(EGP(5400));
    expect(buckets('Savings').fronted).toBe(0);
    expect(liquid('Savings')).toBe(EGP(38000));
    checkInvariant();
  });

  it('negative balances carry forward in the same wallet', () => {
    addExpense(db, { walletId: W.Fun, accountId: A.Cash, amount: EGP(1200), at: Date.now() });
    expect(spendable('Fun')).toBe(EGP(-1200));
    addDeposit(db, { walletId: W.Fun, accountId: A.Cash, amount: EGP(200), at: Date.now() });
    expect(spendable('Fun')).toBe(EGP(-1000));
    expect(liquid('Fun')).toBe(0);
    checkInvariant();
  });

  it('asks before spending more than all wallets hold, and allows it once confirmed (spending ahead on credit)', () => {
    expect(() => addExpense(db, { walletId: W.Fun, accountId: A.Al, amount: EGP(60001), at: Date.now() })).toThrow(OverspendError);
    expect(totalLiquid(db)).toBe(EGP(60000)); // nothing was written
    // Bought on the card past what the wallets hold: everything goes 1 below zero, books still balance.
    const card = db.select().from(accounts).all().find((a) => a.type === 'credit_card')!.id;
    addExpense(db, { walletId: W.Fun, accountId: card, amount: EGP(60001), at: Date.now(), enforceLimit: false });
    checkInvariant();
    expect(totalLiquid(db)).toBe(EGP(-1));
    expect(() => lend(db, { contactId: getOrCreateContact(db, 'Sam'), amount: EGP(10), accountId: A.Al, at: Date.now() })).toThrow(OverspendError);
    lend(db, { contactId: getOrCreateContact(db, 'Sam'), amount: EGP(10), accountId: A.Al, at: Date.now(), allowOverspend: true });
    checkInvariant();
    // The next income pays it back first.
    addIncome(db, { amount: EGP(1000), accountId: A.Al, at: Date.now() });
    checkInvariant();
    expect(totalLiquid(db)).toBe(EGP(1000 - 11));
  });

  it('nets claims when wallets front each other', () => {
    addExpense(db, { walletId: W.Fun, accountId: A.Al, amount: EGP(600), at: Date.now() });
    // Living empties itself and overdraws: Fun has no liquid, others front it.
    addExpense(db, { walletId: W.Living, accountId: A.Al, amount: EGP(12000), at: Date.now() });
    checkInvariant();
    expect(spendable('Living')).toBe(EGP(-2000));
  });
});

describe('credit card', () => {
  it('charges the wallet immediately and the payment is a transfer', () => {
    addExpense(db, { walletId: W.Living, accountId: A.Credit, amount: EGP(500), at: Date.now() });
    expect(liquid('Living')).toBe(EGP(9500));
    expect(accountBalances(db).get(A.Credit)).toBe(EGP(-2500));
    catchUp(db, '2026-11-25');
    const card = dueItems(db, '2026-11-25').find((d) => d.schedule.kind === 'card_payment')!;
    expect(card.occurrence.expectedAmount).toBe(EGP(2000));
    confirmOccurrence(db, card.occurrence.id, { amount: EGP(2000), date: '2026-11-25' });
    expect(accountBalances(db).get(A.Credit)).toBe(EGP(-500));
    expect(liquid('Living')).toBe(EGP(9500));
    checkInvariant();
  });
});

describe('lending', () => {
  it('draws from all wallets proportional to liquid and repays in the same ratio', () => {
    const c = getOrCreateContact(db, 'Omar');
    const loan = lend(db, { contactId: c, amount: EGP(6000), accountId: A.Al, at: Date.now() });
    expect(buckets('Savings').lent).toBe(EGP(3000));
    expect(buckets('Fun').lent).toBe(0);
    expect(liquid('Savings')).toBe(EGP(27000));
    checkInvariant();

    repayLent(db, { loanId: loan, amount: EGP(3000), accountId: A.Al, at: Date.now() });
    expect(buckets('Savings').lent).toBe(EGP(1500));
    expect(loanOutstanding(db, loan)).toBe(EGP(3000));
    writeOffLent(db, { loanId: loan, at: Date.now() });
    expect(buckets('Savings').lent).toBe(0);
    expect(liquid('Savings')).toBe(EGP(28500));
    checkInvariant();
  });

  it('tracks money you owe someone who paid for you', () => {
    const c = getOrCreateContact(db, 'Sara');
    addExpense(db, { walletId: W.Fun, categoryId: null, amount: EGP(300), at: Date.now(), paidByContactId: c });
    expect(spendable('Fun')).toBe(EGP(-300));
    expect(accountBalances(db).get(A.Al)).toBe(EGP(60000));
    const loanId = db.select().from(entries).all().find((e) => e.loanId)!.loanId!;
    repayOwed(db, { loanId, amount: EGP(300), accountId: A.Cash, at: Date.now() });
    expect(spendable('Fun')).toBe(EGP(-300));
    expect(buckets('Fun').owed).toBe(0);
    checkInvariant();
    borrowCash(db, { contactId: c, walletId: W.Living, accountId: A.Cash, amount: EGP(100), at: Date.now() });
    expect(spendable('Living')).toBe(EGP(10000));
  });
});

describe('investments', () => {
  it('soft investment: reinvested returns, profit goes through the plan on redeem', () => {
    transferAccount(db, { fromAccountId: A.Al, toAccountId: A.Thndr, amount: EGP(10000), at: Date.now() });
    const id = createInvestment(db, { kind: 'soft', name: 'MMF', walletId: W.Savings, accountId: A.Thndr, amount: EGP(10000), rateBp: 2000, startDate: '2026-11-04' });
    expect(buckets('Savings').soft_invested).toBe(EGP(10000));
    expect(liquid('Savings')).toBe(EGP(20000));
    revalue(db, { investmentId: id, value: EGP(12000), on: '2026-11-04' });
    expect(currentValue(db, id, '2026-11-04')).toBe(EGP(12000));
    redeem(db, { investmentId: id, received: EGP(12000), accountId: A.Thndr, at: Date.now(), full: true });
    expect(buckets('Savings').soft_invested).toBe(0);
    // principal 10000 back to Savings + 20% of 2000 profit
    expect(liquid('Savings')).toBe(EGP(30000 + 400));
    expect(liquid('Donations')).toBe(EGP(5300));
    checkInvariant();
  });

  it('hard investments are separate bonds, each with its own rules', () => {
    const b1 = createInvestment(db, {
      kind: 'hard', name: 'Certificate A', walletId: W.Savings, accountId: A.Al, amount: EGP(12000), rateBp: 2400,
      startDate: '2026-11-04', maturityDate: '2027-11-04', payoutEvery: 'monthly', payoutMode: 'auto',
    });
    createInvestment(db, {
      kind: 'hard', name: 'Certificate B', walletId: W.Life, accountId: A.Al, amount: EGP(5000), rateBp: 1800,
      startDate: '2026-11-04', maturityDate: '2029-11-04', payoutEvery: 'quarterly',
    });
    expect(buckets('Savings').hard_invested).toBe(EGP(12000));
    expect(buckets('Life').hard_invested).toBe(EGP(5000));
    catchUp(db, '2026-12-04');
    // Certificate A: 12000 * 24% / 12 = 240 auto-posted through the plan
    expect(liquid('Donations')).toBe(EGP(5000 + 36));
    // Maturity returns principal to its own wallet
    catchUp(db, '2027-11-04');
    const mat = dueItems(db, '2027-11-04').find((d) => d.schedule.kind === 'investment_maturity' && d.schedule.investmentId === b1)!;
    confirmOccurrence(db, mat.occurrence.id, { amount: EGP(12000), date: '2027-11-04' });
    expect(buckets('Savings').hard_invested).toBe(0);
    checkInvariant();
  });

  it('investing more than the wallet holds asks first, then the other wallets front the rest', () => {
    const cert = {
      kind: 'hard' as const, name: 'Certificate', walletId: W.Savings, accountId: A.Al, amount: EGP(33000), rateBp: 2000,
      startDate: '2026-11-04', maturityDate: '2029-11-04', payoutEvery: 'monthly' as const,
    };
    expect(() => createInvestment(db, cert)).toThrow(ConfirmError);
    expect(() => createInvestment(db, cert)).toThrow(/front EGP 3,000/);
    expect(buckets('Savings').hard_invested).toBe(0);

    createInvestment(db, { ...cert, allowShort: true });
    expect(buckets('Savings').hard_invested).toBe(EGP(33000));
    expect(liquid('Savings')).toBe(0);
    expect(buckets('Savings').owed_internal).toBe(EGP(-3000));
    // fronted in proportion to what the others hold (5k / 10k / 0 / 5k / 10k)
    expect(liquid('Donations')).toBe(EGP(4500));
    expect(liquid('Living')).toBe(EGP(9000));
    expect(liquid('Fun')).toBe(0);
    expect(liquid('Life')).toBe(EGP(9000));
    checkInvariant();

    // Savings' share of the next income (20%) pays the others back first
    addIncome(db, { amount: EGP(10000), accountId: A.Al, at: Date.now() });
    expect(buckets('Savings').owed_internal).toBe(EGP(-1000));
    expect(liquid('Savings')).toBe(0);
    checkInvariant();
  });

  it('topping up past the wallet asks first too', () => {
    transferAccount(db, { fromAccountId: A.Al, toAccountId: A.Thndr, amount: EGP(5000), at: Date.now() });
    const id = createInvestment(db, { kind: 'soft', name: 'MMF', walletId: W.Personal, accountId: A.Thndr, amount: EGP(4000), rateBp: 2000, startDate: '2026-11-04' });
    expect(() => topUp(db, { investmentId: id, amount: EGP(1500), at: Date.now() })).toThrow(ConfirmError);
    topUp(db, { investmentId: id, amount: EGP(1500), at: Date.now(), allowShort: true });
    expect(liquid('Personal')).toBe(0);
    expect(buckets('Personal').owed_internal).toBe(EGP(-500));
    checkInvariant();
  });

  it('existing investments never ask: no cash moves', () => {
    createInvestment(db, { kind: 'hard', name: 'Old cert', walletId: W.Fun, accountId: A.Al, amount: EGP(50000), rateBp: 2000, startDate: '2026-01-01', maturityDate: '2029-01-01', existing: true });
    expect(buckets('Fun').hard_invested).toBe(EGP(50000));
    checkInvariant();
  });
});

describe('bills & installments', () => {
  it('auto bills post themselves; installments support down payments', () => {
    createSchedule(db, {
      kind: 'bill', name: 'Internet', amount: EGP(500), rule: { freq: 'months', interval: 1, day: 10 }, startDate: '2026-11-04',
      mode: 'auto', walletId: W.Living, accountId: A.Al,
    });
    createInstallmentPlan(db, {
      name: 'Phone', total: EGP(24000), downPayment: EGP(4000), count: 3, rule: { freq: 'months', interval: 1, day: 15 },
      firstDueDate: '2026-11-15', walletId: W.Personal, accountId: A.Credit, mode: 'confirm', downPaymentAt: Date.now(),
    });
    expect(liquid('Personal')).toBe(EGP(1000));
    catchUp(db, '2026-11-16');
    expect(liquid('Living')).toBe(EGP(9500));
    const inst = dueItems(db, '2026-11-16').find((d) => d.schedule.kind === 'installment')!;
    expect(inst.occurrence.expectedAmount).toBe(Math.floor(EGP(20000) / 3));
    confirmOccurrence(db, inst.occurrence.id, { amount: inst.occurrence.expectedAmount, date: '2026-11-16' });
    checkInvariant();
  });
});

describe('rollover', () => {
  it("moves a wallet's leftover liquid into another on the 1st", () => {
    db.update(wallets).set({ rolloverToWalletId: W.Savings }).where(eq(wallets.id, W.Living)).run();
    addExpense(db, { walletId: W.Living, accountId: A.Al, amount: EGP(4000), at: noonOf('2026-11-20') });
    catchUp(db, '2026-12-02');
    expect(liquid('Living')).toBe(0);
    expect(liquid('Savings')).toBe(EGP(36000));
    checkInvariant();
  });
});

describe('append-only edits', () => {
  it('reversal restores balances and edits link to the replacement', () => {
    const id = addExpense(db, { walletId: W.Fun, accountId: A.Al, amount: EGP(600), at: Date.now() });
    const newId = replaceEntry(db, id, (t, replacesEntryId) => addExpense(t, { walletId: W.Fun, accountId: A.Al, amount: EGP(100), at: Date.now(), replacesEntryId }));
    expect(spendable('Fun')).toBe(EGP(-100));
    expect(liquid('Savings')).toBe(EGP(30000 - 50));
    checkInvariant();
    reverseEntry(db, newId);
    expect(spendable('Fun')).toBe(0);
    expect(liquid('Savings')).toBe(EGP(30000));
    expect(() => reverseEntry(db, newId)).toThrow(/Already/);
    checkInvariant();
  });

  it('reversing a confirmed income puts it back to due', () => {
    catchUp(db, '2026-11-05');
    const [d] = dueItems(db, '2026-11-05');
    const e = confirmOccurrence(db, d.occurrence.id, { amount: EGP(40000), date: '2026-11-05' })!;
    reverseEntry(db, e);
    expect(dueItems(db, '2026-11-05')).toHaveLength(1);
    expect(buckets('Fun').pending).toBe(EGP(6000));
    checkInvariant();
  });

  it('reconcile posts an adjustment', () => {
    reconcileAccount(db, { accountId: A.Cash, actualBalance: EGP(1500), walletId: W.Fun, at: Date.now() });
    expect(accountBalances(db).get(A.Cash)).toBe(EGP(1500));
    expect(spendable('Fun')).toBe(EGP(-500));
    checkInvariant();
  });

  it('wallet transfers are limited to liquid', () => {
    expect(() => transferWallet(db, { fromWalletId: W.Fun, toWalletId: W.Living, amount: 1, at: Date.now() })).toThrow();
    transferWallet(db, { fromWalletId: W.Savings, toWalletId: W.Fun, amount: EGP(100), at: Date.now() });
    expect(liquid('Fun')).toBe(EGP(100));
  });
});
