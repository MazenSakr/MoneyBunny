import { sql } from 'drizzle-orm';
import { MIGRATIONS } from '../db/migrations';
import { accounts, categories, planLines, planVersions, schedules, wallets } from '../db/schema';
import { monthKey, toISODate } from '../domain/dates';
import { Rule } from '../domain/recurrence';
import { AppError, DB, getSetting, now, postEntry, setSetting, tx } from './core';
import { setStatement } from './card';

export function migrate(db: DB) {
  const row = db.get<{ user_version: number }>(sql`PRAGMA user_version`);
  const current = Number(row?.user_version ?? 0);
  for (let i = current; i < MIGRATIONS.length; i++) {
    tx(db, (t) => {
      for (const stmt of MIGRATIONS[i].statements) t.run(sql.raw(stmt));
    });
    db.run(sql.raw(`PRAGMA user_version = ${i + 1}`));
  }
}

export const DEFAULT_WALLETS = [
  { name: 'Donations', icon: 'hand-heart', color: '#E3B341', bp: 1500, role: 'reserve' as const },
  { name: 'Living Expenses', icon: 'home-variant', color: '#58A6FF', bp: 1500, role: 'essential' as const },
  { name: 'Fun & Wellbeing', icon: 'party-popper', color: '#FF7EB6', bp: 1500, role: 'everyday' as const },
  { name: 'Personal Upgrades', icon: 'rocket-launch', color: '#A371F7', bp: 1500, role: 'everyday' as const },
  { name: 'Life Milestones', icon: 'flag-checkered', color: '#39C5CF', bp: 2000, role: 'reserve' as const },
  { name: 'Savings', icon: 'piggy-bank', color: '#56D364', bp: 2000, role: 'reserve' as const },
];

export const DEFAULT_ACCOUNTS = [
  { name: 'Al Ahly', type: 'bank' as const, icon: 'bank' },
  { name: 'Thndr', type: 'brokerage' as const, icon: 'chart-line' },
  { name: 'Cash', type: 'cash' as const, icon: 'cash' },
  { name: 'Credit Card', type: 'credit_card' as const, icon: 'credit-card-outline' },
];

export const DEFAULT_CATEGORIES: [string, string][] = [
  ['Groceries', 'cart'],
  ['Dining out', 'silverware-fork-knife'],
  ['Coffee', 'coffee'],
  ['Delivery', 'moped'],
  ['Transport', 'car'],
  ['Fuel', 'gas-station'],
  ['Rent', 'home-city'],
  ['Utilities', 'lightning-bolt'],
  ['Phone & internet', 'cellphone'],
  ['Health', 'medical-bag'],
  ['Fitness', 'dumbbell'],
  ['Personal care', 'content-cut'],
  ['Shopping', 'shopping'],
  ['Clothes', 'tshirt-crew'],
  ['Electronics', 'laptop'],
  ['Home', 'sofa'],
  ['Entertainment', 'movie-open'],
  ['Subscriptions', 'repeat'],
  ['Travel', 'airplane'],
  ['Education', 'school'],
  ['Books', 'book-open-variant'],
  ['Gifts', 'gift'],
  ['Charity', 'hand-heart'],
  ['Family', 'account-group'],
  ['Other', 'dots-horizontal'],
];

export const SYSTEM_CATEGORIES = {
  badDebt: ['Bad debt', 'account-cancel'],
  fees: ['Fees & penalties', 'alert-circle-outline'],
  investmentLoss: ['Investment loss', 'trending-down'],
  adjustment: ['Adjustment', 'scale-balance'],
} as const;

export function systemCategoryId(db: DB, key: keyof typeof SYSTEM_CATEGORIES): number {
  const id = getSetting(db, `cat.${key}`);
  if (!id) throw new Error(`System category ${key} missing`);
  return Number(id);
}

/** One-time upgrades for data created by older versions. */
function upgrade(db: DB) {
  if (!getSetting(db, 'walletRoles')) {
    // Wallets existed before roles: give the default ones their default role (renamed ones stay everyday).
    for (const w of DEFAULT_WALLETS)
      if (w.role !== 'everyday') db.update(wallets).set({ role: w.role }).where(sql`${wallets.name} = ${w.name}`).run();
    setSetting(db, 'walletRoles', '1');
  }
}

/** Seeds wallets, plan, accounts and categories on first run. Idempotent. */
export function seed(db: DB) {
  if (getSetting(db, 'seeded')) return upgrade(db);
  tx(db, (t) => {
    const at = now();
    const walletIds = DEFAULT_WALLETS.map(
      (w, i) => t.insert(wallets).values({ name: w.name, icon: w.icon, color: w.color, role: w.role, sort: i, createdAt: at }).returning({ id: wallets.id }).get().id,
    );
    const pv = t.insert(planVersions).values({ createdAt: at }).returning({ id: planVersions.id }).get().id;
    t.insert(planLines)
      .values(DEFAULT_WALLETS.map((w, i) => ({ planVersionId: pv, walletId: walletIds[i], kind: 'percent' as const, value: w.bp, sort: i })))
      .run();
    DEFAULT_ACCOUNTS.forEach((a, i) => t.insert(accounts).values({ ...a, sort: i, createdAt: at }).run());
    t.insert(categories)
      .values(DEFAULT_CATEGORIES.map(([name, icon]) => ({ name, icon, kind: 'expense' as const, createdAt: at })))
      .run();
    for (const [key, [name, icon]] of Object.entries(SYSTEM_CATEGORIES)) {
      const id = t.insert(categories).values({ name, icon, kind: 'system', createdAt: at }).returning({ id: categories.id }).get().id;
      setSetting(t, `cat.${key}`, String(id));
    }
    setSetting(t, 'seeded', '1');
    setSetting(t, 'walletRoles', '1');
  });
}

export function isOnboarded(db: DB) {
  return getSetting(db, 'onboarded') === '1';
}

export interface OnboardingInput {
  /** Real balance per account (credit card: negative = owed). */
  accountBalances: { accountId: number; balance: number }[];
  walletBalances: { walletId: number; balance: number }[];
  salary?: { amount: number; day: number; accountId: number } | null;
  cardPayment?: { cardAccountId: number; fromAccountId: number; day: number; statementAmount: number } | null;
}

export function completeOnboarding(db: DB, input: OnboardingInput) {
  const accTotal = input.accountBalances.reduce((s, a) => s + a.balance, 0);
  const walTotal = input.walletBalances.reduce((s, w) => s + w.balance, 0);
  if (accTotal !== walTotal) throw new AppError('Wallet balances must add up to the total across your accounts.');
  if (input.walletBalances.some((w) => w.balance < 0)) throw new AppError('Wallet starting balances cannot be negative.');
  tx(db, (t) => {
    const at = now();
    const list = [
      ...input.accountBalances.filter((a) => a.balance !== 0).map((a) => ({ accountId: a.accountId, amount: a.balance })),
      ...input.walletBalances.filter((w) => w.balance !== 0).map((w) => ({ walletId: w.walletId, bucket: 'liquid' as const, amount: w.balance })),
    ];
    if (list.length) postEntry(t, { type: 'opening_balance', occurredAt: at, amount: accTotal, title: 'Opening balances' }, list);
    const d = toISODate(at);
    if (input.salary && input.salary.amount > 0) {
      const rule: Rule = { freq: 'months', interval: 1, day: input.salary.day };
      t.insert(schedules)
        .values({
          kind: 'income',
          name: 'Salary',
          amount: input.salary.amount,
          rule: JSON.stringify(rule),
          startDate: d,
          mode: 'confirm',
          accountId: input.salary.accountId,
          createdAt: at,
        })
        .run();
    }
    if (input.cardPayment) {
      const rule: Rule = { freq: 'months', interval: 1, day: input.cardPayment.day };
      if (input.cardPayment.statementAmount > 0) setStatement(t, input.cardPayment.cardAccountId, input.cardPayment.statementAmount);
      t.insert(schedules)
        .values({
          kind: 'card_payment',
          name: 'Credit card payment',
          amount: 0,
          rule: JSON.stringify(rule),
          startDate: d,
          mode: 'confirm',
          accountId: input.cardPayment.fromAccountId,
          toAccountId: input.cardPayment.cardAccountId,
          createdAt: at,
        })
        .run();
    }
    setSetting(t, 'lastRolloverMonth', monthKey(d));
    setSetting(t, 'onboardedAt', String(at));
    setSetting(t, 'onboarded', '1');
  });
}

