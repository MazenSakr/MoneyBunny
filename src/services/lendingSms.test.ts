import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, contacts, smsMessages, wallets } from '../db/schema';
import { makeDb } from '../test/testDb';
import { DB, setClock, totalLiquid, walletBuckets } from './core';
import { getOrCreateContact, loanOutstanding } from './loans';
import { completeOnboarding } from './setup';
import { contactForMerchant, ingest, lendFromSms, openLentLoans, repayFromSms } from './sms';

let db: DB;
let A: Record<string, number>;
let W: Record<string, number>;
const at = (d: string, h = 12) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).getTime();
const AHLY = 'BanK-AlAhly';
const out = (amount: string, to: string) => `تم تنفيذ تحويل لحظي من حسابكم رقم 3333 بمبلغ ${amount} جم إلى ${to} رقم مرجعي 000000000001 يوم 11-06 الساعة 22:27 للمزيد اتصل بـ 19623`;
const inn = (amount: string, from: string) => `تم إضافة تحويل لحظي لحسابكم رقم 3333 بمبلغ ${amount} جم من ${from} رقم مرجعي 000000000002 يوم 11-12 الساعة 20:06 للمزيد اتصل بـ 19623`;
const smsId = (ext: string) => db.select().from(smsMessages).all().find((m) => m.deviceId === ext)!.id;

beforeEach(() => {
  let t = at('2026-11-04', 10);
  setClock(() => (t += 1000));
  db = makeDb();
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  completeOnboarding(db, {
    accountBalances: [{ accountId: A.bank, balance: 1_000_000 }],
    walletBalances: [
      { walletId: W.Living, balance: 600_000 },
      { walletId: W.Savings, balance: 400_000 },
    ],
  });
});

describe('lending through bank messages', () => {
  it('logs a transfer out as a loan, recognises the same name paying back, and settles it', () => {
    ingest(db, [{ id: 'o1', address: AHLY, body: out('1000.00', 'ALI E******* A**'), date: at('2026-11-06') }]);
    const contactId = getOrCreateContact(db, 'Ali');
    const loanId = lendFromSms(db, smsId('o1'), { contactId, amount: 100_000, accountId: A.bank, at: at('2026-11-06') });

    // Taken from wallets in proportion to their liquid cash (60/40), out of the bank.
    expect(walletBuckets(db).get(W.Living)!.lent).toBe(60_000);
    expect(walletBuckets(db).get(W.Savings)!.lent).toBe(40_000);
    expect(totalLiquid(db)).toBe(900_000);
    const sent = db.select().from(smsMessages).where(eq(smsMessages.id, smsId('o1'))).get()!;
    expect(sent.status).toBe('logged');
    expect(sent.entryId).not.toBeNull();

    // The masked name maps back to Ali, so his transfer in is suggested as the repayment.
    expect(contactForMerchant(db, 'ALI E******* A**')).toMatchObject({ id: contactId, name: 'Ali' });
    ingest(db, [{ id: 'i1', address: AHLY, body: inn('600.00', 'ALI E******* A**'), date: at('2026-11-12') }]);
    const open = openLentLoans(db, 'ALI E******* A**');
    expect(open[0]).toMatchObject({ likely: true, outstanding: 100_000, name: 'Ali' });

    repayFromSms(db, smsId('i1'), { loanId, amount: 60_000, accountId: A.bank, at: at('2026-11-12') });
    expect(loanOutstanding(db, loanId)).toBe(40_000);
    expect(walletBuckets(db).get(W.Living)!.lent).toBe(24_000); // back in the same 60/40 ratio
    expect(totalLiquid(db)).toBe(960_000);
    expect(db.select().from(smsMessages).where(eq(smsMessages.id, smsId('i1'))).get()!.status).toBe('logged');

    ingest(db, [{ id: 'i2', address: AHLY, body: inn('400.00', 'ALI E******* A**'), date: at('2026-11-13') }]);
    repayFromSms(db, smsId('i2'), { loanId, amount: 40_000, accountId: A.bank, at: at('2026-11-13') });
    expect(loanOutstanding(db, loanId)).toBe(0);
    expect(openLentLoans(db)).toHaveLength(0);
  });

  it("refuses a repayment larger than what's owed", () => {
    ingest(db, [
      { id: 'o1', address: AHLY, body: out('500.00', 'SARA M*** K***'), date: at('2026-11-06') },
      { id: 'i1', address: AHLY, body: inn('800.00', 'SARA M*** K***'), date: at('2026-11-12') },
    ]);
    const loanId = lendFromSms(db, smsId('o1'), { contactId: getOrCreateContact(db, 'Sara'), amount: 50_000, accountId: A.bank, at: at('2026-11-06') });
    expect(() => repayFromSms(db, smsId('i1'), { loanId, amount: 80_000, accountId: A.bank, at: at('2026-11-12') })).toThrow(/outstanding/);
    expect(db.select().from(smsMessages).where(eq(smsMessages.id, smsId('i1'))).get()!.status).toBe('new');
    expect(db.select().from(contacts).all().map((c) => c.name)).toContain('Sara');
  });
});
