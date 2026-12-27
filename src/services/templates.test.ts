import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, categories, wallets } from '../db/schema';
import { makeDb } from '../test/testDb';
import { accountBalances, DB, setClock, setSetting } from './core';
import { addExpense, reverseEntry } from './ops';
import { completeOnboarding } from './setup';
import { inbox, ingest, linkToEntry, matchLoggedEntry } from './sms';
import { logTemplate, templates } from './templates';

let db: DB;
let A: Record<string, number>;
let W: Record<string, number>;
let groceries: number;
const DAY = 86400000;
const T0 = new Date(2026, 10, 8, 12).getTime();

beforeEach(() => {
  let t = T0 - 60 * DAY;
  setClock(() => (t += 1000));
  db = makeDb();
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  groceries = db.select().from(categories).all().find((c) => c.name === 'Groceries')!.id;
  completeOnboarding(db, { accountBalances: [{ accountId: A.bank, balance: 5_000_000 }], walletBalances: [{ walletId: W.Living, balance: 5_000_000 }] });
});

const spend = (title: string, amount: number, daysAgo: number, wallet = W.Living, account = A.credit_card) =>
  addExpense(db, { walletId: wallet, categoryId: groceries, accountId: account, amount, at: T0 - daysAgo * DAY, title });

describe('templates', () => {
  it('learns your usual expenses, ranked by frequency and recency', () => {
    [1, 3, 5, 8].forEach((d) => spend('Talabat', 18000 + d * 500, d));
    [2, 9].forEach((d) => spend('Top-up', 7143, d, W.Living, A.bank));
    spend('One-off', 99900, 4);
    const list = templates(db, { asOf: T0 });
    expect(list.map((t) => t.title)).toEqual(['Talabat', 'Top-up']);
    expect(list[0]).toMatchObject({ walletId: W.Living, categoryId: groceries, accountId: A.credit_card, fixed: false, uses: 4 });
    expect(list[0].amount).toBe(20500); // median
    expect(list[1]).toMatchObject({ amount: 7143, fixed: true });
  });

  it('ignores undone entries and old ones', () => {
    const a = spend('Coffee', 6000, 2);
    spend('Coffee', 6000, 3);
    reverseEntry(db, a);
    spend('Old thing', 1000, 200);
    spend('Old thing', 1000, 201);
    expect(templates(db, { asOf: T0 })).toHaveLength(0);
  });

  it('logs a template in one tap', () => {
    [1, 2].forEach((d) => spend('Top-up', 7143, d, W.Living, A.bank));
    const before = accountBalances(db).get(A.bank)!;
    const t = templates(db, { asOf: T0 })[0];
    logTemplate(db, t.key, T0);
    expect(accountBalances(db).get(A.bank)).toBe(before - 7143);
  });
});

describe('bank message for an expense you already logged', () => {
  it('links it and corrects the amount instead of logging it twice', () => {
    setSetting(db, 'onboardedAt', String(T0 - 90 * DAY));
    const id = spend('TALABAT', 19000, 0); // logged from a shortcut at the typical amount
    const before = accountBalances(db).get(A.credit_card)!;
    ingest(db, [{ id: 's', address: 'BanK-AlAhly', body: 'تم خصم 213.50 جم من بطاقة الائتمان رقم 1111  عند TALABAT يوم 11-08 الساعة 12:05 المتاح 9000.00 جم', date: T0 + 5 * 60000 }]);
    const m = inbox(db)[0];
    expect(matchLoggedEntry(db, m)?.id).toBe(id);
    linkToEntry(db, m.id, id);
    expect(accountBalances(db).get(A.credit_card)).toBe(before + 19000 - 21350);
    expect(inbox(db)).toHaveLength(0);
  });
});
