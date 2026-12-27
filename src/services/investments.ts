import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { investments, occurrences, postings, schedules, valuations, wallets } from '../db/schema';
import { ISODate, noonOf, today } from '../domain/dates';
import { maturityPayout, PayoutEvery, payoutRule, periodicPayout, projectedValue, redemptionSplit } from '../domain/investments';
import { formatAmount } from '../domain/money';
import { AppError, ConfirmError, DB, logEvent, now, postEntry, PostingInput, tx, walletBuckets } from './core';
import { splitIncome } from './plan';

export interface NewInvestment {
  kind: 'soft' | 'hard';
  name: string;
  walletId: number;
  /** Where the money sits (Thndr for funds, Al Ahly for certificates). */
  accountId: number;
  amount: number;
  rateBp: number;
  startDate: ISODate;
  /** hard only */
  maturityDate?: ISODate | null;
  payoutEvery?: PayoutEvery | null;
  payoutAccountId?: number | null;
  payoutMode?: 'auto' | 'confirm';
  maturityMode?: 'auto' | 'confirm';
  /** Already invested before using the app: no cash moves now. */
  existing?: boolean;
  /** Existing soft investments: their value today, if known. */
  currentValue?: number | null;
  /** The wallet is short and you've agreed to let the other wallets front the rest. */
  allowShort?: boolean;
}

/**
 * Investing more than the wallet holds asks first: the other wallets front the rest (in proportion
 * to their cash) and the wallet repays them from its next income, like any other shortfall.
 */
function checkWalletCovers(db: DB, walletId: number, amount: number, allowShort: boolean | undefined, verb: string) {
  if (allowShort) return;
  const all = walletBuckets(db);
  const has = all.get(walletId)?.liquid ?? 0;
  if (amount <= has) return;
  const name = db.select({ name: wallets.name }).from(wallets).where(eq(wallets.id, walletId)).get()?.name ?? 'This wallet';
  const short = amount - Math.max(has, 0);
  let others = 0;
  all.forEach((b, id) => {
    if (id !== walletId && b.liquid > 0) others += b.liquid;
  });
  const fronted = Math.min(short, others);
  const ahead = short - fronted;
  const parts = [
    has > 0 ? `${name} has EGP ${formatAmount(has)}.` : has < 0 ? `${name} is already EGP ${formatAmount(-has)} below zero.` : `${name} is empty.`,
    fronted > 0 ? `The other wallets will front EGP ${formatAmount(fronted)} until ${name}'s next income pays them back.` : '',
    ahead > 0 ? `EGP ${formatAmount(ahead)} goes past what all your wallets hold, so it comes out of your next income too.` : '',
  ];
  throw new ConfirmError(parts.filter(Boolean).join(' '), `${name} is short`, `${verb} anyway`);
}

export function principalOf(db: DB, investmentId: number): number {
  const r = db
    .select({ total: sql<number>`coalesce(sum(${postings.amount}), 0)` })
    .from(postings)
    .where(and(eq(postings.investmentId, investmentId), sql`${postings.bucket} in ('soft_invested','hard_invested')`))
    .get();
  return Number(r?.total ?? 0);
}

export function latestValuation(db: DB, investmentId: number) {
  return db.select().from(valuations).where(eq(valuations.investmentId, investmentId)).orderBy(desc(valuations.on), desc(valuations.id)).limit(1).get();
}

/** Current (estimated) value. Soft: compounding from the latest valuation. Hard: principal. */
export function currentValue(db: DB, investmentId: number, on: ISODate = today()): number {
  const inv = db.select().from(investments).where(eq(investments.id, investmentId)).get();
  if (!inv || inv.closedAt) return 0;
  if (inv.kind === 'hard') return principalOf(db, investmentId);
  const v = latestValuation(db, investmentId);
  if (!v) return principalOf(db, investmentId);
  return projectedValue(v.value, v.on, inv.rateBp, on);
}

export function createInvestment(db: DB, i: NewInvestment): number {
  if (!i.name.trim()) throw new AppError('Give the investment a name.');
  if (!Number.isInteger(i.amount) || i.amount <= 0) throw new AppError('Amount must be more than zero.');
  if (i.rateBp < 0) throw new AppError('Rate cannot be negative.');
  if (i.kind === 'hard') {
    if (!i.maturityDate) throw new AppError('Hard investments need a maturity date.');
    if (i.maturityDate <= i.startDate) throw new AppError('Maturity must be after the start date.');
  }
  return tx(db, (t) => {
    if (!i.existing) checkWalletCovers(t, i.walletId, i.amount, i.allowShort, 'Invest');
    const at = now();
    const id = t
      .insert(investments)
      .values({
        name: i.name.trim(),
        kind: i.kind,
        walletId: i.walletId,
        accountId: i.accountId,
        rateBp: i.rateBp,
        startDate: i.startDate,
        maturityDate: i.kind === 'hard' ? i.maturityDate! : null,
        payoutEvery: i.kind === 'hard' ? i.payoutEvery ?? 'maturity' : null,
        payoutAccountId: i.payoutAccountId ?? null,
        createdAt: at,
      })
      .returning({ id: investments.id })
      .get().id;
    const bucket = i.kind === 'soft' ? 'soft_invested' : 'hard_invested';
    const list: PostingInput[] = [{ walletId: i.walletId, bucket, investmentId: id, amount: i.amount }];
    if (!i.existing) list.push({ walletId: i.walletId, bucket: 'liquid', amount: -i.amount }, { accountId: i.accountId, amount: -i.amount });
    postEntry(
      t,
      {
        type: 'invest',
        occurredAt: i.existing || i.startDate >= today() ? at : noonOf(i.startDate),
        amount: i.amount,
        walletId: i.walletId,
        accountId: i.existing ? null : i.accountId,
        investmentId: id,
        title: i.name.trim() + (i.existing ? ' (existing)' : ''),
      },
      list,
    );
    if (i.kind === 'soft') {
      const value = i.currentValue && i.currentValue > 0 ? i.currentValue : i.amount;
      t.insert(valuations).values({ investmentId: id, on: i.existing ? today() : i.startDate, value, reason: 'initial', createdAt: at }).run();
    } else {
      createHardSchedules(t, id, i);
    }
    return id;
  });
}

function createHardSchedules(db: DB, investmentId: number, i: NewInvestment) {
  const every = i.payoutEvery ?? 'maturity';
  const maturity = i.maturityDate!;
  const payoutAccountId = i.payoutAccountId ?? i.accountId;
  const at = now();
  const notBefore = i.existing ? today() : i.startDate;
  const p = payoutRule(every, i.startDate, maturity);
  const amount = every === 'maturity' ? maturityPayout(i.amount, i.rateBp, i.startDate, maturity) : periodicPayout(i.amount, i.rateBp, every);
  if (amount > 0)
    db.insert(schedules)
      .values({
        kind: 'investment_payout',
        name: `${i.name.trim()} return`,
        amount,
        rule: JSON.stringify(p.rule),
        startDate: p.start < notBefore ? notBefore : p.start,
        endDate: p.end,
        mode: i.payoutMode ?? 'confirm',
        accountId: payoutAccountId,
        investmentId,
        createdAt: at,
      })
      .run();
  db.insert(schedules)
    .values({
      kind: 'investment_maturity',
      name: `${i.name.trim()} matures`,
      amount: i.amount,
      rule: JSON.stringify({ freq: 'once' }),
      startDate: maturity,
      endDate: maturity,
      mode: i.maturityMode ?? 'confirm',
      accountId: payoutAccountId,
      investmentId,
      createdAt: at,
    })
    .run();
}

/** Add more money to an open soft investment. */
export function topUp(db: DB, i: { investmentId: number; amount: number; at: number; allowShort?: boolean }) {
  return tx(db, (t) => {
    const inv = t.select().from(investments).where(eq(investments.id, i.investmentId)).get();
    if (!inv || inv.closedAt) throw new AppError('Investment is closed.');
    if (inv.kind !== 'soft') throw new AppError('Only soft investments can be topped up. Create a new bond instead.');
    if (!Number.isInteger(i.amount) || i.amount <= 0) throw new AppError('Amount must be more than zero.');
    checkWalletCovers(t, inv.walletId, i.amount, i.allowShort, 'Top up');
    const value = currentValue(t, inv.id);
    const id = postEntry(t, { type: 'invest', occurredAt: i.at, amount: i.amount, walletId: inv.walletId, accountId: inv.accountId, investmentId: inv.id, title: `${inv.name} top-up` }, [
      { walletId: inv.walletId, bucket: 'soft_invested', investmentId: inv.id, amount: i.amount },
      { walletId: inv.walletId, bucket: 'liquid', amount: -i.amount },
      { accountId: inv.accountId, amount: -i.amount },
    ]);
    t.insert(valuations).values({ investmentId: inv.id, on: today(), value: value + i.amount, reason: 'top_up', createdAt: now() }).run();
    return id;
  });
}

/** Record the real current value of a soft investment (e.g. from the Thndr app). */
export function revalue(db: DB, i: { investmentId: number; value: number; on: ISODate }) {
  if (i.value < 0) throw new AppError('Value cannot be negative.');
  db.insert(valuations).values({ investmentId: i.investmentId, on: i.on, value: i.value, reason: 'revalue', createdAt: now() }).run();
  logEvent(db, 'investment_revalued', 'investments', i.investmentId, { value: i.value, on: i.on });
}

/**
 * Take money out. The principal part returns to the owning wallet; profit goes
 * through the distribution plan as income; a loss is absorbed by the owning wallet.
 * Works for soft redemptions, hard early breaks and hard maturities.
 */
export function redeem(db: DB, i: { investmentId: number; received: number; accountId: number; at: number; full: boolean; type?: 'redeem' | 'maturity'; occurrenceId?: number | null; note?: string | null }) {
  return tx(db, (t) => {
    const inv = t.select().from(investments).where(eq(investments.id, i.investmentId)).get();
    if (!inv || inv.closedAt) throw new AppError('Investment is already closed.');
    if (i.received < 0) throw new AppError('Amount cannot be negative.');
    const principal = principalOf(t, inv.id);
    const value = inv.kind === 'soft' ? currentValue(t, inv.id) : principal;
    const full = inv.kind === 'hard' ? true : i.full;
    if (!full && i.received > value) throw new AppError(`It's only worth about EGP ${formatAmount(value)}. Redeem everything instead?`);
    const { principalPart, profit } = redemptionSplit(principal, value, i.received, full);
    const bucket = inv.kind === 'soft' ? 'soft_invested' : 'hard_invested';
    const list: PostingInput[] = [
      { walletId: inv.walletId, bucket, investmentId: inv.id, amount: -principalPart },
      { walletId: inv.walletId, bucket: 'liquid', amount: principalPart + Math.min(0, profit) },
      { accountId: i.accountId, amount: i.received },
    ];
    let planVersionId: number | null = null;
    if (profit > 0) {
      const s = splitIncome(t, profit);
      planVersionId = s.versionId;
      s.splits.forEach((x) => list.push({ walletId: x.walletId, bucket: 'liquid', amount: x.amount }));
    }
    const id = postEntry(
      t,
      {
        type: i.type ?? 'redeem',
        occurredAt: i.at,
        amount: i.received,
        walletId: inv.walletId,
        accountId: i.accountId,
        investmentId: inv.id,
        planVersionId,
        occurrenceId: i.occurrenceId ?? null,
        title: inv.name,
        note: i.note ?? (profit !== 0 ? `${profit > 0 ? 'Profit' : 'Loss'} EGP ${formatAmount(Math.abs(profit))}` : null),
      },
      list,
    );
    if (full) {
      t.update(investments).set({ closedAt: now() }).where(eq(investments.id, inv.id)).run();
      // Stop future payouts of a closed investment.
      t.update(schedules).set({ archivedAt: now() }).where(and(eq(schedules.investmentId, inv.id), isNull(schedules.archivedAt))).run();
      t.update(occurrences)
        .set({ status: 'skipped', resolvedAt: now() })
        .where(and(eq(occurrences.status, 'due'), sql`${occurrences.scheduleId} in (select id from schedules where investment_id = ${inv.id} and kind = 'investment_maturity')`))
        .run();
    } else if (inv.kind === 'soft') {
      t.insert(valuations).values({ investmentId: inv.id, on: today(), value: Math.max(0, value - i.received), reason: 'redeem', createdAt: now() }).run();
    }
    return id;
  });
}
