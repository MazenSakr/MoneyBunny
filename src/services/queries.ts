import { and, desc, eq, gte, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import { accounts, categories, contacts, Entry, entries, EntryType, events, investments, loans, occurrences, postings, schedules, wallets } from '../db/schema';
import { ISODate, monthEnd, MonthKey, monthKey, monthStart, today } from '../domain/dates';
import { accountBalances, Buckets, DB, emptyBuckets, reversedEntryIds, spendableOf, totalOf, walletBuckets } from './core';
import { currentValue, latestValuation, principalOf } from './investments';
import { loanOutstanding, loanParts } from './loans';
import { commitments, dueItems, dueThisMonth } from './scheduling';
import { historyMonth } from './history';

export function lookups(db: DB) {
  const ws = db.select().from(wallets).orderBy(wallets.sort, wallets.id).all();
  const as = db.select().from(accounts).orderBy(accounts.sort, accounts.id).all();
  const cs = db.select().from(categories).orderBy(categories.name).all();
  const ps = db.select().from(contacts).orderBy(contacts.name).all();
  return {
    wallets: ws,
    activeWallets: ws.filter((w) => !w.archivedAt),
    accounts: as,
    activeAccounts: as.filter((a) => !a.archivedAt),
    categories: cs,
    expenseCategories: cs.filter((c) => c.kind === 'expense' && !c.archivedAt),
    contacts: ps,
    wallet: new Map(ws.map((w) => [w.id, w])),
    account: new Map(as.map((a) => [a.id, a])),
    category: new Map(cs.map((c) => [c.id, c])),
    contact: new Map(ps.map((c) => [c.id, c])),
  };
}
export type Lookups = ReturnType<typeof lookups>;

/** Expense entries that count for reporting (not reversed). Refunds are subtracted. */
function spendingRows(db: DB, from: ISODate, to: ISODate) {
  const rows = db
    .select()
    .from(entries)
    .where(and(inArray(entries.type, ['expense', 'refund', 'lend_writeoff']), gte(entries.occurredOn, from), lte(entries.occurredOn, to)))
    .all();
  const reversed = reversedEntryIds(db, rows.map((r) => r.id));
  return rows.filter((r) => !reversed.has(r.id));
}

export function spendingByWallet(db: DB, key: MonthKey): Map<number, number> {
  const m = new Map<number, number>();
  for (const r of spendingRows(db, monthStart(key), monthEnd(key))) {
    if (!r.walletId) continue;
    m.set(r.walletId, (m.get(r.walletId) ?? 0) + (r.type === 'refund' ? -r.amount : r.amount));
  }
  return m;
}

export function homeSummary(db: DB) {
  const b = walletBuckets(db);
  const L = lookups(db);
  const month = monthKey(today());
  const spent = spendingByWallet(db, month);
  const total = emptyBuckets();
  const list = L.activeWallets.map((w) => {
    const wb = b.get(w.id) ?? emptyBuckets();
    (Object.keys(total) as (keyof Buckets)[]).forEach((k) => (total[k] += wb[k]));
    return { wallet: w, buckets: wb, spendable: spendableOf(wb), total: totalOf(wb), spentThisMonth: spent.get(w.id) ?? 0 };
  });
  // Estimated (unrealized) growth of soft investments, whose returns are reinvested.
  let unrealized = 0;
  for (const inv of db.select().from(investments).where(and(isNull(investments.closedAt), eq(investments.kind, 'soft'))).all())
    unrealized += currentValue(db, inv.id) - principalOf(db, inv.id);
  const spendable = spendableOf(total);
  return {
    wallets: list,
    totals: total,
    spendable,
    accessible: spendable + total.soft_invested + unrealized,
    netWorth: totalOf(total) + unrealized,
    unrealized,
    due: dueItems(db),
    spentThisMonth: [...spent.values()].reduce((a, v) => a + v, 0),
    /** Money people owe you: not spendable, part of net worth. */
    lent: total.lent,
    /** Bills/installments still to be paid this month (not yet subtracted from Spendable). */
    dueThisMonth: dueThisMonth(db),
  };
}

export function walletDetail(db: DB, walletId: number) {
  const b = walletBuckets(db).get(walletId) ?? emptyBuckets();
  const month = monthKey(today());
  const rows = spendingRows(db, monthStart(month), monthEnd(month)).filter((r) => r.walletId === walletId);
  const byCategory = new Map<number | null, number>();
  for (const r of rows) byCategory.set(r.categoryId, (byCategory.get(r.categoryId) ?? 0) + (r.type === 'refund' ? -r.amount : r.amount));
  const inflow = db
    .select({ total: sql<number>`coalesce(sum(${postings.amount}), 0)` })
    .from(postings)
    .innerJoin(entries, eq(entries.id, postings.entryId))
    .where(
      and(
        eq(postings.walletId, walletId),
        eq(postings.bucket, 'liquid'),
        inArray(entries.type, ['income', 'payout', 'deposit', 'redeem', 'maturity']),
        gte(entries.occurredOn, monthStart(month)),
      ),
    )
    .get();
  const c = commitments(db).get(walletId) ?? { installmentsLeft: 0, billsThisMonth: 0 };
  const claims = db
    .select({ counter: postings.counterWalletId, bucket: postings.bucket, total: sql<number>`sum(${postings.amount})` })
    .from(postings)
    .where(and(eq(postings.walletId, walletId), inArray(postings.bucket, ['fronted', 'owed_internal'])))
    .groupBy(postings.counterWalletId, postings.bucket)
    .all()
    .map((r) => ({ walletId: r.counter!, bucket: r.bucket!, amount: Number(r.total) }))
    .filter((r) => r.amount !== 0);
  return {
    buckets: b,
    spendable: spendableOf(b),
    total: totalOf(b),
    spentThisMonth: rows.reduce((s, r) => s + (r.type === 'refund' ? -r.amount : r.amount), 0),
    inThisMonth: Number(inflow?.total ?? 0),
    byCategory: [...byCategory.entries()].sort((a, b2) => b2[1] - a[1]),
    commitments: c,
    claims,
  };
}

export interface ActivityFilter {
  walletId?: number;
  accountId?: number;
  categoryId?: number;
  contactId?: number;
  investmentId?: number;
  month?: MonthKey;
  types?: EntryType[];
  search?: string;
  limit?: number;
}

export interface ActivityItem {
  entry: Entry;
  reversed: boolean;
  /** Effect on the filtered wallet/account, when filtering by one. */
  delta: number | null;
}

const HIDDEN: EntryType[] = ['rebalance', 'reversal', 'income_expected'];

export function activity(db: DB, f: ActivityFilter = {}): ActivityItem[] {
  const conds = [notInArray(entries.type, HIDDEN)];
  if (f.categoryId) conds.push(eq(entries.categoryId, f.categoryId));
  if (f.contactId) conds.push(eq(entries.contactId, f.contactId));
  if (f.investmentId) conds.push(eq(entries.investmentId, f.investmentId));
  if (f.types?.length) conds.push(inArray(entries.type, f.types));
  if (f.month) conds.push(and(gte(entries.occurredOn, monthStart(f.month)), lte(entries.occurredOn, monthEnd(f.month)))!);
  if (f.search) {
    const q = `%${f.search.toLowerCase()}%`;
    conds.push(or(sql`lower(coalesce(${entries.title}, '')) like ${q}`, sql`lower(coalesce(${entries.note}, '')) like ${q}`)!);
  }
  let deltas: Map<number, number> | null = null;
  if (f.walletId || f.accountId) {
    const rows = db
      .select({ entryId: postings.entryId, total: sql<number>`sum(${postings.amount})` })
      .from(postings)
      .where(f.walletId ? eq(postings.walletId, f.walletId) : eq(postings.accountId, f.accountId!))
      .groupBy(postings.entryId)
      .all();
    deltas = new Map(rows.map((r) => [r.entryId, Number(r.total)]));
    const ids = [...deltas.keys()];
    const own = f.walletId ? or(eq(entries.walletId, f.walletId), eq(entries.toWalletId, f.walletId)) : or(eq(entries.accountId, f.accountId!), eq(entries.toAccountId, f.accountId!));
    conds.push(ids.length ? or(inArray(entries.id, ids), own)! : own!);
  }
  const list = db
    .select()
    .from(entries)
    .where(and(...conds))
    .orderBy(desc(entries.occurredAt), desc(entries.id))
    .limit(f.limit ?? 300)
    .all();
  const reversed = reversedEntryIds(db, list.map((e) => e.id));
  return list.map((entry) => ({ entry, reversed: reversed.has(entry.id), delta: deltas ? deltas.get(entry.id) ?? 0 : null }));
}

export function entryDetail(db: DB, id: number) {
  const entry = db.select().from(entries).where(eq(entries.id, id)).get();
  if (!entry) return null;
  const own = db.select().from(postings).where(eq(postings.entryId, id)).all();
  const children = db.select().from(entries).where(eq(entries.parentEntryId, id)).all();
  const childPostings = children.length ? db.select().from(postings).where(inArray(postings.entryId, children.map((c) => c.id))).all() : [];
  const reversal = db.select().from(entries).where(eq(entries.reversesEntryId, id)).get() ?? null;
  const replacement = db.select().from(entries).where(eq(entries.replacesEntryId, id)).get() ?? null;
  const replaces = entry.replacesEntryId ? db.select().from(entries).where(eq(entries.id, entry.replacesEntryId)).get() ?? null : null;
  const reverses = entry.reversesEntryId ? db.select().from(entries).where(eq(entries.id, entry.reversesEntryId)).get() ?? null : null;
  const occurrence = entry.occurrenceId ? db.select().from(occurrences).where(eq(occurrences.id, entry.occurrenceId)).get() ?? null : null;
  const schedule = occurrence ? db.select().from(schedules).where(eq(schedules.id, occurrence.scheduleId)).get() ?? null : null;
  const log = db
    .select()
    .from(events)
    .where(or(and(eq(events.refTable, 'entries'), eq(events.refId, id)), occurrence ? and(eq(events.refTable, 'occurrences'), eq(events.refId, occurrence.id)) : sql`0`))
    .orderBy(events.at)
    .all();
  return { entry, postings: own, rebalance: childPostings, reversal, replacement, replaces, reverses, occurrence, schedule, log };
}

export function accountsSummary(db: DB) {
  const bal = accountBalances(db);
  const L = lookups(db);
  return L.activeAccounts.map((a) => ({ account: a, balance: bal.get(a.id) ?? 0 }));
}

export function contactsSummary(db: DB) {
  const L = lookups(db);
  const all = db.select().from(loans).all();
  return L.contacts
    .filter((c) => !c.archivedAt)
    .map((c) => {
      const mine = all.filter((l) => l.contactId === c.id);
      let theyOwe = 0;
      let iOwe = 0;
      for (const l of mine) {
        const o = loanOutstanding(db, l.id);
        if (l.direction === 'lent') theyOwe += o;
        else iOwe += o;
      }
      return { contact: c, theyOwe, iOwe, open: mine.filter((l) => !l.closedAt).length };
    })
    .sort((a, b) => b.theyOwe + b.iOwe - (a.theyOwe + a.iOwe));
}

export function contactLoans(db: DB, contactId: number) {
  return db
    .select()
    .from(loans)
    .where(eq(loans.contactId, contactId))
    .orderBy(desc(loans.createdAt))
    .all()
    .map((l) => {
      const first = db.select().from(entries).where(and(eq(entries.loanId, l.id), ne(entries.type, 'rebalance'))).orderBy(entries.id).limit(1).get();
      return { loan: l, outstanding: loanOutstanding(db, l.id), original: first?.amount ?? 0, title: first?.title ?? l.note, parts: loanParts(db, l.id) };
    });
}

export function investmentsSummary(db: DB) {
  return db
    .select()
    .from(investments)
    .orderBy(investments.closedAt, desc(investments.createdAt))
    .all()
    .map((inv) => ({
      investment: inv,
      principal: principalOf(db, inv.id),
      value: inv.closedAt ? 0 : currentValue(db, inv.id),
      valuation: latestValuation(db, inv.id) ?? null,
      schedules: db.select().from(schedules).where(eq(schedules.investmentId, inv.id)).all(),
    }));
}

export function monthReport(db: DB, key: MonthKey) {
  const from = monthStart(key);
  const to = monthEnd(key);
  const incomeRows = db
    .select()
    .from(entries)
    .where(and(inArray(entries.type, ['income', 'payout']), gte(entries.occurredOn, from), lte(entries.occurredOn, to)))
    .all();
  const revIncome = reversedEntryIds(db, incomeRows.map((r) => r.id));
  const income = incomeRows.filter((r) => !revIncome.has(r.id)).reduce((s, r) => s + r.amount, 0);
  const spend = spendingRows(db, from, to);
  const byWallet = new Map<number, number>();
  const byCategory = new Map<number | null, number>();
  const byDay = new Map<string, number>();
  let spent = 0;
  for (const r of spend) {
    const v = r.type === 'refund' ? -r.amount : r.amount;
    spent += v;
    if (r.walletId) byWallet.set(r.walletId, (byWallet.get(r.walletId) ?? 0) + v);
    byCategory.set(r.categoryId, (byCategory.get(r.categoryId) ?? 0) + v);
    byDay.set(r.occurredOn, (byDay.get(r.occurredOn) ?? 0) + v);
  }
  // Months before you started the app come from imported bank history.
  let historical = 0;
  let count = spend.filter((r) => r.type === 'expense').length;
  let inc = income;
  for (const h of historyMonth(db, key)) {
    const v = h.amount ?? 0;
    if (h.kind === 'income') inc += v;
    if (h.kind !== 'expense' && h.kind !== 'refund') continue;
    const signed = h.kind === 'refund' ? -v : v;
    spent += signed;
    historical++;
    if (h.kind === 'expense') count++;
    if (h.walletId) byWallet.set(h.walletId, (byWallet.get(h.walletId) ?? 0) + signed);
    byCategory.set(h.categoryId, (byCategory.get(h.categoryId) ?? 0) + signed);
    byDay.set(h.occurredOn, (byDay.get(h.occurredOn) ?? 0) + signed);
  }
  return {
    income: inc,
    spent,
    net: inc - spent,
    historical,
    count,
    byWallet: [...byWallet.entries()].sort((a, b) => b[1] - a[1]),
    byCategory: [...byCategory.entries()].sort((a, b) => b[1] - a[1]),
    byDay,
  };
}

/** Most-used wallet for a category (and vice-versa) from your own history. */
export function usualPairs(db: DB) {
  const rows = db
    .select({ walletId: entries.walletId, categoryId: entries.categoryId, n: sql<number>`count(*)` })
    .from(entries)
    .where(and(eq(entries.type, 'expense'), sql`${entries.walletId} is not null`, sql`${entries.categoryId} is not null`))
    .groupBy(entries.walletId, entries.categoryId)
    .all();
  const walletForCategory = new Map<number, { id: number; n: number }>();
  const categoriesForWallet = new Map<number, { id: number; n: number }[]>();
  for (const r of rows) {
    const n = Number(r.n);
    const w = walletForCategory.get(r.categoryId!);
    if (!w || n > w.n) walletForCategory.set(r.categoryId!, { id: r.walletId!, n });
    const list = categoriesForWallet.get(r.walletId!) ?? [];
    list.push({ id: r.categoryId!, n });
    categoriesForWallet.set(r.walletId!, list);
  }
  categoriesForWallet.forEach((l) => l.sort((a, b) => b.n - a.n));
  return { walletForCategory, categoriesForWallet };
}

export function allSchedules(db: DB) {
  return db.select().from(schedules).orderBy(schedules.archivedAt, schedules.kind, schedules.name).all();
}

export function lastUsed(db: DB) {
  const e = db.select().from(entries).where(eq(entries.type, 'expense')).orderBy(desc(entries.id)).limit(1).get();
  return { accountId: e?.accountId ?? null, walletId: e?.walletId ?? null };
}
