import { and, eq, gte, sql } from 'drizzle-orm';
import { accounts, entries, installmentPlans, occurrences, postings, schedules, smsMessages, SmsMessage } from '../db/schema';
import { SmsDraft } from '../domain/sms';
import { accountBalances, DB, getSetting, setSetting } from './core';
import { accountFor, draftOf, egpAmount } from './sms';

/*
 * Checking the app against the bank, using only the bank's own messages.
 *
 *  - Account drift: most Al Ahly debit messages state the account's available balance.
 *    Starting from the latest one and adding the money messages that came after it gives
 *    what the bank holds now. Taking away messages you haven't handled yet (still in the
 *    inbox) gives what the app should show. Any difference is something logged wrong.
 *    Cards work the same way once you enter the credit limit: what you owe is the limit minus
 *    the available limit in the latest message, minus what installment purchases still hold.
 *  - Card gaps: credit card messages state the available limit. Between two of them the
 *    limit should move by exactly the messages in between; when it doesn't, the bank
 *    charged (or credited) something without a message, e.g. foreign-currency fees.
 */

const IGNORED_KINDS = new Set(['otp', 'info', 'statement', 'card_installment']);
const ONE_EGP = 100;
const FRESH_DAYS = 45;

type Msg = { m: SmsMessage; d: SmsDraft };

function onboardedAt(db: DB) {
  return Number(getSetting(db, 'onboardedAt') ?? 0);
}

/** Money messages since you started using the app, oldest first. */
function moneyMessages(db: DB): Msg[] {
  return db
    .select()
    .from(smsMessages)
    .where(and(gte(smsMessages.receivedAt, onboardedAt(db)), sql`${smsMessages.status} != 'history'`))
    .all()
    .map((m) => ({ m, d: draftOf(m) }))
    .filter(({ d }) => !IGNORED_KINDS.has(d.kind) && (d.amount != null || d.balance != null))
    .sort((a, b) => a.m.receivedAt - b.m.receivedAt || a.m.id - b.m.id);
}

/** The account that pays the card (for card payment messages, which only name the card). */
function cardPayer(db: DB, cardAccountId: number): number | null {
  const s = db
    .select()
    .from(schedules)
    .where(and(eq(schedules.kind, 'card_payment'), eq(schedules.toAccountId, cardAccountId)))
    .get();
  return s?.accountId ?? db.select().from(accounts).where(eq(accounts.type, 'bank')).get()?.id ?? null;
}

/** How a message moves an account's balance (card: its available limit). 0 if it doesn't touch it. */
function effect(db: DB, { d }: Msg, accountId: number, cache: Map<string, number | null>): number {
  const amount = egpAmount(d);
  if (!amount) return 0;
  const key = `${d.last4}|${d.isCard}`;
  if (!cache.has(key)) cache.set(key, accountFor(db, d));
  const own = cache.get(key);
  if (d.kind === 'card_payment') {
    if (own === accountId) return amount;
    return own != null && cardPayer(db, own) === accountId ? -amount : 0;
  }
  return own === accountId ? d.direction * amount : 0;
}

/**
 * What's still held against a card's limit for installment purchases: the bank blocks the whole
 * price on the day you buy and releases it as each installment is billed. Comes from your
 * installment plans on that card (unpaid installments).
 */
export function installmentsHeld(db: DB, cardAccountId: number): number {
  let held = 0;
  for (const p of db.select().from(installmentPlans).where(eq(installmentPlans.accountId, cardAccountId)).all()) {
    const s = db.select().from(schedules).where(eq(schedules.installmentPlanId, p.id)).get();
    if (!s || s.archivedAt) continue;
    const paid = db
      .select({ total: sql<number>`coalesce(sum(${occurrences.expectedAmount}), 0)` })
      .from(occurrences)
      .where(and(eq(occurrences.scheduleId, s.id), eq(occurrences.status, 'confirmed')))
      .get();
    held += Math.max(0, p.total - p.downPayment - Number(paid?.total ?? 0));
  }
  return held;
}

/**
 * Movements the bank never texts about: certificate interest and maturities, buying or
 * redeeming certificates, and your own reconciles. Trusted as logged, so they don't read as drift.
 */
const SILENT_TYPES = new Set(['payout', 'maturity', 'invest', 'redeem', 'adjustment']);

const isHandCredit = (r: { type: string; smsId: number | null; amount: number }) => r.amount > 0 && r.smsId == null && r.type !== 'reversal' && !SILENT_TYPES.has(r.type);

function silentSince(db: DB, accountId: number, since: number, trustHandCredits: boolean): number {
  const rows = db
    .select({ id: entries.id, type: entries.type, reverses: entries.reversesEntryId, smsId: entries.smsId, amount: postings.amount })
    .from(postings)
    .innerJoin(entries, eq(entries.id, postings.entryId))
    .where(and(eq(postings.accountId, accountId), sql`${entries.occurredAt} > ${since}`))
    .all();
  const reversedType = new Map<number, string>();
  const reverses = rows.filter((r) => r.type === 'reversal' && r.reverses != null).map((r) => r.reverses!);
  if (reverses.length)
    for (const e of db.select({ id: entries.id, type: entries.type }).from(entries).where(sql`${entries.id} in (${sql.join(reverses.map((id) => sql`${id}`), sql`, `)})`).all())
      reversedType.set(e.id, e.type);
  const reversedIds = new Set(reverses);
  return rows
    .filter(
      (r) =>
        SILENT_TYPES.has(r.type) ||
        (r.type === 'reversal' && r.reverses != null && (SILENT_TYPES.has(reversedType.get(r.reverses) ?? '') || (trustHandCredits && rows.some((o) => o.id === r.reverses && isHandCredit(o))))) ||
        // Cards: credits put on by hand (points, cashback) never come with a message, so they're trusted
        // until the card's next message; if it never really landed, that message shows the difference.
        // Banks text about money coming in, so there a hand-logged credit stays suspect.
        (trustHandCredits && isHandCredit(r) && !reversedIds.has(r.id)),
    )
    .reduce((t, r) => t + r.amount, 0);
}

export interface BalanceCheck {
  accountId: number;
  /** 'card': bankSaid is the available limit, and the check needs the card's credit limit. */
  kind: 'balance' | 'card';
  /** The bank's balance (cards: available limit) in its latest message, and when. */
  bankSaid: number;
  bankSaidAt: number;
  /** What the app should show, given the bank's messages and the ones still in your inbox. */
  expected: number;
  app: number;
  /** app − expected. Positive: the app shows more than you really have. */
  drift: number;
  /** Messages still waiting in the inbox (already taken into account). */
  waiting: number;
  /** Cards: the credit limit and what installment purchases still hold of it. */
  limit?: number;
  held?: number;
}

export function balanceCheck(db: DB, accountId: number, asOf = Date.now()): BalanceCheck | null {
  const acc = db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!acc) return null;
  const isCard = acc.type === 'credit_card';
  // A card's messages give its available limit; what you owe is the limit minus that.
  if (isCard && !acc.creditLimit) return null;
  const cache = new Map<string, number | null>();
  const anchors = (x: Msg) => x.d.balance != null && x.d.isCard === isCard && accountFor(db, x.d) === accountId;
  const msgs = moneyMessages(db).filter((x) => effect(db, x, accountId, cache) !== 0 || anchors(x));
  let last = -1;
  msgs.forEach((x, i) => {
    if (anchors(x)) last = i;
  });
  if (last < 0) return null;
  const anchor = msgs[last];
  if (asOf - anchor.m.receivedAt > FRESH_DAYS * 86400000) return null;
  let bankNow = anchor.d.balance!;
  for (const x of msgs.slice(last + 1)) bankNow += effect(db, x, accountId, cache);
  bankNow += silentSince(db, accountId, anchor.m.receivedAt, isCard);
  let unhandled = 0;
  let waiting = 0;
  for (const x of msgs)
    if (x.m.status === 'new') {
      unhandled += effect(db, x, accountId, cache);
      waiting++;
    }
  // Cards: available = limit − owed − held, and the app shows what you owe as a negative balance.
  const held = isCard ? installmentsHeld(db, accountId) : 0;
  const expected = (isCard ? bankNow - acc.creditLimit! + held : bankNow) - unhandled;
  const app = accountBalances(db).get(accountId) ?? 0;
  return {
    accountId,
    kind: isCard ? 'card' : 'balance',
    bankSaid: anchor.d.balance!,
    bankSaidAt: anchor.m.receivedAt,
    expected,
    app,
    drift: app - expected,
    waiting,
    ...(isCard ? { limit: acc.creditLimit!, held } : {}),
  };
}

/** Accounts whose balance doesn't match the bank's messages (by at least EGP 1). */
export function balanceIssues(db: DB): BalanceCheck[] {
  return db
    .select()
    .from(accounts)
    .all()
    .filter((a) => !a.archivedAt)
    .map((a) => balanceCheck(db, a.id))
    .filter((c): c is BalanceCheck => !!c && Math.abs(c.drift) >= ONE_EGP);
}

export interface CardGap {
  cardAccountId: number;
  /** The message where the limit didn't add up; identifies the gap. */
  smsId: number;
  /** Negative: charged without a message (fees). Positive: credited without a message. */
  amount: number;
  from: number;
  to: number;
}

/** Changes in a card's available limit that no message explains, not yet logged or dismissed. */
export function cardGaps(db: DB, cardAccountId?: number): CardGap[] {
  const cards = db
    .select()
    .from(accounts)
    .all()
    .filter((a) => a.type === 'credit_card' && !a.archivedAt && (cardAccountId == null || a.id === cardAccountId));
  const out: CardGap[] = [];
  const all = moneyMessages(db);
  for (const card of cards) {
    const cache = new Map<string, number | null>();
    const msgs = all.filter((x) => x.d.isCard && accountFor(db, x.d) === card.id);
    let prev: { at: number; available: number } | null = null;
    let moved = 0;
    for (const x of msgs) {
      const e = effect(db, x, card.id, cache);
      if (x.d.balance == null) {
        moved += e;
        continue;
      }
      if (prev) {
        const gap = x.d.balance - (prev.available + moved + e);
        // Credits you logged by hand in between (e.g. points redeemed on the card) explain a gap.
        const explained = Math.abs(gap - handLoggedCredits(db, card.id, prev.at, x.m.receivedAt)) < ONE_EGP;
        if (Math.abs(gap) >= ONE_EGP && !explained && !getSetting(db, `cardgap.${x.m.id}`))
          out.push({ cardAccountId: card.id, smsId: x.m.id, amount: gap, from: prev.at, to: x.m.receivedAt });
      }
      prev = { at: x.m.receivedAt, available: x.d.balance };
      moved = 0;
    }
  }
  return out.sort((a, b) => b.to - a.to);
}

/** Money put on a card by hand (no bank message) between two times. */
function handLoggedCredits(db: DB, cardAccountId: number, from: number, to: number): number {
  const r = db
    .select({ total: sql<number>`coalesce(sum(${postings.amount}), 0)` })
    .from(postings)
    .innerJoin(entries, eq(entries.id, postings.entryId))
    .where(and(eq(postings.accountId, cardAccountId), sql`${postings.amount} > 0`, sql`${entries.smsId} is null`, sql`${entries.type} != 'reversal'`, sql`${entries.occurredAt} > ${from}`, sql`${entries.occurredAt} <= ${to}`))
    .get();
  return Number(r?.total ?? 0);
}

/** Marks a card gap as dealt with: logged as a fee/refund, or dismissed. */
export function resolveCardGap(db: DB, smsId: number, how: 'logged' | 'dismissed') {
  setSetting(db, `cardgap.${smsId}`, how);
}

/** Accounts (other than cards) below zero: real money can't be, so something was logged wrong. */
export function negativeAccounts(db: DB) {
  const bal = accountBalances(db);
  return db
    .select()
    .from(accounts)
    .all()
    .filter((a) => !a.archivedAt && a.type !== 'credit_card' && (bal.get(a.id) ?? 0) < 0)
    .map((a) => ({ account: a, balance: bal.get(a.id) ?? 0 }));
}
