import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, wallets } from '../db/schema';
import { noonOf } from '../domain/dates';
import { makeDb } from '../test/testDb';
import { DB, setClock } from './core';
import { cushion, essentialMonthlyAverage } from './cushion';
import { addExpense } from './ops';
import { catchUp, createSchedule } from './scheduling';
import { completeOnboarding } from './setup';

let db: DB;
let A: Record<string, number>;
let W: Record<string, number>;
const EGP = (n: number) => n * 100;

beforeEach(() => {
  let t = noonOf('2026-08-01');
  setClock(() => (t += 1000));
  db = makeDb();
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  completeOnboarding(db, {
    accountBalances: [{ accountId: A.bank, balance: EGP(54000) }],
    walletBalances: [
      { walletId: W.Living, balance: EGP(19000) },
      { walletId: W.Fun, balance: EGP(5000) },
      { walletId: W.Savings, balance: EGP(30000) },
    ],
    salary: { amount: EGP(40000), day: 5, accountId: A.bank },
  });
  // 3,000 a month of everyday essentials in Aug, Sep, Oct; 1,000 so far in November.
  for (const d of ['2026-08-10', '2026-09-10', '2026-10-10']) addExpense(db, { walletId: W.Living, accountId: A.bank, amount: EGP(3000), at: noonOf(d) });
  addExpense(db, { walletId: W.Living, accountId: A.bank, amount: EGP(1000), at: noonOf('2026-11-03') });
  // A 2,000 bill on the 20th, every month.
  createSchedule(db, { kind: 'bill', name: 'Internet', amount: EGP(2000), rule: { freq: 'months', interval: 1, day: 20 }, startDate: '2026-11-20', mode: 'confirm', walletId: W.Fun, accountId: A.bank });
});

describe('cushion (safe to spend if income is late)', () => {
  it('uses your 3-month essentials average', () => {
    expect(essentialMonthlyAverage(db, '2026-11-15')).toBe(EGP(3000));
  });

  it('ignores expected income and splits everyday from reserve', () => {
    catchUp(db, '2026-11-15'); // salary of 40,000 is now pending, but it hasn't arrived
    const c = cushion(db, '2026-11-15');
    expect(c.everyday).toBe(EGP(19000 - 10000 + 5000)); // Living after spending + Fun; no pending salary
    expect(c.reserve).toBe(EGP(30000));
    expect(c.scheduled).toBe(EGP(4000)); // Nov 20 + Dec 20
    expect(c.essentials).toBe(EGP(2000 + 3000)); // rest of Nov + all of Dec
    expect(c.needed).toBe(EGP(9000));
    expect(c.safeToSpend).toBe(EGP(5000));
    expect(c.status).toBe('covered');
    expect(c.monthlyBills).toBe(EGP(2000));
    expect(c.monthlyFixed).toBe(EGP(5000)); // 2,000 bill + 3,000 essentials
    expect(c.runwayMonths).toBeCloseTo((14000 + 30000) / 5000, 5);
  });

  it('says when only savings would cover it, and when even that falls short', () => {
    addExpense(db, { walletId: W.Fun, accountId: A.bank, amount: EGP(8000), at: noonOf('2026-11-14') });
    expect(cushion(db, '2026-11-15')).toMatchObject({ status: 'reserve', safeToSpend: EGP(-3000) });
    addExpense(db, { walletId: W.Fun, accountId: A.bank, amount: EGP(28000), at: noonOf('2026-11-14') });
    expect(cushion(db, '2026-11-15').status).toBe('short');
  });

  it('flags a thin margin as tight', () => {
    addExpense(db, { walletId: W.Fun, accountId: A.bank, amount: EGP(4500), at: noonOf('2026-11-14') });
    expect(cushion(db, '2026-11-15')).toMatchObject({ status: 'tight', safeToSpend: EGP(500) });
  });
});
