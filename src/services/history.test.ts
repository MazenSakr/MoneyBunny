import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { accounts, historyTxns, wallets } from '../db/schema';
import { parseSmsExportCsv } from '../domain/smsCsv';
import { makeDb } from '../test/testDb';
import { DB, setClock, totalLiquid } from './core';
import { historyByMonth, historyMerchants, labelHistoryMerchant } from './history';
import { monthReport } from './queries';
import { completeOnboarding } from './setup';
import { inbox, ingestDetailed } from './sms';

let db: DB;
let W: Record<string, number>;
let A: Record<string, number>;

beforeEach(() => {
  let t = new Date(2026, 10, 4, 10).getTime();
  setClock(() => (t += 1000));
  db = makeDb();
  A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
  W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
  completeOnboarding(db, { accountBalances: [{ accountId: A.bank, balance: 1_000_000 }], walletBalances: [{ walletId: W.Savings, balance: 1_000_000 }] });
});

const CSV = `Exported on 2026-11-04 21:40 with SMS Exporter android app


DateTime,Direction,Contact,Phone,Content,Type
2026-09-01 12:00:00,Received,BanK-AlAhly,BanK-AlAhly,تم خصم 200 جم من بطاقة الائتمان رقم 1111  عند TALABAT يوم 09-01 الساعة 12:00 المتاح 10000.00 جم للمزيد اتصل ب 19623.,SMS
2026-09-02 12:00:00,Received,BanK-AlAhly,BanK-AlAhly,"تم تنفيذ تحويل لحظي من حسابكم رقم 3333 بمبلغ 100.00 جم إلى بيت ا***** و******* - ت** إ**** رقم مرجعي 000000000001 يوم 09-02 الساعة 12:00 للمزيد اتصل بـ 19623",SMS
2026-09-03 12:00:00,Received,BanK-AlAhly,BanK-AlAhly,تم خصم 300 جم من بطاقة الائتمان رقم 1111  عند MYSTERY SHOP يوم 09-03 الساعة 12:00 المتاح 9700.00 جم للمزيد اتصل ب 19623.,SMS
2026-09-04 12:00:00,Received,BanK-AlAhly,BanK-AlAhly,تم خصم 700.00EGP من بطاقة الخصم المباشر رقم 2222 عند NBE ATM205 يوم 04/09 الساعه 12:00 المتاح 2400.00 للمزيد إتصل ب 19623,SMS
2026-09-05 12:00:00,Received,BanK-AlAhly,BanK-AlAhly,هذا الكود سري يرجى عدم مشاركته مع أحد 000000,SMS
2026-11-05 12:00:00,Received,BanK-AlAhly,BanK-AlAhly,تم خصم 50 جم من بطاقة الائتمان رقم 1111  عند TALABAT يوم 11-05 الساعة 12:00 المتاح 9650.00 جم للمزيد اتصل ب 19623.,SMS
`;

describe('history import', () => {
  it('reads SMS Exporter CSVs', () => {
    const list = parseSmsExportCsv(CSV);
    expect(list).toHaveLength(6);
    expect(list[1].body).toContain('بيت ا');
    expect(list[0].date).toBe(new Date(2026, 8, 1, 12).getTime());
  });

  it('puts pre-app messages in history (never the ledger) and later ones in the inbox', () => {
    const before = totalLiquid(db);
    const r = ingestDetailed(db, parseSmsExportCsv(CSV));
    expect(r).toMatchObject({ added: 6, history: 4, inbox: 1 });
    expect(totalLiquid(db)).toBe(before);
    expect(inbox(db)).toHaveLength(1);
    const kinds = db.select().from(historyTxns).all().map((h) => h.kind).sort();
    expect(kinds).toEqual(['expense', 'expense', 'expense', 'withdrawal']);
    // Built-in hints already categorise Talabat and Beit El Zakat (→ Donations).
    const zakat = historyMerchants(db).find((m) => m.label.startsWith('بيت'))!;
    expect(zakat.walletId).toBe(W.Donations);
    // Same messages again (e.g. from the phone after the CSV) are skipped.
    expect(ingestDetailed(db, parseSmsExportCsv(CSV).map((m) => ({ ...m, id: 'phone-' + m.id })))).toMatchObject({ added: 0, skipped: 6 });
  });

  it('labels a merchant across all its history and teaches merchant memory', async () => {
    ingestDetailed(db, parseSmsExportCsv(CSV));
    const { ruleFor } = await import('./sms');
    const mystery = historyMerchants(db, { uncategorizedOnly: true });
    expect(mystery.map((m) => m.key)).toEqual(['MYSTERY SHOP']);
    labelHistoryMerchant(db, 'MYSTERY SHOP', { categoryId: 1, walletId: W.Fun, direction: 'out' });
    expect(historyMerchants(db, { uncategorizedOnly: true })).toHaveLength(0);
    expect(ruleFor(db, 'MYSTERY SHOP')).toMatchObject({ categoryId: 1, walletId: W.Fun });
    const sep = monthReport(db, '2026-09');
    expect(sep.spent).toBe(60000);
    expect(sep.historical).toBe(3);
    expect(historyByMonth(db)).toEqual([{ month: '2026-09', spent: 60000, cash: 70000, income: 0 }]);
  });

  it('marks own-account recipients as moves, not spending', () => {
    ingestDetailed(db, parseSmsExportCsv(CSV));
    labelHistoryMerchant(db, 'بيت ا* و* ت* إ*', { counterAccountId: A.brokerage, direction: 'out' });
    expect(monthReport(db, '2026-09').spent).toBe(50000);
  });
});

// Runs only when pointed at a real export: MB_REAL_SMS_CSV=/path/to.csv npx vitest run history
describe.skipIf(!process.env.MB_REAL_SMS_CSV)('real export', () => {
  it('imports a full real history', () => {
    const list = parseSmsExportCsv(readFileSync(process.env.MB_REAL_SMS_CSV!, 'utf8'));
    const r = ingestDetailed(db, list);
    const months = historyByMonth(db);
    const merchants = historyMerchants(db);
    const uncategorized = historyMerchants(db, { uncategorizedOnly: true });
    console.log({ ...r, months: months.length, merchants: merchants.length, uncategorizedMerchants: uncategorized.length, uncategorizedSpend: uncategorized.reduce((s, m) => s + m.total, 0) / 100 });
    console.log('spent', months.reduce((s, m) => s + m.spent, 0) / 100, 'cash', months.reduce((s, m) => s + m.cash, 0) / 100, 'income', months.reduce((s, m) => s + m.income, 0) / 100);
    expect(r.history).toBeGreaterThan(0);
  });
});
