import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { historyTxns, HistoryKind } from '../db/schema';
import { monthEnd, MonthKey, monthStart } from '../domain/dates';
import { DB, logEvent, now, tx } from './core';
import { learnMerchant } from './sms';

/** Imported history is reference data: changing its labels doesn't touch the ledger. */

export function historyRange(db: DB) {
  const r = db
    .select({ from: sql<string>`min(${historyTxns.occurredOn})`, to: sql<string>`max(${historyTxns.occurredOn})`, n: sql<number>`count(*)` })
    .from(historyTxns)
    .get();
  return { from: r?.from ?? null, to: r?.to ?? null, count: Number(r?.n ?? 0) };
}


/** Spending per month (expenses minus refunds), plus cash withdrawn and money in. */
export function historyByMonth(db: DB) {
  const rows = db
    .select({ month: sql<string>`substr(${historyTxns.occurredOn}, 1, 7)`, kind: historyTxns.kind, total: sql<number>`coalesce(sum(${historyTxns.amount}), 0)` })
    .from(historyTxns)
    .groupBy(sql`substr(${historyTxns.occurredOn}, 1, 7)`, historyTxns.kind)
    .all();
  const map = new Map<string, { month: string; spent: number; cash: number; income: number }>();
  for (const r of rows) {
    const m = map.get(r.month) ?? { month: r.month, spent: 0, cash: 0, income: 0 };
    const v = Number(r.total);
    if (r.kind === 'expense') m.spent += v;
    if (r.kind === 'refund') m.spent -= v;
    if (r.kind === 'withdrawal') m.cash += v;
    if (r.kind === 'income') m.income += v;
    map.set(r.month, m);
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export interface HistoryMerchant {
  key: string;
  label: string;
  kind: HistoryKind;
  count: number;
  total: number;
  categoryId: number | null;
  walletId: number | null;
  last: string;
}

/** Merchants/recipients in history, biggest first — label each once instead of every message. */
export function historyMerchants(db: DB, opts: { kinds?: HistoryKind[]; uncategorizedOnly?: boolean } = {}): HistoryMerchant[] {
  const kinds = opts.kinds ?? ['expense', 'refund', 'income', 'move'];
  const rows = db
    .select()
    .from(historyTxns)
    .where(and(inArray(historyTxns.kind, kinds), sql`${historyTxns.merchantKey} is not null`))
    .orderBy(desc(historyTxns.occurredAt))
    .all();
  const map = new Map<string, HistoryMerchant>();
  for (const r of rows) {
    const k = `${r.kind === 'income' ? 'in' : 'out'}:${r.merchantKey}`;
    const m = map.get(k) ?? { key: r.merchantKey!, label: r.merchant ?? r.merchantKey!, kind: r.kind, count: 0, total: 0, categoryId: r.categoryId, walletId: r.walletId, last: r.occurredOn };
    m.count++;
    m.total += (r.amount ?? 0) * (r.kind === 'refund' ? -1 : 1);
    map.set(k, m);
  }
  let list = [...map.values()];
  if (opts.uncategorizedOnly) list = list.filter((m) => m.kind === 'expense' && !m.categoryId);
  return list.sort((a, b) => b.total - a.total);
}

/**
 * Labels every past transaction of a merchant at once, and teaches merchant memory
 * so its future bank messages arrive pre-filled. `counterAccountId` marks it as
 * one of your own accounts (e.g. Thndr): those become moves, not spending.
 */
export function labelHistoryMerchant(
  db: DB,
  key: string,
  l: { categoryId?: number | null; walletId?: number | null; counterAccountId?: number | null; title?: string | null; direction: 'in' | 'out' },
) {
  tx(db, (t) => {
    const kinds: HistoryKind[] = l.direction === 'in' ? ['income', 'move'] : ['expense', 'refund', 'move'];
    const rows = t
      .select({ id: historyTxns.id, kind: historyTxns.kind, merchant: historyTxns.merchant })
      .from(historyTxns)
      .where(and(eq(historyTxns.merchantKey, key), inArray(historyTxns.kind, kinds)))
      .all();
    for (const r of rows) {
      const kind: HistoryKind = l.counterAccountId ? 'move' : r.kind === 'move' ? (l.direction === 'in' ? 'income' : 'expense') : r.kind;
      t.update(historyTxns)
        .set({ kind, categoryId: l.counterAccountId ? null : l.categoryId ?? null, walletId: l.counterAccountId ? null : l.walletId ?? null })
        .where(eq(historyTxns.id, r.id))
        .run();
    }
    const sample = rows[0]?.merchant ?? key;
    learnMerchant(t, sample, {
      ...(l.categoryId !== undefined ? { categoryId: l.categoryId } : {}),
      ...(l.walletId !== undefined ? { walletId: l.walletId } : {}),
      ...(l.counterAccountId !== undefined ? { counterAccountId: l.counterAccountId } : {}),
      ...(l.title !== undefined ? { title: l.title } : {}),
    });
    logEvent(t, 'history_labeled', null, null, { key, ...l, rows: rows.length, at: now() });
  });
}

/** History spending for a month, for the monthly report (before you started the app). */
export function historyMonth(db: DB, key: MonthKey) {
  const rows = db
    .select()
    .from(historyTxns)
    .where(and(gte(historyTxns.occurredOn, monthStart(key)), lte(historyTxns.occurredOn, monthEnd(key))))
    .all();
  return rows;
}

export function historyFor(db: DB, key: string, limit = 50) {
  return db.select().from(historyTxns).where(eq(historyTxns.merchantKey, key)).orderBy(desc(historyTxns.occurredAt)).limit(limit).all();
}
