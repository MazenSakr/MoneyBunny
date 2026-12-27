import { and, eq, gte, inArray, isNull } from 'drizzle-orm';
import { accounts, categories, entries, historyTxns, merchantRules } from '../db/schema';
import { merchantKey } from '../domain/sms';
import { DB, now, reversedEntryIds } from './core';
import { addExpense, addIncome } from './ops';

/**
 * Quick-add templates, learned from what you actually log (nothing is pre-baked):
 * your recent expenses/incomes plus your labeled bank history, grouped by what it was,
 * which wallet/category and which account, ranked by how often and how recently.
 */
export interface Template {
  key: string;
  kind: 'expense' | 'income';
  title: string;
  walletId: number | null;
  categoryId: number | null;
  accountId: number | null;
  /** Typical amount (median). */
  amount: number;
  /** The amount barely varies (e.g. a top-up), so logging it as-is is accurate. */
  fixed: boolean;
  uses: number;
  lastAt: number;
}

interface Obs {
  kind: 'expense' | 'income';
  title: string;
  walletId: number | null;
  categoryId: number | null;
  accountId: number | null;
  amount: number;
  at: number;
  fromApp: boolean;
}

const WINDOW_DAYS = 120;
const HALF_LIFE_DAYS = 30;

export function templates(db: DB, opts: { limit?: number; kind?: 'expense' | 'income'; asOf?: number } = {}): Template[] {
  const asOf = opts.asOf ?? now();
  const since = asOf - WINDOW_DAYS * 86400000;
  const cats = new Map(db.select().from(categories).all().map((c) => [c.id, c]));
  const obs: Obs[] = [];

  // What you logged in the app (scheduled bills/incomes and IOUs excluded: they log themselves).
  const rows = db
    .select()
    .from(entries)
    .where(and(inArray(entries.type, ['expense', 'income']), gte(entries.occurredAt, since), isNull(entries.occurrenceId), isNull(entries.loanId)))
    .all();
  const reversed = reversedEntryIds(db, rows.map((r) => r.id));
  for (const e of rows) {
    if (reversed.has(e.id)) continue;
    const title = e.title?.trim() || (e.categoryId ? cats.get(e.categoryId)?.name : null) || (e.type === 'income' ? 'Income' : 'Expense');
    obs.push({
      kind: e.type === 'income' ? 'income' : 'expense',
      title,
      walletId: e.walletId,
      categoryId: e.categoryId,
      accountId: e.accountId,
      amount: e.amount,
      at: e.occurredAt,
      fromApp: true,
    });
  }

  // Labeled bank history from before the app (only where we know the wallet).
  const bank = db.select().from(accounts).all().find((a) => a.type === 'bank' && !a.archivedAt)?.id ?? null;
  const card = db.select().from(accounts).all().find((a) => a.type === 'credit_card' && !a.archivedAt)?.id ?? null;
  const rules = new Map(db.select().from(merchantRules).all().map((r) => [r.key, r]));
  for (const h of db.select().from(historyTxns).where(and(eq(historyTxns.kind, 'expense'), gte(historyTxns.occurredAt, since))).all()) {
    if (!h.amount || !h.merchant) continue;
    const rule = h.merchantKey ? rules.get(h.merchantKey) : undefined;
    const walletId = h.walletId ?? rule?.walletId ?? null;
    if (!walletId) continue;
    obs.push({
      kind: 'expense',
      title: rule?.title || h.merchant,
      walletId,
      categoryId: h.categoryId ?? rule?.categoryId ?? null,
      accountId: rule?.accountId ?? (h.channel === 'credit_card' ? card : bank),
      amount: h.amount,
      at: h.occurredAt,
      fromApp: false,
    });
  }

  const groups = new Map<string, Obs[]>();
  for (const o of obs) {
    if (opts.kind && o.kind !== opts.kind) continue;
    const titleKey = merchantKey(o.title) || o.title.toLowerCase();
    const key = [o.kind, titleKey, o.walletId ?? '', o.categoryId ?? '', o.accountId ?? ''].join('|');
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }

  const out: (Template & { score: number })[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const amounts = list.map((o) => o.amount).sort((a, b) => a - b);
    const median = amounts[Math.floor(amounts.length / 2)];
    const fixed = amounts.every((a) => Math.abs(a - median) <= Math.max(100, median * 0.02));
    // Recent uses count more; what you do in the app counts more than old bank history.
    const score = list.reduce((s, o) => s + Math.pow(0.5, (asOf - o.at) / 86400000 / HALF_LIFE_DAYS) * (o.fromApp ? 2 : 1), 0);
    const latest = list.reduce((a, b) => (b.at > a.at ? b : a));
    out.push({
      key,
      kind: latest.kind,
      title: latest.title,
      walletId: latest.walletId,
      categoryId: latest.categoryId,
      accountId: latest.accountId,
      amount: median,
      fixed,
      uses: list.length,
      lastAt: latest.at,
      score,
    });
  }
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 8)
    .map(({ score: _s, ...t }) => t);
}

export function findTemplate(db: DB, key: string): Template | null {
  return templates(db, { limit: 50 }).find((t) => t.key === key) ?? null;
}

/** Logs a template right away at its typical amount (used by the widget). */
export function logTemplate(db: DB, key: string, at: number = now()): { entryId: number; template: Template } {
  const t = findTemplate(db, key);
  if (!t) throw new Error('That shortcut is no longer in your usual list.');
  if (!t.walletId && t.kind === 'expense') throw new Error('Open the app to log this one.');
  const fallbackAccount = db.select().from(accounts).all().find((a) => a.type === 'bank' && !a.archivedAt)?.id ?? null;
  const accountId = t.accountId ?? fallbackAccount;
  if (!accountId) throw new Error('Open the app to log this one.');
  const entryId =
    t.kind === 'expense'
      ? addExpense(db, { walletId: t.walletId!, categoryId: t.categoryId, accountId, amount: t.amount, at, title: t.title, enforceLimit: false })
      : addIncome(db, { amount: t.amount, accountId, at, title: t.title, walletId: t.walletId });
  return { entryId, template: t };
}

