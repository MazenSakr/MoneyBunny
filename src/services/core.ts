import { and, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import { allocateProportional } from '../domain/allocate';
import { toISODate } from '../domain/dates';
import { assertPiasters } from '../domain/money';
import { auditLog, Bucket, entries, EntryType, events, postings, schema, settings, wallets } from '../db/schema';

// Both expo-sqlite (app) and better-sqlite3 (tests) are synchronous Drizzle drivers.
export type DB = BaseSQLiteDatabase<'sync', any, typeof schema>;

/** A message safe to show the user. */
export class AppError extends Error {}

/** A user-facing warning the app can override: shown with Cancel and `label`, then retried with permission. */
export class ConfirmError extends AppError {
  constructor(
    message: string,
    readonly title: string,
    readonly label: string,
  ) {
    super(message);
  }
}

// ---------- clock (overridable in tests) ----------
let clock = () => Date.now();
export const now = () => clock();
export function setClock(fn: () => number) {
  clock = fn;
}

// ---------- settings / events / audit ----------
export function getSetting(db: DB, key: string): string | null {
  return db.select().from(settings).where(eq(settings.key, key)).get()?.value ?? null;
}
export function setSetting(db: DB, key: string, value: string) {
  db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}
export function logEvent(db: DB, kind: string, refTable: string | null, refId: number | null, payload?: unknown) {
  db.insert(events)
    .values({ kind, refTable, refId, payload: payload === undefined ? null : JSON.stringify(payload), at: now() })
    .run();
}
export function logAudit(db: DB, tableName: string, rowId: number, before: unknown, after: unknown) {
  db.insert(auditLog)
    .values({ tableName, rowId, before: before ? JSON.stringify(before) : null, after: after ? JSON.stringify(after) : null, at: now() })
    .run();
}

// ---------- posting entries ----------
export interface PostingInput {
  walletId?: number | null;
  bucket?: Bucket | null;
  accountId?: number | null;
  counterWalletId?: number | null;
  loanId?: number | null;
  investmentId?: number | null;
  amount: number;
}

export type EntryHeader = Omit<typeof entries.$inferInsert, 'id' | 'recordedAt' | 'occurredOn'> & { occurredOn?: string };

const SYSTEM_TYPES: EntryType[] = ['rebalance'];

function mergePostings(list: PostingInput[]): PostingInput[] {
  const map = new Map<string, PostingInput>();
  for (const p of list) {
    assertPiasters(p.amount, 'posting');
    const key = [p.walletId ?? '', p.bucket ?? '', p.accountId ?? '', p.counterWalletId ?? '', p.loanId ?? '', p.investmentId ?? ''].join('|');
    const cur = map.get(key);
    if (cur) cur.amount += p.amount;
    else map.set(key, { ...p });
  }
  return [...map.values()].filter((p) => p.amount !== 0);
}

/**
 * Append an entry with its postings, then rebalance wallets.
 * Invariant: total liquid across wallets always equals total across accounts.
 */
export function postEntry(db: DB, header: EntryHeader, list: PostingInput[]): number {
  const merged = mergePostings(list);
  let liquid = 0;
  let account = 0;
  for (const p of merged) {
    const isWallet = p.walletId != null;
    const isAccount = p.accountId != null;
    if (isWallet === isAccount) throw new Error('A posting must target exactly one wallet or one account');
    if (isWallet && !p.bucket) throw new Error('Wallet postings need a bucket');
    if ((p.bucket === 'fronted' || p.bucket === 'owed_internal') && p.counterWalletId == null)
      throw new Error('Internal postings need a counter wallet');
    if (isWallet && p.bucket === 'liquid') liquid += p.amount;
    if (isAccount) account += p.amount;
  }
  if (liquid !== account) throw new Error(`Unbalanced entry (${header.type}): wallets ${liquid} vs accounts ${account}`);

  const occurredAt = header.occurredAt;
  const id = db
    .insert(entries)
    .values({ ...header, occurredOn: header.occurredOn ?? toISODate(occurredAt), recordedAt: now() })
    .returning({ id: entries.id })
    .get().id;
  if (merged.length) {
    db.insert(postings)
      .values(
        merged.map((p) => ({
          entryId: id,
          walletId: p.walletId ?? null,
          bucket: p.bucket ?? null,
          accountId: p.accountId ?? null,
          counterWalletId: p.counterWalletId ?? null,
          loanId: p.loanId ?? null,
          investmentId: p.investmentId ?? null,
          amount: p.amount,
        })),
      )
      .run();
  }
  if (!SYSTEM_TYPES.includes(header.type)) normalize(db, id, occurredAt);
  return id;
}

/** Run `fn` atomically. Nested calls become savepoints. */
export function tx<T>(db: DB, fn: (t: DB) => T): T {
  return db.transaction((t) => fn(t as unknown as DB));
}

// ---------- balances ----------
export interface Buckets {
  liquid: number;
  pending: number;
  lent: number;
  fronted: number;
  owed_internal: number;
  owed: number;
  soft_invested: number;
  hard_invested: number;
}
export const emptyBuckets = (): Buckets => ({
  liquid: 0,
  pending: 0,
  lent: 0,
  fronted: 0,
  owed_internal: 0,
  owed: 0,
  soft_invested: 0,
  hard_invested: 0,
});

/** What the wallet lets you spend: real cash, expected income and internal claims, minus what it owes. */
export const spendableOf = (b: Buckets) => b.liquid + b.pending + b.fronted + b.owed_internal + b.owed;
/** Everything the wallet is worth. */
export const totalOf = (b: Buckets) => spendableOf(b) + b.lent + b.soft_invested + b.hard_invested;

export function walletBuckets(db: DB, beforeMs?: number): Map<number, Buckets> {
  const rows = beforeMs
    ? db
        .select({ walletId: postings.walletId, bucket: postings.bucket, total: sql<number>`sum(${postings.amount})` })
        .from(postings)
        .innerJoin(entries, eq(entries.id, postings.entryId))
        .where(and(isNotNull(postings.walletId), lt(entries.occurredAt, beforeMs)))
        .groupBy(postings.walletId, postings.bucket)
        .all()
    : db
        .select({ walletId: postings.walletId, bucket: postings.bucket, total: sql<number>`sum(${postings.amount})` })
        .from(postings)
        .where(isNotNull(postings.walletId))
        .groupBy(postings.walletId, postings.bucket)
        .all();
  const map = new Map<number, Buckets>();
  for (const w of db.select({ id: wallets.id }).from(wallets).all()) map.set(w.id, emptyBuckets());
  for (const r of rows) {
    const b = map.get(r.walletId!) ?? emptyBuckets();
    b[r.bucket as Bucket] += Number(r.total);
    map.set(r.walletId!, b);
  }
  return map;
}

export function accountBalances(db: DB): Map<number, number> {
  const rows = db
    .select({ accountId: postings.accountId, total: sql<number>`sum(${postings.amount})` })
    .from(postings)
    .where(isNotNull(postings.accountId))
    .groupBy(postings.accountId)
    .all();
  return new Map(rows.map((r) => [r.accountId!, Number(r.total)]));
}

export function totalLiquid(db: DB): number {
  const r = db
    .select({ total: sql<number>`coalesce(sum(${postings.amount}), 0)` })
    .from(postings)
    .where(and(isNotNull(postings.walletId), eq(postings.bucket, 'liquid')))
    .get();
  return Number(r?.total ?? 0);
}

/** claims[a][b] = how much wallet a has fronted to wallet b (outstanding). */
export function internalClaims(db: DB): Map<number, Map<number, number>> {
  const rows = db
    .select({ walletId: postings.walletId, counter: postings.counterWalletId, total: sql<number>`sum(${postings.amount})` })
    .from(postings)
    .where(eq(postings.bucket, 'fronted'))
    .groupBy(postings.walletId, postings.counterWalletId)
    .all();
  const m = new Map<number, Map<number, number>>();
  for (const r of rows) {
    const v = Number(r.total);
    if (v === 0) continue;
    if (!m.has(r.walletId!)) m.set(r.walletId!, new Map());
    m.get(r.walletId!)!.set(r.counter!, v);
  }
  return m;
}

// ---------- rebalancing (fronting & settlement) ----------
/**
 * Keeps wallets consistent after every entry:
 *  1. net out claims two wallets hold on each other,
 *  2. cover any wallet whose liquid went below zero with liquid fronted by the
 *     other wallets, proportional to their liquid,
 *  3. let wallets that have liquid repay the wallets that fronted them.
 * All movements are posted as one 'rebalance' entry linked to the trigger.
 */
export function normalize(db: DB, parentEntryId: number, occurredAt: number) {
  const buckets = walletBuckets(db);
  const liquid = new Map<number, number>();
  buckets.forEach((b, id) => liquid.set(id, b.liquid));
  const claims = internalClaims(db);
  const getClaim = (a: number, b: number) => claims.get(a)?.get(b) ?? 0;
  const setClaim = (a: number, b: number, v: number) => {
    if (!claims.has(a)) claims.set(a, new Map());
    claims.get(a)!.set(b, v);
  };
  const out: PostingInput[] = [];

  const moveClaim = (creditor: number, debtor: number, delta: number) => {
    if (delta === 0) return;
    out.push({ walletId: creditor, bucket: 'fronted', counterWalletId: debtor, amount: delta });
    out.push({ walletId: debtor, bucket: 'owed_internal', counterWalletId: creditor, amount: -delta });
    setClaim(creditor, debtor, getClaim(creditor, debtor) + delta);
  };
  const moveLiquid = (from: number, to: number, amount: number) => {
    if (amount === 0) return;
    out.push({ walletId: from, bucket: 'liquid', amount: -amount });
    out.push({ walletId: to, bucket: 'liquid', amount });
    liquid.set(from, (liquid.get(from) ?? 0) - amount);
    liquid.set(to, (liquid.get(to) ?? 0) + amount);
  };

  const ids = [...liquid.keys()].sort((a, b) => a - b);

  const net = () => {
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i];
        const b = ids[j];
        const x = getClaim(a, b);
        const y = getClaim(b, a);
        if (x === 0 && y === 0) continue;
        const n = x - y;
        const [ta, tb] = n >= 0 ? [n, 0] : [0, -n];
        if (ta === x && tb === y) continue;
        moveClaim(a, b, ta - x);
        moveClaim(b, a, tb - y);
      }
  };

  const cover = () => {
    for (const w of ids) {
      const l = liquid.get(w) ?? 0;
      if (l >= 0) continue;
      const donors = ids.filter((d) => d !== w && (liquid.get(d) ?? 0) > 0);
      const avail = donors.reduce((s, d) => s + (liquid.get(d) ?? 0), 0);
      const take = Math.min(-l, avail);
      if (take <= 0) continue;
      const parts = allocateProportional(take, donors.map((d) => liquid.get(d) ?? 0));
      donors.forEach((d, k) => {
        if (parts[k] === 0) return;
        moveLiquid(d, w, parts[k]);
        moveClaim(d, w, parts[k]);
      });
    }
  };

  const settle = () => {
    for (let guard = 0; guard < ids.length * 4; guard++) {
      let changed = false;
      for (const w of ids) {
        const l = liquid.get(w) ?? 0;
        if (l <= 0) continue;
        const creditors = ids.filter((c) => getClaim(c, w) > 0);
        const debt = creditors.reduce((s, c) => s + getClaim(c, w), 0);
        if (debt <= 0) continue;
        const pay = Math.min(l, debt);
        const parts = allocateProportional(pay, creditors.map((c) => getClaim(c, w)));
        creditors.forEach((c, k) => {
          if (parts[k] === 0) return;
          moveLiquid(w, c, parts[k]);
          moveClaim(c, w, -parts[k]);
        });
        changed = true;
      }
      if (!changed) break;
    }
  };

  net();
  cover();
  net();
  settle();

  const merged = mergePostings(out);
  if (merged.length === 0) return;
  postEntry(db, { type: 'rebalance', occurredAt, amount: 0, parentEntryId }, merged);
}

// ---------- helpers ----------
export function activeWalletIds(db: DB): number[] {
  return db
    .select({ id: wallets.id })
    .from(wallets)
    .where(isNull(wallets.archivedAt))
    .orderBy(wallets.sort, wallets.id)
    .all()
    .map((w) => w.id);
}

export function reversedEntryIds(db: DB, ids?: number[]): Set<number> {
  const q = db
    .select({ id: entries.reversesEntryId })
    .from(entries)
    .where(ids ? and(isNotNull(entries.reversesEntryId), inArray(entries.reversesEntryId, ids)) : isNotNull(entries.reversesEntryId));
  return new Set(q.all().map((r) => r.id!));
}

export function isReversed(db: DB, entryId: number): boolean {
  return !!db.select({ id: entries.id }).from(entries).where(eq(entries.reversesEntryId, entryId)).get();
}
