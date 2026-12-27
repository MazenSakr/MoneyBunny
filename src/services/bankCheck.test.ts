import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, smsMessages, wallets } from '../db/schema';
import { makeDb } from '../test/testDb';
import { balanceCheck, balanceIssues, cardGaps, installmentsHeld, negativeAccounts, resolveCardGap } from './bankCheck';
import { eq } from 'drizzle-orm';
import { catchUp, confirmOccurrence, createInstallmentPlan, dueItems } from './scheduling';
import { DB, postEntry, setClock } from './core';
import { addDeposit, addExpense, addIncome } from './ops';
import { completeOnboarding } from './setup';
import { holdPair, ignoreSms, ingest, markLogged } from './sms';

let db: DB;
let A: Record<string, number>;
let W: Record<string, number>;
const AHLY = 'BanK-AlAhly';
const at = (d: string, h = 12) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).getTime();
const debit = (amount: string, shop: string, left: string) => `تم خصم ${amount} EGP من بطاقة الخصم المباشر رقم2222 عند${shop} يوم17/11/26 الساعة21:19 المتاح${left}EGP  للمزيد اتصل ب ١٩٦٢٣`;
const card = (amount: string, shop: string, left: string) => `تم خصم ${amount} جم من بطاقة الائتمان رقم 1111  عند ${shop} يوم 11-10 الساعة 14:55 المتاح ${left} جم للمزيد اتصل ب 19623.`;
const cardRefund = (amount: string, shop: string) => `تم رد مبلغ ${amount} جم لبطاقة الائتمان رقم 1111 الساعة 15:21 يوم 11-14 الذى تم خصمه من ${shop}`;
const instapayOut = (amount: string) => `تم تنفيذ تحويل لحظي من حسابكم رقم 3333 بمبلغ ${amount} جم إلى ALI E******* A** رقم مرجعي 000000000001 يوم 11-06 الساعة 22:27 للمزيد اتصل بـ 19623`;
const sms = (dev: string) => db.select().from(smsMessages).all().find((m) => m.deviceId === dev)!;

beforeEach(() => {
  let t = at('2026-11-01', 9);
  setClock(() => (t += 1000));
  db = makeDb();
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  completeOnboarding(db, {
    accountBalances: [
      { accountId: A.bank, balance: 1_000_000 },
      { accountId: A.cash, balance: 50_000 },
      { accountId: A.credit_card, balance: -200_000 },
    ],
    walletBalances: [{ walletId: W.Living, balance: 850_000 }],
  });
});

describe('checking the app against the bank', () => {
  it('matches when everything is logged, and points at money logged to the wrong account', () => {
    ingest(db, [{ id: 'd1', address: AHLY, body: debit('200', 'SOME SHOP', '9800.00'), date: at('2026-11-10') }]);
    // Still in the inbox: the bank already took it, the app will once it's logged.
    expect(balanceCheck(db, A.bank, at('2026-11-11'))).toMatchObject({ expected: 1_000_000, drift: 0, waiting: 1 });
    const e = addExpense(db, { walletId: W.Living, accountId: A.bank, amount: 20_000, at: at('2026-11-10'), smsId: sms('d1').id });
    markLogged(db, sms('d1').id, e);
    expect(balanceCheck(db, A.bank, at('2026-11-11'))).toMatchObject({ bankSaid: 980_000, expected: 980_000, app: 980_000, drift: 0 });
    expect(balanceIssues(db)).toHaveLength(0);

    // A friend paid back in cash, but it was logged into the bank: the app shows 551 too much.
    addDeposit(db, { walletId: W.Living, accountId: A.bank, amount: 55_100, at: at('2026-11-12') });
    // A transfer the bank reported but that was ignored instead of logged.
    ingest(db, [{ id: 'i1', address: AHLY, body: instapayOut('1000.00'), date: at('2026-11-13') }]);
    ignoreSms(db, sms('i1').id);
    expect(balanceCheck(db, A.bank, at('2026-11-14'))).toMatchObject({ expected: 880_000, drift: 55_100 + 100_000 });
    expect(balanceIssues(db).map((x) => x.accountId)).toEqual([A.bank]);
  });

  it('finds card charges the bank never texted about (foreign-currency fees)', () => {
    ingest(db, [
      { id: 'c1', address: AHLY, body: card('100', 'SHOP ONE', '5000.00'), date: at('2026-11-02') },
      { id: 'c2', address: AHLY, body: card('100', 'SHOP TWO', '4900.00'), date: at('2026-11-03') },
      // A 20 fee posted with no message, then this purchase: the limit dropped 70, not 50.
      { id: 'c3', address: AHLY, body: card('50', 'SHOP THREE', '4830.00'), date: at('2026-11-06') },
      // A refund and a payment with no balance in between still add up.
      { id: 'c4', address: AHLY, body: cardRefund('30', 'SHOP THREE'), date: at('2026-11-07') },
      { id: 'c5', address: AHLY, body: 'نشكركم على سداد مبلغ 1000 جم لبطاقة رقم 1111 يوم 08/11', date: at('2026-11-08') },
      { id: 'c6', address: AHLY, body: card('10', 'SHOP FOUR', '5850.00'), date: at('2026-11-09') },
    ]);
    const gaps = cardGaps(db);
    expect(gaps.map((g) => [g.smsId, g.amount])).toEqual([[sms('c3').id, -2_000]]);
    resolveCardGap(db, gaps[0].smsId, 'logged');
    expect(cardGaps(db)).toHaveLength(0);
  });

  it('flags cash below zero', () => {
    addExpense(db, { walletId: W.Living, accountId: A.cash, amount: 60_000, at: at('2026-11-05') });
    expect(negativeAccounts(db).map((n) => [n.account.id, n.balance])).toEqual([[A.cash, -10_000]]);
  });

  it('pairs a card check hold with its refund', () => {
    ingest(db, [
      { id: 'h1', address: AHLY, body: card('5', 'Uber', '5000.00'), date: at('2026-11-10', 11) },
      { id: 'h2', address: AHLY, body: cardRefund('5', 'Uber'), date: at('2026-11-10', 12) },
    ]);
    expect(holdPair(db, sms('h1'))?.id).toBe(sms('h2').id);
    expect(holdPair(db, sms('h2'))?.id).toBe(sms('h1').id);
  });

  it('checks what you owe on the card from its limit, allowing for installment purchases', () => {
    // Opening: you owe 2,000 on a 10,000 limit.
    db.update(accounts).set({ creditLimit: 1_000_000 }).where(eq(accounts.id, A.credit_card)).run();
    expect(balanceCheck(db, A.credit_card)).toBeNull(); // no card message yet

    // A 1,200 TV in 3 installments: the bank holds all of it against the limit on day one.
    createInstallmentPlan(db, { name: 'TV', total: 120_000, downPayment: 0, count: 3, rule: { freq: 'months', interval: 1, day: 5 }, firstDueDate: '2026-12-05', walletId: W.Living, accountId: A.credit_card, mode: 'confirm', downPaymentAt: at('2026-11-02') });
    expect(installmentsHeld(db, A.credit_card)).toBe(120_000);
    ingest(db, [{ id: 'k1', address: AHLY, body: card('100', 'SHOP ONE', '6700.00'), date: at('2026-11-03') }]); // 10,000 − 2,000 − 1,200 − 100
    expect(balanceCheck(db, A.credit_card, at('2026-11-04'))).toMatchObject({ kind: 'card', expected: -200_000, drift: 0, waiting: 1 });
    const e = addExpense(db, { walletId: W.Living, accountId: A.credit_card, amount: 10_000, at: at('2026-11-03'), smsId: sms('k1').id });
    markLogged(db, sms('k1').id, e);
    expect(balanceCheck(db, A.credit_card, at('2026-11-04'))).toMatchObject({ expected: -210_000, app: -210_000, drift: 0 });

    // The first installment is billed: it moves from held to owed, and the limit doesn't move.
    catchUp(db, '2026-12-05');
    const o = dueItems(db).find((x) => x.schedule.kind === 'installment')!.occurrence;
    confirmOccurrence(db, o.id, { amount: 40_000, date: '2026-12-05' });
    expect(installmentsHeld(db, A.credit_card)).toBe(80_000);
    expect(balanceCheck(db, A.credit_card, at('2026-12-06'))).toMatchObject({ expected: -250_000, app: -250_000, drift: 0 });

    // Starting the app with too little owed shows up as drift.
    ingest(db, [{ id: 'k2', address: AHLY, body: card('50', 'SHOP TWO', '6450.00'), date: at('2026-12-07') }]); // 200 more than the app expects
    expect(balanceCheck(db, A.credit_card, at('2026-12-08'))).toMatchObject({ drift: 20_000 });
    expect(balanceIssues(db).map((x) => x.accountId)).toContain(A.credit_card);
  });

  it("trusts what the bank never texts about (certificate interest) instead of calling it drift", () => {
    ingest(db, [{ id: 'd1', address: AHLY, body: debit('200', 'SOME SHOP', '9800.00'), date: at('2026-11-10') }]);
    markLogged(db, sms('d1').id, addExpense(db, { walletId: W.Living, accountId: A.bank, amount: 20_000, at: at('2026-11-10'), smsId: sms('d1').id }));
    // A certificate pays 350 interest into the bank on the 20th: no message ever comes.
    postEntry(db, { type: 'payout', occurredAt: at('2026-11-20'), amount: 35_000, accountId: A.bank, title: 'Bond interest' }, [
      { accountId: A.bank, amount: 35_000 },
      { walletId: W.Living, bucket: 'liquid', amount: 35_000 },
    ]);
    expect(balanceCheck(db, A.bank, at('2026-11-21'))?.drift).toBe(0);
  });

  it('a credit logged by hand on the card explains a jump in the available limit', () => {
    ingest(db, [{ id: 'p1', address: AHLY, body: card('100', 'SHOP ONE', '5000.00'), date: at('2026-11-02') }]);
    addIncome(db, { amount: 134_800, accountId: A.credit_card, at: at('2026-11-05'), title: 'Points' });
    ingest(db, [{ id: 'p2', address: AHLY, body: card('100', 'SHOP TWO', '6248.00'), date: at('2026-11-06') }]); // 5000 + 1348 − 100
    expect(cardGaps(db)).toHaveLength(0);
  });

  it('trusts a credit logged by hand until the next card message, then checks it', () => {
    db.update(accounts).set({ creditLimit: 1_000_000 }).where(eq(accounts.id, A.credit_card)).run();
    ingest(db, [{ id: 'q1', address: AHLY, body: card('100', 'SHOP ONE', '7900.00'), date: at('2026-11-03') }]);
    markLogged(db, sms('q1').id, addExpense(db, { walletId: W.Living, accountId: A.credit_card, amount: 10_000, at: at('2026-11-03'), smsId: sms('q1').id }));
    // Points redeemed against the card: no message, but the app should believe it for now.
    addIncome(db, { amount: 50_000, accountId: A.credit_card, at: at('2026-11-04'), title: 'Points' });
    expect(balanceCheck(db, A.credit_card, at('2026-11-05'))?.drift).toBe(0);
    // The next card message shows the limit only went down by the purchase: the points never landed.
    ingest(db, [{ id: 'q2', address: AHLY, body: card('100', 'SHOP TWO', '7800.00'), date: at('2026-11-06') }]);
    markLogged(db, sms('q2').id, addExpense(db, { walletId: W.Living, accountId: A.credit_card, amount: 10_000, at: at('2026-11-06'), smsId: sms('q2').id }));
    expect(balanceCheck(db, A.credit_card, at('2026-11-07'))?.drift).toBe(50_000);
  });
});
