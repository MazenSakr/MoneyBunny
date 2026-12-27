import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, wallets } from '../db/schema';
import { noonOf } from '../domain/dates';
import { makeDb } from '../test/testDb';
import { cardStatus, allCardIssues, setStatement } from './card';
import { accountBalances, DB, setClock, setSetting, walletBuckets } from './core';
import { addIncome, transferAccount } from './ops';
import { catchUp, confirmOccurrence, createSchedule, dueItems } from './scheduling';
import { completeOnboarding } from './setup';
import { applyStatement, ingest, inbox, learnMerchant, suggestionFor } from './sms';

let db: DB;
let A: Record<string, number>;
let W: Record<string, number>;

beforeEach(() => {
  let t = new Date(2026, 10, 4, 10).getTime();
  setClock(() => (t += 1000));
  db = makeDb();
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  completeOnboarding(db, {
    accountBalances: [{ accountId: A.bank, balance: 5_000_000 }],
    walletBalances: [{ walletId: W.Savings, balance: 5_000_000 }],
    cardPayment: { cardAccountId: A.credit_card, fromAccountId: A.bank, day: 25, statementAmount: 0 },
  });
});

describe('income straight into one wallet', () => {
  it('one-time income skips the plan but still counts as income', () => {
    addIncome(db, { amount: 100000, accountId: A.bank, at: Date.now(), walletId: W.Fun });
    const b = walletBuckets(db);
    expect(b.get(W.Fun)!.liquid).toBe(100000);
    expect(b.get(W.Donations)!.liquid).toBe(0);
  });

  it('recurring income with a wallet goes pending and lands in that wallet', () => {
    createSchedule(db, { kind: 'income', name: 'Allowance', amount: 120000, rule: { freq: 'months', interval: 1, day: 10 }, startDate: '2026-11-04', mode: 'confirm', accountId: A.bank, walletId: W.Life });
    catchUp(db, '2026-11-10');
    expect(walletBuckets(db).get(W.Life)!.pending).toBe(120000);
    expect(walletBuckets(db).get(W.Donations)!.pending).toBe(0);
    const [d] = dueItems(db, '2026-11-10');
    confirmOccurrence(db, d.occurrence.id, { amount: 150000, date: '2026-11-10' });
    expect(walletBuckets(db).get(W.Life)).toMatchObject({ pending: 0, liquid: 150000 });
  });
});

describe('credit card not paid in full', () => {
  it('flags a short payment as serious, and clears when the rest is paid', () => {
    setStatement(db, A.credit_card, 300000, { at: noonOf('2026-11-01'), dueDate: '2026-11-25' });
    expect(cardStatus(db, A.credit_card, '2026-11-20')).toMatchObject({ status: 'due', serious: false, remaining: 300000 });
    catchUp(db, '2026-11-25');
    const pay = dueItems(db, '2026-11-25').find((d) => d.schedule.kind === 'card_payment')!;
    expect(pay.occurrence.expectedAmount).toBe(300000);
    confirmOccurrence(db, pay.occurrence.id, { amount: 100000, date: '2026-11-25' });
    expect(cardStatus(db, A.credit_card, '2026-11-25')).toMatchObject({ status: 'partial', serious: true, remaining: 200000 });
    expect(allCardIssues(db, '2026-11-25')).toHaveLength(1);
    transferAccount(db, { fromAccountId: A.bank, toAccountId: A.credit_card, amount: 200000, at: noonOf('2026-11-26') });
    expect(cardStatus(db, A.credit_card, '2026-11-26')).toMatchObject({ status: 'paid', serious: false });
  });

  it('counts points credited to the card, and asks only for what is left (rounding forgiven)', () => {
    // Statement 11,055.81, typed as 11,056. Paid 5,000 early, then 1,348 of bank points went on the card.
    setStatement(db, A.credit_card, 1_105_600, { at: noonOf('2026-11-01'), dueDate: '2026-11-25' });
    transferAccount(db, { fromAccountId: A.bank, toAccountId: A.credit_card, amount: 500_000, at: noonOf('2026-11-06') });
    addIncome(db, { amount: 134_800, accountId: A.credit_card, at: noonOf('2026-11-23'), title: 'Bank points' });
    expect(cardStatus(db, A.credit_card, '2026-11-24')).toMatchObject({ remaining: 470_800 });
    catchUp(db, '2026-11-25');
    const pay = dueItems(db, '2026-11-25').find((d) => d.schedule.kind === 'card_payment')!;
    expect(pay.occurrence.expectedAmount).toBe(470_800);
    // The bank auto-pays 4,707.81: that's the statement paid in full, 0.19 off is just the rounded statement.
    confirmOccurrence(db, pay.occurrence.id, { amount: 470_781, date: '2026-11-25' });
    expect(cardStatus(db, A.credit_card, '2026-11-26')).toMatchObject({ status: 'paid', serious: false, remaining: 0 });
    expect(allCardIssues(db, '2026-11-26')).toHaveLength(0);
  });

  it('flags an unpaid statement after its due date', () => {
    setStatement(db, A.credit_card, 50000, { at: noonOf('2026-11-01'), dueDate: '2026-11-25' });
    expect(cardStatus(db, A.credit_card, '2026-11-27')).toMatchObject({ status: 'overdue', serious: true, daysLate: 2 });
  });

  it('statement reminders keep the original statement date', () => {
    setSetting(db, 'onboardedAt', String(noonOf('2026-10-01'))); // app in use before these messages
    ingest(db, [
      { id: 's1', address: 'BanK-AlAhly', body: 'إجمالي رصيد مديونية بطاقتكم الائتمانية رقم 1111 بتاريخ 10/30 هو 2500.00 جم، الحد الأدنى للسداد 250 جم قبل 11/25. برجاء تجاهل الرسالة إذا تم السداد', date: noonOf('2026-10-30') },
    ]);
    applyStatement(db, inbox(db)[0].id, A.credit_card, 250000);
    transferAccount(db, { fromAccountId: A.bank, toAccountId: A.credit_card, amount: 100000, at: noonOf('2026-11-02') });
    ingest(db, [{ id: 's2', address: 'BanK-AlAhly', body: 'رجاء سداد 250.00 جم كحد ادني قبل11/25 لبطاقة#1111 من رصيد2500.00 جم', date: noonOf('2026-11-03') }]);
    applyStatement(db, inbox(db)[0].id, A.credit_card, 250000);
    const card = db.select().from(accounts).where(eq(accounts.id, A.credit_card)).get()!;
    expect(card.statementDueDate).toBe('2026-11-25');
    expect(cardStatus(db, A.credit_card, '2026-11-05')).toMatchObject({ paid: 100000, remaining: 150000 });
  });
});

describe('recipients that are your own accounts', () => {
  it('remembers that a recipient is Thndr', () => {
    learnMerchant(db, 'OWNER N****** N***', { counterAccountId: A.brokerage, walletId: W.Fun });
    expect(suggestionFor(db, 'OWNER N****** N***')).toMatchObject({ counterAccountId: A.brokerage, walletId: null });
    transferAccount(db, { fromAccountId: A.bank, toAccountId: A.brokerage, amount: 500000, at: Date.now() });
    expect(accountBalances(db).get(A.brokerage)).toBe(500000);
    expect(walletBuckets(db).get(W.Savings)!.liquid).toBe(5_000_000); // moving money isn't spending
  });
});

describe('salary payer and recurring incomes from bank messages', () => {
  const instapayIn = (amount: string, from: string) => `تم إضافة تحويل لحظي لحسابكم رقم 3333 بمبلغ ${amount} جم من ${from} رقم مرجعي 000000000001 يوم 11-05 الساعة 10:00 للمزيد اتصل بـ 19623`;

  it('links the sender on first confirm, then matches salary at any amount', async () => {
    const { matchOccurrence, markLogged, ruleFor } = await import('./sms');
    const salary = createSchedule(db, { kind: 'income', name: 'Salary', amount: 4_000_000, rule: { freq: 'months', interval: 1, day: 5 }, startDate: '2026-11-04', mode: 'confirm', accountId: A.bank });
    learnMerchant(db, 'PAYER PERSON NAME', { walletId: W.Fun }); // you once paid them from Fun
    catchUp(db, '2026-11-05');
    ingest(db, [{ id: 'a', address: 'BanK-AlAhly', body: instapayIn('39000.00', 'PAYER PERSON NAME'), date: noonOf('2026-11-05') }]);
    const first = inbox(db)[0];
    const m1 = matchOccurrence(db, first)!;
    expect(m1).toMatchObject({ linked: false });
    expect(m1.schedule.id).toBe(salary);
    const e1 = confirmOccurrence(db, m1.occurrence.id, { amount: 3_900_000, date: '2026-11-05' });
    markLogged(db, first.id, e1, { accountId: A.bank, scheduleId: salary });
    expect(ruleFor(db, 'PAYER PERSON NAME')).toMatchObject({ scheduleId: salary, walletId: W.Fun }); // merged, not wiped

    catchUp(db, '2026-12-05');
    ingest(db, [{ id: 'b', address: 'BanK-AlAhly', body: instapayIn('15000.00', 'PAYER PERSON NAME'), date: noonOf('2026-12-07') }]);
    const m2 = matchOccurrence(db, inbox(db)[0])!;
    expect(m2).toMatchObject({ linked: true });
    expect(m2.schedule.id).toBe(salary);
  });

  it("doesn't call it salary when no salary is due", async () => {
    const { matchOccurrence } = await import('./sms');
    const salary = createSchedule(db, { kind: 'income', name: 'Salary', amount: 4_000_000, rule: { freq: 'months', interval: 1, day: 5 }, startDate: '2026-11-04', mode: 'confirm', accountId: A.bank });
    learnMerchant(db, 'PAYER PERSON NAME', { scheduleId: salary });
    ingest(db, [{ id: 'c', address: 'BanK-AlAhly', body: instapayIn('500.00', 'PAYER PERSON NAME'), date: noonOf('2026-11-04') }]);
    expect(matchOccurrence(db, inbox(db)[0])).toBeNull();
  });

  it('makes a monthly income from a message (social insurance), through the plan', async () => {
    const { startRecurringFromSms, matchOccurrence } = await import('./sms');
    setSetting(db, 'onboardedAt', String(noonOf('2026-10-01')));
    ingest(db, [{ id: 'i1', address: 'BanK-AlAhly', body: 'تم إضافة 1000 جم  لحساب 4444 من هيئه التأمينات', date: noonOf('2026-11-01') }]);
    startRecurringFromSms(db, inbox(db)[0].id, { name: 'Social insurance', amount: 100000, accountId: A.bank });
    const b = walletBuckets(db);
    expect(b.get(W.Donations)!.liquid).toBe(15000); // 15% of 1,000 via the plan
    expect(b.get(W.Savings)!.liquid).toBe(5_000_000 + 20000);
    catchUp(db, '2026-12-01');
    ingest(db, [{ id: 'i2', address: 'BanK-AlAhly', body: 'تم إضافة 1000 جم  لحساب 4444 من هيئه التأمينات', date: noonOf('2026-11-30') }]);
    expect(matchOccurrence(db, inbox(db)[0])).toMatchObject({ linked: true });
  });
});

describe('adding a subscription on its due day', () => {
  const netflix = (mode: 'auto' | 'confirm') =>
    createSchedule(db, { kind: 'bill', name: 'Netflix', amount: 25000, rule: { freq: 'months', interval: 1, day: 4 }, startDate: '2026-11-04', mode, walletId: W.Fun, accountId: A.credit_card });

  it('shows up immediately, and "not yet" leaves a confirm-mode one due', async () => {
    const { catchUpNewSchedule } = await import('./scheduling');
    const id = netflix('confirm');
    expect(catchUpNewSchedule(db, id, 'normal', '2026-11-04')).toBe(1);
    expect(dueItems(db, '2026-11-04').map((d) => d.schedule.name)).toEqual(['Netflix']);
  });

  it('"already logged it" skips today so nothing is counted twice', async () => {
    const { catchUpNewSchedule } = await import('./scheduling');
    const id = netflix('auto');
    catchUpNewSchedule(db, id, 'already_logged', '2026-11-04');
    catchUp(db, '2026-11-04');
    expect(walletBuckets(db).get(W.Fun)!.owed_internal).toBe(0); // nothing charged
    expect(dueItems(db, '2026-11-04')).toHaveLength(0);
    catchUp(db, '2026-12-04'); // next month is charged as usual
    expect(walletBuckets(db).get(W.Fun)!.owed_internal).toBe(-25000);
  });

  it('"yes, log it now" logs the payment due today', async () => {
    const { catchUpNewSchedule } = await import('./scheduling');
    const id = netflix('confirm');
    catchUpNewSchedule(db, id, 'paid_now', '2026-11-04');
    expect(dueItems(db, '2026-11-04')).toHaveLength(0);
    expect(accountBalances(db).get(A.credit_card)).toBe(-25000);
  });
});

describe('bank message for a subscription that was already logged', () => {
  const sms = (amount: string, merchant: string, day: string) =>
    `تم خصم ${amount} جم من بطاقة الائتمان رقم 1111  عند ${merchant} يوم ${day} الساعة 12:00 المتاح 9000.00 جم للمزيد اتصل ب 19623.`;

  beforeEach(() => setSetting(db, 'onboardedAt', String(noonOf('2026-10-01'))));

  it('recognises it and links instead of logging it again', async () => {
    const { matchAlreadyLogged, linkToLogged, matchOccurrence } = await import('./sms');
    createSchedule(db, { kind: 'bill', name: 'Netflix', amount: 25000, rule: { freq: 'months', interval: 1, day: 4 }, startDate: '2026-11-04', mode: 'auto', walletId: W.Fun, accountId: A.credit_card });
    catchUp(db, '2026-11-04');
    const before = accountBalances(db).get(A.credit_card);
    ingest(db, [{ id: 'n1', address: 'BanK-AlAhly', body: sms('250', 'NETFLIX.COM', '11-04'), date: noonOf('2026-11-04') }]);
    const m = inbox(db)[0];
    expect(matchOccurrence(db, m)).toBeNull(); // nothing due any more…
    const hit = matchAlreadyLogged(db, m)!; // …but it's the auto-posted Netflix
    expect(hit.schedule.name).toBe('Netflix');
    linkToLogged(db, m.id, hit.occurrence.id);
    expect(accountBalances(db).get(A.credit_card)).toBe(before); // not counted twice
    expect(inbox(db)).toHaveLength(0);
    expect(matchAlreadyLogged(db, m)).toBeNull(); // already linked
  });

  it('corrects the logged amount when the bank charged something different', async () => {
    const { matchAlreadyLogged, linkToLogged } = await import('./sms');
    createSchedule(db, { kind: 'bill', name: 'ChatGPT', amount: 100000, rule: { freq: 'months', interval: 1, day: 4 }, startDate: '2026-11-04', mode: 'auto', walletId: W.Personal, accountId: A.credit_card });
    catchUp(db, '2026-11-04');
    ingest(db, [{ id: 'c1', address: 'BanK-AlAhly', body: sms('1050', 'OPENAI CHATGPT', '11-05'), date: noonOf('2026-11-05') }]);
    const m = inbox(db)[0];
    linkToLogged(db, m.id, matchAlreadyLogged(db, m)!.occurrence.id);
    expect(accountBalances(db).get(A.credit_card)).toBe(-105000);
  });
});

describe('due this month', () => {
  it('counts unpaid and upcoming bills/installments this month, not card payments', async () => {
    const { dueThisMonth } = await import('./scheduling');
    const { homeSummary } = await import('./queries');
    // Waiting for confirmation (due on the 4th).
    createSchedule(db, { kind: 'bill', name: 'Gym', amount: 50000, rule: { freq: 'months', interval: 1, day: 4 }, startDate: '2026-11-04', mode: 'confirm', walletId: W.Fun, accountId: A.bank });
    // Still to come on the 20th.
    createSchedule(db, { kind: 'bill', name: 'Netflix', amount: 25000, rule: { freq: 'months', interval: 1, day: 20 }, startDate: '2026-11-04', mode: 'auto', walletId: W.Fun, accountId: A.credit_card });
    // Next month only.
    createSchedule(db, { kind: 'bill', name: 'Insurance', amount: 99900, rule: { freq: 'months', interval: 1, day: 3 }, startDate: '2026-12-01', mode: 'auto', walletId: W.Life, accountId: A.bank });
    setStatement(db, A.credit_card, 300000, { dueDate: '2026-11-25' });
    catchUp(db, '2026-11-15');
    expect(dueThisMonth(db, '2026-11-15')).toEqual({ total: 75000, count: 2 });
    const sum = homeSummary(db);
    expect(sum.lent).toBe(0);
  });
});
