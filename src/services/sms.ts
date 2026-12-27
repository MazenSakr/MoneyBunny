import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { accounts, categories, contacts, entries, historyTxns, HistoryKind, loans, merchantRules, occurrences, schedules, smsMessages, SmsMessage, wallets } from '../db/schema';
import { findHint } from '../domain/merchantHints';
import { diffDays, toISODate } from '../domain/dates';
import { estimateForeignCharge, merchantKey, parseSms, resolveDueDate, SmsDraft } from '../domain/sms';
import { setStatement } from './card';
import { DB, getSetting, logEvent, now, reversedEntryIds, setSetting, tx } from './core';
import { addExpense, replaceEntry, reverseEntry } from './ops';
import { confirmOccurrence, createSchedule, INCOME_LIKE, materialize } from './scheduling';
import { lend, loanOutstanding, repayLent } from './loans';

export interface IncomingSms {
  id: string;
  address: string;
  body: string;
  date: number;
}

// ---------- settings ----------
export function getSenders(db: DB): string[] {
  try {
    return JSON.parse(getSetting(db, 'sms.senders') ?? '[]');
  } catch {
    return [];
  }
}
export function setSenders(db: DB, senders: string[]) {
  setSetting(db, 'sms.senders', JSON.stringify([...new Set(senders)]));
}
export function lastScanAt(db: DB): number | null {
  const v = getSetting(db, 'sms.lastScanAt');
  return v ? Number(v) : null;
}
export function setLastScanAt(db: DB, ms: number) {
  setSetting(db, 'sms.lastScanAt', String(ms));
}

// ---------- import ----------
/** Latest available card limit reported before `beforeMs` (for estimating foreign charges). */
function previousCardAvailable(db: DB, beforeMs: number): number | null {
  const recent = db
    .select({ parsed: smsMessages.parsed })
    .from(smsMessages)
    .where(sql`${smsMessages.receivedAt} < ${beforeMs}`)
    .orderBy(desc(smsMessages.receivedAt))
    .limit(30)
    .all();
  for (const r of recent) {
    const d = JSON.parse(r.parsed) as SmsDraft;
    if (d.isCard && d.kind === 'purchase' && d.balance != null) return d.balance;
  }
  return null;
}

/** When you started using the app; bank messages before this are history, not inbox items. */
export function appStartMs(db: DB): number | null {
  const v = getSetting(db, 'onboardedAt');
  if (v) return Number(v);
  const first = db.select({ at: entries.occurredAt }).from(entries).orderBy(entries.occurredAt).limit(1).get();
  return first?.at ?? null;
}

const OWN_MOVE_KINDS = new Set(['transfer_out', 'transfer_in']);

/** How a pre-app message counts in history (null = not a money movement worth keeping). */
export function classifyHistory(db: DB, d: SmsDraft): { kind: HistoryKind; categoryId: number | null; walletId: number | null } | null {
  const s = suggestionFor(db, d.merchant);
  if (s?.counterAccountId && OWN_MOVE_KINDS.has(d.kind)) return { kind: 'move', categoryId: null, walletId: null };
  switch (d.kind) {
    case 'purchase':
    case 'transfer_out':
    case 'card_installment':
      return { kind: 'expense', categoryId: s?.categoryId ?? null, walletId: s?.walletId ?? null };
    case 'refund':
      return { kind: 'refund', categoryId: s?.categoryId ?? null, walletId: s?.walletId ?? null };
    case 'credit':
    case 'transfer_in':
      return { kind: 'income', categoryId: null, walletId: s?.walletId ?? null };
    case 'withdrawal':
      return { kind: 'withdrawal', categoryId: null, walletId: null };
    case 'card_payment':
      return { kind: 'card_payment', categoryId: null, walletId: null };
    default:
      return null;
  }
}

function channelOf(d: SmsDraft): string {
  if (d.isCard) return 'credit_card';
  if (d.kind === 'transfer_out' || d.kind === 'transfer_in') return 'instapay';
  if (d.kind === 'withdrawal') return 'atm';
  return 'bank';
}

export interface IngestResult {
  added: number;
  inbox: number;
  history: number;
  skipped: number;
}

/**
 * Stores new messages, deduped by device id and by same sender + text within 2 minutes
 * (so a CSV export and the phone's inbox don't double up). OTPs and notices are filed away.
 * Messages from before you started the app go to history instead of the inbox.
 */
export function ingestDetailed(db: DB, input: IncomingSms[]): IngestResult {
  const res: IngestResult = { added: 0, inbox: 0, history: 0, skipped: 0 };
  if (!input.length) return res;
  // Oldest first, so each message can look back at the one before it.
  const list = [...input].sort((a, b) => a.date - b.date);
  const start = appStartMs(db);
  const existingIds = new Set(
    db
      .select({ d: smsMessages.deviceId })
      .from(smsMessages)
      .where(inArray(smsMessages.deviceId, list.map((m) => m.id)))
      .all()
      .map((r) => r.d),
  );
  const near = new Map<string, number[]>();
  for (const r of db
    .select({ a: smsMessages.address, b: smsMessages.body, at: smsMessages.receivedAt })
    .from(smsMessages)
    .where(and(gte(smsMessages.receivedAt, list[0].date - 120000), lte(smsMessages.receivedAt, list[list.length - 1].date + 120000)))
    .all()) {
    const k = `${r.a}|${r.b}`;
    near.set(k, [...(near.get(k) ?? []), r.at]);
  }
  const isDuplicate = (m: IncomingSms) => existingIds.has(m.id) || (near.get(`${m.address}|${m.body}`) ?? []).some((at) => Math.abs(at - m.date) <= 120000);

  tx(db, (t) => {
    for (const m of list) {
      if (isDuplicate(m)) {
        res.skipped++;
        continue;
      }
      const draft = parseSms(m.body, m.address);
      draft.estimatedEgp = estimateForeignCharge(draft, previousCardAvailable(t, m.date));
      const noise = draft.kind === 'otp' || (draft.kind === 'info' && draft.amount == null);
      const pre = start != null && m.date < start;
      const id = t
        .insert(smsMessages)
        .values({
          deviceId: m.id,
          address: m.address,
          body: m.body,
          receivedAt: m.date,
          parsed: JSON.stringify(draft),
          status: noise ? 'ignored' : pre ? 'history' : 'new',
          createdAt: now(),
          resolvedAt: noise || pre ? now() : null,
        })
        .returning({ id: smsMessages.id })
        .get().id;
      existingIds.add(m.id);
      near.set(`${m.address}|${m.body}`, [...(near.get(`${m.address}|${m.body}`) ?? []), m.date]);
      res.added++;
      if (noise) continue;
      if (!pre) {
        res.inbox++;
        continue;
      }
      const c = classifyHistory(t, draft);
      if (!c) continue;
      t.insert(historyTxns)
        .values({
          smsId: id,
          kind: c.kind,
          occurredAt: m.date,
          occurredOn: toISODate(m.date),
          amount: egpAmount(draft),
          merchant: draft.merchant,
          merchantKey: draft.merchant ? merchantKey(draft.merchant) : null,
          categoryId: c.categoryId,
          walletId: c.walletId,
          channel: channelOf(draft),
          createdAt: now(),
        })
        .run();
      res.history++;
    }
  });
  if (res.added) logEvent(db, 'sms_imported', null, null, res);
  return res;
}

export function ingest(db: DB, input: IncomingSms[]): number {
  return ingestDetailed(db, input).added;
}

/** Re-runs the parser over stored messages (after parser updates). Doesn't touch handled ones. */
export function reparseAll(db: DB) {
  tx(db, (t) => {
    for (const m of t.select().from(smsMessages).where(eq(smsMessages.status, 'new')).orderBy(smsMessages.receivedAt).all()) {
      const d = parseSms(m.body, m.address);
      d.estimatedEgp = estimateForeignCharge(d, previousCardAvailable(t, m.receivedAt));
      t.update(smsMessages).set({ parsed: JSON.stringify(d) }).where(eq(smsMessages.id, m.id)).run();
    }
  });
}

// ---------- suggestions ----------
export function draftOf(m: SmsMessage): SmsDraft {
  return JSON.parse(m.parsed) as SmsDraft;
}

/** The amount in EGP: as stated, or estimated for foreign-currency card charges. */
export function egpAmount(d: SmsDraft): number | null {
  if (!d.currency || d.currency === 'EGP') return d.amount;
  return d.estimatedEgp ?? null;
}

/** Learned rule for a merchant: exact key, else one key extending the other ("UBER TRIP" ~ "UBER TRIP HELP"). */
export function ruleFor(db: DB, merchant: string | null) {
  if (!merchant) return null;
  const key = merchantKey(merchant);
  if (!key) return null;
  const exact = db.select().from(merchantRules).where(eq(merchantRules.key, key)).get();
  if (exact) return exact;
  const first = key.split(' ')[0];
  const near = db
    .select()
    .from(merchantRules)
    .where(sql`${merchantRules.key} = ${first} or ${merchantRules.key} like ${first + ' %'}`)
    .all()
    .filter((r) => key.startsWith(r.key + ' ') || r.key.startsWith(key + ' '));
  return near.sort((a, b) => b.key.length - a.key.length || b.hits - a.hits)[0] ?? null;
}

/** What to pre-fill for a merchant: your own learned rule, else a built-in hint. */
export interface Suggestion {
  source: 'learned' | 'hint';
  title: string | null;
  walletId: number | null;
  categoryId: number | null;
  accountId: number | null;
  /** This recipient is one of your own accounts (money moved, not spent). */
  counterAccountId: number | null;
  /** This sender pays a recurring income (e.g. salary). */
  scheduleId: number | null;
}

export function suggestionFor(db: DB, merchant: string | null): Suggestion | null {
  const rule = ruleFor(db, merchant);
  if (rule) return { source: 'learned', title: rule.title, walletId: rule.walletId, categoryId: rule.categoryId, accountId: rule.accountId, counterAccountId: rule.counterAccountId, scheduleId: rule.scheduleId };
  const hint = findHint(merchant);
  if (!hint) return null;
  const cat = db.select().from(categories).all().find((c) => !c.archivedAt && c.name.toLowerCase() === hint.category.toLowerCase());
  const wal = hint.wallet ? db.select().from(wallets).all().find((w) => !w.archivedAt && w.name.toLowerCase() === hint.wallet!.toLowerCase()) : undefined;
  if (!cat && !wal) return null;
  return { source: 'hint', title: hint.title ?? null, walletId: wal?.id ?? null, categoryId: cat?.id ?? null, accountId: null, counterAccountId: null, scheduleId: null };
}

/** Which account the message is about: learned from card/account digits, else by type. */
export function accountFor(db: DB, draft: SmsDraft): number | null {
  if (draft.last4) {
    const learned = getSetting(db, `sms.last4.${draft.last4}`);
    if (learned) return Number(learned);
  }
  const all = db.select().from(accounts).all().filter((a) => !a.archivedAt);
  const type = draft.isCard ? 'credit_card' : 'bank';
  return all.find((a) => a.type === type)?.id ?? all[0]?.id ?? null;
}

/** A due income/bill this message probably is (same direction, amount within 25%, within 10 days). */
export function matchOccurrence(db: DB, m: SmsMessage) {
  const d = draftOf(m);
  const day = toISODate(m.receivedAt);
  if (d.kind === 'card_payment') {
    const cards = db
      .select({ occurrence: occurrences, schedule: schedules })
      .from(occurrences)
      .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
      .where(and(eq(occurrences.status, 'due'), eq(schedules.kind, 'card_payment')))
      .all();
    const hit = cards.find(({ occurrence: o }) => Math.abs(diffDays(o.dueDate, day)) <= 10);
    return hit ? { ...hit, linked: false } : null;
  }
  if (!d.amount || d.direction === 0) return null;
  const due = db
    .select({ occurrence: occurrences, schedule: schedules })
    .from(occurrences)
    .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
    .where(eq(occurrences.status, 'due'))
    .all();
  // A sender you've linked to an income (your salary payer) matches it at any amount.
  const linked = ruleFor(db, d.merchant)?.scheduleId;
  if (linked && d.direction > 0) {
    const hit = due
      .filter(({ occurrence: o, schedule: s }) => s.id === linked && Math.abs(diffDays(o.dueDate, day)) <= 20)
      .sort((a, b) => Math.abs(diffDays(a.occurrence.dueDate, day)) - Math.abs(diffDays(b.occurrence.dueDate, day)))[0];
    if (hit) return { ...hit, linked: true };
  }
  const candidates = due.filter(({ occurrence: o, schedule: s }) => {
    const incoming = INCOME_LIKE.includes(s.kind) || s.kind === 'investment_maturity';
    if ((d.direction > 0) !== incoming) return false;
    if (s.kind === 'card_payment') return false;
    const amount = egpAmount(d) ?? d.amount!;
    const ref = o.expectedAmount || amount;
    return Math.abs(amount - ref) <= ref * 0.25 && Math.abs(diffDays(o.dueDate, day)) <= 10;
  });
  candidates.sort((a, b) => Math.abs(a.occurrence.expectedAmount - d.amount!) - Math.abs(b.occurrence.expectedAmount - d.amount!));
  return candidates[0] ? { ...candidates[0], linked: false } : null;
}

/**
 * A bill/installment that was already logged (posted automatically, or confirmed by
 * hand) which this outgoing message is probably the bank's notice for. Without this,
 * logging the message as an expense would count the payment twice.
 */
export function matchAlreadyLogged(db: DB, m: SmsMessage) {
  const d = draftOf(m);
  const amount = egpAmount(d);
  if (d.direction >= 0 || !amount) return null;
  const day = toISODate(m.receivedAt);
  const linked = new Set(
    db
      .select({ e: smsMessages.entryId })
      .from(smsMessages)
      .where(sql`${smsMessages.entryId} is not null`)
      .all()
      .map((r) => r.e),
  );
  const rows = db
    .select({ occurrence: occurrences, schedule: schedules, entry: entries })
    .from(occurrences)
    .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
    .innerJoin(entries, eq(entries.id, occurrences.entryId))
    .where(and(eq(occurrences.status, 'confirmed'), inArray(schedules.kind, ['bill', 'installment'])))
    .all()
    .filter(({ occurrence: o, entry: e }) => {
      if (linked.has(e.id) || e.smsId) return false;
      if (Math.abs(diffDays(o.dueDate, day)) > 5) return false;
      const ref = e.amount || o.expectedAmount;
      return Math.abs(amount - ref) <= ref * 0.25;
    })
    .filter(({ entry: e }) => !reversedEntryIds(db, [e.id]).has(e.id));
  rows.sort((a, b) => Math.abs(a.entry.amount - amount) - Math.abs(b.entry.amount - amount));
  return rows[0] ?? null;
}

/**
 * Links a bank message to the payment already logged for it. If the bank's amount or
 * account differs (e.g. a USD subscription), the logged payment is corrected (append-only:
 * reversed and re-confirmed with the real figures).
 */
export function linkToLogged(db: DB, smsId: number, occurrenceId: number) {
  return tx(db, (t) => {
    const m = t.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
    const occ = t.select().from(occurrences).where(eq(occurrences.id, occurrenceId)).get();
    if (!m || !occ?.entryId) throw new Error('Nothing to link');
    const d = draftOf(m);
    const entry = t.select().from(entries).where(eq(entries.id, occ.entryId)).get()!;
    const amount = egpAmount(d) ?? entry.amount;
    const accountId = ruleFor(t, d.merchant)?.accountId ?? accountFor(t, d) ?? entry.accountId;
    if (amount === entry.amount && accountId === entry.accountId) {
      markLogged(t, smsId, entry.id, { merchant: d.merchant, accountId });
      return entry.id;
    }
    reverseEntry(t, entry.id, 'Corrected from bank message');
    const newId = confirmOccurrence(t, occurrenceId, { amount, date: toISODate(m.receivedAt), accountId });
    markLogged(t, smsId, newId, { merchant: d.merchant, accountId });
    return newId;
  });
}

/**
 * An expense you already logged by hand (or from a quick-add/widget shortcut) that this
 * outgoing message is probably the bank's notice for: within 2 days, amount within 15%.
 * Prefers one whose title matches the merchant.
 */
export function matchLoggedEntry(db: DB, m: SmsMessage) {
  const d = draftOf(m);
  const amount = egpAmount(d);
  if (d.direction >= 0 || !amount) return null;
  const linked = new Set(
    db
      .select({ e: smsMessages.entryId })
      .from(smsMessages)
      .where(sql`${smsMessages.entryId} is not null`)
      .all()
      .map((r) => r.e),
  );
  const candidates = db
    .select()
    .from(entries)
    .where(and(eq(entries.type, 'expense'), sql`${entries.occurrenceId} is null`, sql`${entries.smsId} is null`, sql`${entries.loanId} is null`, gte(entries.occurredAt, m.receivedAt - 2 * 86400000), lte(entries.occurredAt, m.receivedAt + 86400000)))
    .all()
    .filter((e) => !linked.has(e.id) && Math.abs(e.amount - amount) <= e.amount * 0.15);
  const reversed = reversedEntryIds(db, candidates.map((e) => e.id));
  const key = d.merchant ? merchantKey(d.merchant) : null;
  const score = (e: (typeof candidates)[number]) =>
    (key && e.title && merchantKey(e.title) === key ? 0 : 1) * 1e12 + Math.abs(e.amount - amount) * 1e6 + Math.abs(e.occurredAt - m.receivedAt) / 1000;
  return candidates.filter((e) => !reversed.has(e.id)).sort((a, b) => score(a) - score(b))[0] ?? null;
}

/**
 * Links a bank message to an expense you logged yourself. If the bank's amount or account
 * differ, the expense is corrected (append-only: reversed and replaced). Either way the
 * merchant is remembered with that expense's wallet and category.
 */
export function linkToEntry(db: DB, smsId: number, entryId: number) {
  return tx(db, (t) => {
    const m = t.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
    const e = t.select().from(entries).where(eq(entries.id, entryId)).get();
    if (!m || !e) throw new Error('Nothing to link');
    const d = draftOf(m);
    const amount = egpAmount(d) ?? e.amount;
    const accountId = accountFor(t, d) ?? e.accountId;
    let id = e.id;
    if (amount !== e.amount || accountId !== e.accountId) {
      id = replaceEntry(t, e.id, (tt, replacesEntryId) =>
        addExpense(tt, { walletId: e.walletId!, categoryId: e.categoryId, accountId, amount, at: e.occurredAt, title: e.title, note: e.note, replacesEntryId, smsId, enforceLimit: false }),
      );
    }
    markLogged(t, smsId, id, { merchant: d.merchant, title: e.title, walletId: e.walletId, categoryId: e.categoryId, accountId });
    return id;
  });
}

/** Every due income you could confirm with this incoming message (for picking by hand). */
export function dueIncomes(db: DB) {
  return db
    .select({ occurrence: occurrences, schedule: schedules })
    .from(occurrences)
    .innerJoin(schedules, eq(schedules.id, occurrences.scheduleId))
    .where(and(eq(occurrences.status, 'due'), eq(schedules.kind, 'income')))
    .orderBy(occurrences.dueDate)
    .all();
}

/**
 * Turns an incoming payment into a monthly income (e.g. social insurance): creates the
 * schedule starting on this message's day, books this payment as its first occurrence,
 * and links the sender so future payments match it.
 */
export function startRecurringFromSms(db: DB, smsId: number, i: { name: string; amount: number; accountId: number; walletId?: number | null; mode?: 'auto' | 'confirm' }) {
  return tx(db, (t) => {
    const m = t.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
    if (!m) throw new Error('Message not found');
    const d = draftOf(m);
    const day = toISODate(m.receivedAt);
    const scheduleId = createSchedule(t, {
      kind: 'income',
      name: i.name,
      amount: i.amount,
      rule: { freq: 'months', interval: 1, day: Number(day.slice(8)) },
      startDate: day,
      mode: i.mode ?? 'confirm',
      accountId: i.accountId,
      walletId: i.walletId ?? null,
    });
    materialize(t, day);
    const occ = t.select().from(occurrences).where(and(eq(occurrences.scheduleId, scheduleId), eq(occurrences.dueDate, day))).get();
    let entryId: number | null = null;
    if (occ && occ.status === 'due') entryId = confirmOccurrence(t, occ.id, { amount: egpAmount(d) ?? i.amount, date: day, accountId: i.accountId });
    else if (occ) entryId = occ.entryId;
    markLogged(t, smsId, entryId, { merchant: d.merchant, scheduleId, accountId: i.accountId });
    return scheduleId;
  });
}

export function inbox(db: DB) {
  return db.select().from(smsMessages).where(eq(smsMessages.status, 'new')).orderBy(desc(smsMessages.receivedAt)).all();
}

export function inboxCount(db: DB): number {
  const r = db.select({ n: sql<number>`count(*)` }).from(smsMessages).where(eq(smsMessages.status, 'new')).get();
  return Number(r?.n ?? 0);
}

// ---------- resolving ----------
/** Marks a message as logged by an entry and learns from how you labeled it. */
export function markLogged(
  db: DB,
  smsId: number,
  entryId: number | null,
  learned?: Learned & { merchant?: string | null },
) {
  tx(db, (t) => {
    const m = t.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
    if (!m) return;
    t.update(smsMessages).set({ status: 'logged', entryId, resolvedAt: now() }).where(eq(smsMessages.id, smsId)).run();
    const d = draftOf(m);
    if (learned?.accountId && d.last4) setSetting(t, `sms.last4.${d.last4}`, String(learned.accountId));
    const merchant = learned?.merchant ?? d.merchant;
    if (merchant && learned) {
      const { merchant: _m, ...rest } = learned;
      learnMerchant(t, merchant, rest);
    }
    logEvent(t, 'sms_logged', 'sms_messages', smsId, { entryId });
  });
}

export interface Learned {
  title?: string | null;
  walletId?: number | null;
  categoryId?: number | null;
  accountId?: number | null;
  counterAccountId?: number | null;
  scheduleId?: number | null;
}

/**
 * Remembers what a sender/merchant means. Only the fields given are updated, so
 * linking your salary payer doesn't wipe what was learned from paying them.
 * Marking a recipient as one of your accounts clears its wallet/category.
 */
export function learnMerchant(db: DB, merchant: string, l: Learned) {
  const key = merchantKey(merchant);
  if (!key) return;
  const set: Partial<typeof merchantRules.$inferInsert> = { updatedAt: now() };
  (['title', 'walletId', 'categoryId', 'accountId', 'counterAccountId', 'scheduleId'] as const).forEach((k) => {
    if (l[k] !== undefined) (set as Record<string, unknown>)[k] = l[k];
  });
  if (l.counterAccountId) {
    set.walletId = null;
    set.categoryId = null;
  }
  db.insert(merchantRules)
    .values({ key, title: null, walletId: null, categoryId: null, accountId: null, counterAccountId: null, scheduleId: null, ...set, hits: 1, updatedAt: now() })
    .onConflictDoUpdate({ target: merchantRules.key, set: { ...set, hits: sql`${merchantRules.hits} + 1` } })
    .run();
}

export function ignoreSms(db: DB, smsId: number) {
  db.update(smsMessages).set({ status: 'ignored', resolvedAt: now() }).where(eq(smsMessages.id, smsId)).run();
  logEvent(db, 'sms_ignored', 'sms_messages', smsId);
}

export function restoreSms(db: DB, smsId: number) {
  db.update(smsMessages).set({ status: 'new', resolvedAt: null, entryId: null }).where(eq(smsMessages.id, smsId)).run();
}

/** Statement SMS: sets the card's amount due (used by the card payment) and its deadline. */
export function applyStatement(db: DB, smsId: number, cardAccountId: number, amount: number) {
  tx(db, (t) => {
    const m = t.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
    const d = m ? draftOf(m) : null;
    setStatement(t, cardAccountId, amount, { at: m?.receivedAt, dueDate: m ? resolveDueDate(d?.dueDate, toISODate(m.receivedAt)) : null });
    markLogged(t, smsId, null);
    logEvent(t, 'card_statement_set', 'accounts', cardAccountId, { amount, smsId });
  });
}

export function setLabel(db: DB, smsId: number, label: string | null) {
  db.update(smsMessages).set({ label }).where(eq(smsMessages.id, smsId)).run();
}

/** Everything needed to build bank-specific parsers together: raw text + what the app thought + your label. */
export function labelingExport(db: DB) {
  const rows = db.select().from(smsMessages).orderBy(smsMessages.receivedAt).all();
  return {
    format: 'moneybunny-sms-labels',
    version: 1,
    exportedAt: new Date().toISOString(),
    senders: getSenders(db),
    messages: rows.map((m) => {
      const d = draftOf(m);
      return {
        id: m.id,
        sender: m.address,
        receivedAt: new Date(m.receivedAt).toISOString(),
        body: m.body,
        status: m.status,
        label: m.label,
        parsed: { kind: d.kind, amount: d.amount, merchant: d.merchant, last4: d.last4, isCard: d.isCard, balance: d.balance, via: d.via },
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Lending through the bank: "I sent this to someone as a loan" / "this is them paying me back".
// The bank's (often masked) name is remembered per person, so their next transfer is recognised.

function rememberContact(db: DB, merchant: string | null | undefined, contactId: number) {
  const key = merchant ? merchantKey(merchant) : '';
  if (key) setSetting(db, `sms.contact.${key}`, String(contactId));
}

/** The person this bank name belongs to, if you've lent to or been repaid by them before. */
export function contactForMerchant(db: DB, merchant: string | null | undefined): { id: number; name: string } | null {
  const key = merchant ? merchantKey(merchant) : '';
  const id = key ? Number(getSetting(db, `sms.contact.${key}`)) : 0;
  if (!id) return null;
  const c = db.select().from(contacts).where(eq(contacts.id, id)).get();
  return c ? { id: c.id, name: c.name } : null;
}

/** Log an outgoing bank message as money you lent. Returns the loan id. */
export function lendFromSms(
  db: DB,
  smsId: number,
  i: { contactId: number; amount: number; accountId: number; at: number; dueDate?: string | null; note?: string | null },
) {
  return tx(db, (t) => {
    const m = t.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
    if (!m) throw new Error('Message not found');
    const loanId = lend(t, { ...i, smsId });
    const entry = t.select({ id: entries.id }).from(entries).where(and(eq(entries.loanId, loanId), eq(entries.type, 'lend'))).get();
    const d = draftOf(m);
    markLogged(t, smsId, entry?.id ?? null, { accountId: i.accountId });
    rememberContact(t, d.merchant, i.contactId);
    return loanId;
  });
}

/** Log an incoming bank message as someone paying back what you lent them. Returns the entry id. */
export function repayFromSms(db: DB, smsId: number, i: { loanId: number; amount: number; accountId: number; at: number; note?: string | null }) {
  return tx(db, (t) => {
    const m = t.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
    if (!m) throw new Error('Message not found');
    const loan = t.select().from(loans).where(eq(loans.id, i.loanId)).get();
    if (!loan) throw new Error('Loan not found');
    const entryId = repayLent(t, { ...i, smsId });
    markLogged(t, smsId, entryId, { accountId: i.accountId });
    rememberContact(t, draftOf(m).merchant, loan.contactId);
    return entryId;
  });
}

/** Open loans you made, the one most likely repaid by this sender first. */
export function openLentLoans(db: DB, merchant?: string | null) {
  const who = contactForMerchant(db, merchant);
  return db
    .select({ loan: loans, name: contacts.name })
    .from(loans)
    .innerJoin(contacts, eq(contacts.id, loans.contactId))
    .where(and(eq(loans.direction, 'lent'), sql`${loans.closedAt} is null`))
    .all()
    .map((r) => ({ ...r, outstanding: loanOutstanding(db, r.loan.id), likely: who?.id === r.loan.contactId }))
    .filter((r) => r.outstanding > 0)
    .sort((a, b) => Number(b.likely) - Number(a.likely) || a.loan.createdAt - b.loan.createdAt);
}

/**
 * A card "hold" and the refund that cancels it (Uber/Careem verify cards with a small charge and
 * refund it minutes later): same card, same merchant, same amount, within 3 hours, both unhandled.
 */
export function holdPair(db: DB, m: SmsMessage): SmsMessage | null {
  const d = draftOf(m);
  if ((d.kind !== 'purchase' && d.kind !== 'refund') || !d.amount || !d.merchant) return null;
  const key = merchantKey(d.merchant);
  const other = d.kind === 'purchase' ? 'refund' : 'purchase';
  return (
    db
      .select()
      .from(smsMessages)
      .where(and(eq(smsMessages.status, 'new'), gte(smsMessages.receivedAt, m.receivedAt - 3 * 3600000), lte(smsMessages.receivedAt, m.receivedAt + 3 * 3600000)))
      .all()
      .filter((x) => x.id !== m.id)
      .find((x) => {
        const o = draftOf(x);
        return o.kind === other && o.amount === d.amount && o.last4 === d.last4 && !!o.merchant && merchantKey(o.merchant) === key;
      }) ?? null
  );
}
