import { describe, expect, it } from 'vitest';
import { accounts, wallets } from '../db/schema';
import { makeDb } from '../test/testDb';
import { addExpense } from './ops';
import { completeOnboarding } from './setup';
import { ingest } from './sms';
import { setWidgetHideAmounts, widgetData } from './widgetData';

describe('widget data', () => {
  it('is not ready before onboarding', () => {
    expect(widgetData(makeDb()).ready).toBe(false);
  });

  it('shows spendable, wallets and things needing attention', () => {
    const db = makeDb();
    const A = Object.fromEntries(db.select().from(accounts).all().map((a) => [a.type, a.id]));
    const W = Object.fromEntries(db.select().from(wallets).all().map((w) => [w.name.split(' ')[0], w.id]));
    completeOnboarding(db, { accountBalances: [{ accountId: A.bank, balance: 100000 }], walletBalances: [{ walletId: W.Fun, balance: 100000 }] });
    addExpense(db, { walletId: W.Fun, accountId: A.bank, amount: 25000, at: Date.now() });
    ingest(db, [{ id: 'x', address: 'BanK-AlAhly', body: 'تم خصم 50 جم من بطاقة الائتمان رقم 1111  عند TALABAT يوم 11-07 الساعة 12:00 المتاح 9000.00 جم', date: Date.now() + 1000 }]);
    const d = widgetData(db);
    expect(d).toMatchObject({ ready: true, spendable: 75000, attention: 1, hideAmounts: false });
    expect(d.wallets.find((w) => w.name.startsWith('Fun'))!.spendable).toBe(75000);
    setWidgetHideAmounts(db, true);
    expect(widgetData(db).hideAmounts).toBe(true);
  });
});
