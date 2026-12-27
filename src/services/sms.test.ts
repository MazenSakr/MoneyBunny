import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, entries, occurrences, smsMessages, wallets } from '../db/schema';
import { makeDb } from '../test/testDb';
import { DB, setClock } from './core';
import { addExpense } from './ops';
import { catchUp, dueItems } from './scheduling';
import { completeOnboarding } from './setup';
import { accountFor, applyStatement, draftOf, inbox, inboxCount, ingest, markLogged, matchOccurrence, ruleFor } from './sms';

let db: DB;
let A: Record<string, number>;
let W: Record<string, number>;
const at = (d: string) => new Date(`${d}T12:00:00`).getTime();

beforeEach(() => {
  let t = new Date(2026, 10, 4, 10).getTime();
  setClock(() => (t += 1000));
  db = makeDb();
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  completeOnboarding(db, {
    accountBalances: [{ accountId: A.bank, balance: 1_000_000 }],
    walletBalances: [{ walletId: W.Savings, balance: 1_000_000 }],
    salary: { amount: 4_000_000, day: 5, accountId: A.bank },
    cardPayment: { cardAccountId: A.credit_card, fromAccountId: A.bank, day: 25, statementAmount: 0 },
  });
});

describe('bank SMS inbox', () => {
  it('imports once and files OTPs away', () => {
    const msgs = [
      { id: '1', address: 'BANK', body: 'Your credit card ending 1234 was charged EGP 850 at CARREFOUR MAADI on 04/11', date: at('2026-11-04') },
      { id: '2', address: 'BANK', body: 'Your OTP is 123456', date: at('2026-11-04') },
    ];
    expect(ingest(db, msgs)).toBe(2);
    expect(ingest(db, msgs)).toBe(0);
    expect(inboxCount(db)).toBe(1);
    const [m] = inbox(db);
    expect(draftOf(m).merchant).toBe('CARREFOUR MAADI');
    expect(accountFor(db, draftOf(m))).toBe(A.credit_card);
  });

  it('remembers merchants and card digits after you log one', () => {
    ingest(db, [{ id: '1', address: 'BANK', body: 'Purchase of EGP 120 at UBER TRIP on 04/11 using card ending 9999', date: at('2026-11-04') }]);
    const [m] = inbox(db);
    const id = addExpense(db, { walletId: W.Fun, categoryId: null, accountId: A.cash, amount: 12000, at: at('2026-11-04'), smsId: m.id });
    markLogged(db, m.id, id, { title: 'Uber', walletId: W.Fun, accountId: A.cash });
    expect(inboxCount(db)).toBe(0);
    expect(db.select().from(entries).where(eq(entries.id, id)).get()!.smsId).toBe(m.id);
    const rule = ruleFor(db, 'Uber Trip Help')!;
    expect(rule.walletId).toBe(W.Fun);
    expect(rule.title).toBe('Uber');
    // Next message from the same card maps to the learned account.
    ingest(db, [{ id: '2', address: 'BANK', body: 'Purchase of EGP 90 at UBER TRIP using card ending 9999', date: at('2026-11-05') }]);
    expect(accountFor(db, draftOf(inbox(db)[0]))).toBe(A.cash);
  });

  it('matches a salary credit to the expected income', () => {
    catchUp(db, '2026-11-05');
    ingest(db, [{ id: '1', address: 'BANK', body: 'Your account has been credited with EGP 41,000.00 salary', date: at('2026-11-06') }]);
    const match = matchOccurrence(db, inbox(db)[0]);
    expect(match?.schedule.name).toBe('Salary');
  });

  it('sets the card statement and updates a due card payment', () => {
    catchUp(db, '2026-11-25');
    ingest(db, [{ id: '1', address: 'BANK', body: 'Your credit card statement: total amount due EGP 3,200.00, minimum due EGP 160.00', date: at('2026-11-25') }]);
    const [m] = inbox(db);
    applyStatement(db, m.id, A.credit_card, draftOf(m).due!);
    expect(db.select().from(accounts).where(eq(accounts.id, A.credit_card)).get()!.statementAmount).toBe(320000);
    const card = dueItems(db, '2026-11-25').find((d) => d.schedule.kind === 'card_payment')!;
    expect(db.select().from(occurrences).where(eq(occurrences.id, card.occurrence.id)).get()!.expectedAmount).toBe(320000);
    expect(db.select().from(smsMessages).get()!.status).toBe('logged');
  });
});

describe('merchant suggestions', () => {
  it('suggests built-in categories until you label it yourself', async () => {
    const { suggestionFor, learnMerchant } = await import('./sms');
    const s = suggestionFor(db, 'TALABAT')!;
    expect(s.source).toBe('hint');
    expect(s.categoryId).not.toBeNull();
    const zakat = suggestionFor(db, 'بيت ا***** و******* - ت** إ****')!;
    expect(zakat.walletId).toBe(W.Donations);
    learnMerchant(db, 'TALABAT', { walletId: W.Fun, categoryId: null });
    expect(suggestionFor(db, 'TALABAT')).toMatchObject({ source: 'learned', walletId: W.Fun });
  });
});
