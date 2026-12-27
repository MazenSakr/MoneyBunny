import { sqliteTable, integer, text, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

/*
 * Money columns are integer piasters. Rates are basis points.
 * Calendar dates are 'YYYY-MM-DD' text; instants are epoch-ms integers.
 * entries + postings are append-only: rows are never updated or deleted.
 */

export const accounts = sqliteTable('accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  type: text('type', { enum: ['bank', 'brokerage', 'cash', 'credit_card', 'other'] }).notNull(),
  icon: text('icon'),
  /** Credit cards: the amount due from the latest statement (positive piasters). */
  statementAmount: integer('statement_amount'),
  /** When the current statement amount was set (payments after this count towards it). */
  statementSetAt: integer('statement_set_at'),
  /** Payment due date of the current statement ('YYYY-MM-DD'), when the bank tells us. */
  statementDueDate: text('statement_due_date'),
  /** Credit cards: the bank's credit limit (piasters), used to check what you owe against card messages. */
  creditLimit: integer('credit_limit'),
  sort: integer('sort').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at'),
});

export const wallets = sqliteTable('wallets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  icon: text('icon').notNull(),
  color: text('color').notNull(),
  sort: integer('sort').notNull().default(0),
  rolloverToWalletId: integer('rollover_to_wallet_id'),
  /**
   * everyday: regular spending money. essential: everyday money whose usual spending
   * you'd still need if income were late (e.g. living expenses). reserve: savings-like
   * money you'd only touch in an emergency.
   */
  role: text('role', { enum: ['everyday', 'essential', 'reserve'] }).notNull().default('everyday'),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at'),
});

export const categories = sqliteTable('categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  icon: text('icon').notNull(),
  /** 'expense' categories are the user's list; 'system' ones are used by the app (fees, bad debt…). */
  kind: text('kind', { enum: ['expense', 'system'] }).notNull().default('expense'),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at'),
});

export const contacts = sqliteTable('contacts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at'),
});

export const planVersions = sqliteTable('plan_versions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  createdAt: integer('created_at').notNull(),
});

export const planLines = sqliteTable('plan_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planVersionId: integer('plan_version_id').notNull(),
  walletId: integer('wallet_id').notNull(),
  kind: text('kind', { enum: ['fixed', 'percent', 'remainder'] }).notNull(),
  value: integer('value').notNull(),
  sort: integer('sort').notNull().default(0),
});

export const SCHEDULE_KINDS = ['income', 'bill', 'installment', 'card_payment', 'investment_payout', 'investment_maturity'] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

export const schedules = sqliteTable('schedules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind', { enum: SCHEDULE_KINDS }).notNull(),
  name: text('name').notNull(),
  /** Expected amount per occurrence. Card payments use the card's statement amount instead. */
  amount: integer('amount').notNull().default(0),
  rule: text('rule').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date'),
  count: integer('count'),
  mode: text('mode', { enum: ['auto', 'confirm'] }).notNull().default('confirm'),
  walletId: integer('wallet_id'),
  categoryId: integer('category_id'),
  accountId: integer('account_id'),
  toAccountId: integer('to_account_id'),
  investmentId: integer('investment_id'),
  installmentPlanId: integer('installment_plan_id'),
  note: text('note'),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at'),
});

export const occurrences = sqliteTable(
  'occurrences',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    scheduleId: integer('schedule_id').notNull(),
    dueDate: text('due_date').notNull(),
    seq: integer('seq').notNull(),
    expectedAmount: integer('expected_amount').notNull(),
    status: text('status', { enum: ['due', 'confirmed', 'written_off', 'skipped'] }).notNull(),
    /** Entry that made it real (confirmed). */
    entryId: integer('entry_id'),
    /** Income only: the entry that put the expected money into wallets' pending bucket. */
    pendingEntryId: integer('pending_entry_id'),
    snoozedUntil: text('snoozed_until'),
    createdAt: integer('created_at').notNull(),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [uniqueIndex('occ_schedule_due').on(t.scheduleId, t.dueDate), index('occ_status').on(t.status)],
);

export const installmentPlans = sqliteTable('installment_plans', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  total: integer('total').notNull(),
  downPayment: integer('down_payment').notNull().default(0),
  count: integer('count').notNull(),
  walletId: integer('wallet_id').notNull(),
  categoryId: integer('category_id'),
  accountId: integer('account_id').notNull(),
  downPaymentEntryId: integer('down_payment_entry_id'),
  createdAt: integer('created_at').notNull(),
});

export const investments = sqliteTable('investments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['soft', 'hard'] }).notNull(),
  walletId: integer('wallet_id').notNull(),
  accountId: integer('account_id').notNull(),
  rateBp: integer('rate_bp').notNull(),
  startDate: text('start_date').notNull(),
  maturityDate: text('maturity_date'),
  payoutEvery: text('payout_every', { enum: ['monthly', 'quarterly', 'semiannual', 'yearly', 'maturity'] }),
  payoutAccountId: integer('payout_account_id'),
  createdAt: integer('created_at').notNull(),
  closedAt: integer('closed_at'),
});

/** Append-only market values of soft investments (returns are reinvested). */
export const valuations = sqliteTable('valuations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  investmentId: integer('investment_id').notNull(),
  on: text('on').notNull(),
  value: integer('value').notNull(),
  reason: text('reason', { enum: ['initial', 'revalue', 'top_up', 'redeem'] }).notNull(),
  createdAt: integer('created_at').notNull(),
});

export const loans = sqliteTable('loans', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  contactId: integer('contact_id').notNull(),
  /** lent: they owe me. owed: I owe them. */
  direction: text('direction', { enum: ['lent', 'owed'] }).notNull(),
  /** owed loans belong to the wallet the money was spent from. */
  walletId: integer('wallet_id'),
  dueDate: text('due_date'),
  note: text('note'),
  createdAt: integer('created_at').notNull(),
  closedAt: integer('closed_at'),
});

export const ENTRY_TYPES = [
  'opening_balance',
  'income',
  'income_expected',
  'income_writeoff',
  'expense',
  'refund',
  'deposit',
  'transfer_wallet',
  'transfer_account',
  'rollover',
  'lend',
  'lend_repay',
  'lend_writeoff',
  'owe',
  'owe_repay',
  'owe_forgiven',
  'invest',
  'redeem',
  'payout',
  'maturity',
  'adjustment',
  'rebalance',
  'reversal',
] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export const entries = sqliteTable(
  'entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    type: text('type', { enum: ENTRY_TYPES }).notNull(),
    /** When it happened in real life. */
    occurredAt: integer('occurred_at').notNull(),
    occurredOn: text('occurred_on').notNull(),
    /** When it was logged in the app. */
    recordedAt: integer('recorded_at').notNull(),
    /** Gross amount of the operation (positive), for reporting. */
    amount: integer('amount').notNull(),
    walletId: integer('wallet_id'),
    categoryId: integer('category_id'),
    accountId: integer('account_id'),
    toAccountId: integer('to_account_id'),
    toWalletId: integer('to_wallet_id'),
    contactId: integer('contact_id'),
    loanId: integer('loan_id'),
    investmentId: integer('investment_id'),
    occurrenceId: integer('occurrence_id'),
    planVersionId: integer('plan_version_id'),
    /** System entries (rebalance) point to the entry that triggered them. */
    parentEntryId: integer('parent_entry_id'),
    reversesEntryId: integer('reverses_entry_id'),
    replacesEntryId: integer('replaces_entry_id'),
    title: text('title'),
    note: text('note'),
    smsId: integer('sms_id'),
  },
  (t) => [index('entries_on').on(t.occurredOn), index('entries_type').on(t.type), index('entries_wallet').on(t.walletId)],
);

export const BUCKETS = ['liquid', 'pending', 'lent', 'fronted', 'owed_internal', 'owed', 'soft_invested', 'hard_invested'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const postings = sqliteTable(
  'postings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    entryId: integer('entry_id').notNull(),
    /** Either a wallet posting (walletId + bucket) or an account posting (accountId). */
    walletId: integer('wallet_id'),
    bucket: text('bucket', { enum: BUCKETS }),
    accountId: integer('account_id'),
    /** fronted / owed_internal: the other wallet. */
    counterWalletId: integer('counter_wallet_id'),
    loanId: integer('loan_id'),
    investmentId: integer('investment_id'),
    amount: integer('amount').notNull(),
  },
  (t) => [index('postings_entry').on(t.entryId), index('postings_wallet').on(t.walletId, t.bucket), index('postings_account').on(t.accountId)],
);

export const events = sqliteTable('events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind').notNull(),
  refTable: text('ref_table'),
  refId: integer('ref_id'),
  payload: text('payload'),
  at: integer('at').notNull(),
});

export const auditLog = sqliteTable('audit_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tableName: text('table_name').notNull(),
  rowId: integer('row_id').notNull(),
  before: text('before'),
  after: text('after'),
  at: integer('at').notNull(),
});

/** Bank SMS pulled from the phone's inbox, waiting to be confirmed/labeled. */
export const smsMessages = sqliteTable(
  'sms_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Android's message id; dedupes repeated scans. */
    deviceId: text('device_id').notNull(),
    address: text('address').notNull(),
    body: text('body').notNull(),
    receivedAt: integer('received_at').notNull(),
    /** JSON SmsDraft from the parser at import time. */
    parsed: text('parsed').notNull(),
    /** history = from before you started using the app (kept for reports, never posted). */
    status: text('status', { enum: ['new', 'logged', 'ignored', 'history'] }).notNull().default('new'),
    entryId: integer('entry_id'),
    /** Your label for the message kind (used to build bank-specific parsers). */
    label: text('label'),
    createdAt: integer('created_at').notNull(),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [uniqueIndex('sms_device').on(t.deviceId), index('sms_status').on(t.status)],
);

/**
 * Transactions from before you started using the app, reconstructed from bank SMS.
 * Reference data for reports and forecasts: they never touch wallet/account balances
 * (your opening balances already include them). Labels here can be changed freely.
 */
export const HISTORY_KINDS = ['expense', 'refund', 'income', 'withdrawal', 'card_payment', 'move'] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export const historyTxns = sqliteTable(
  'history_txns',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    smsId: integer('sms_id').notNull(),
    kind: text('kind', { enum: HISTORY_KINDS }).notNull(),
    occurredAt: integer('occurred_at').notNull(),
    occurredOn: text('occurred_on').notNull(),
    /** EGP piasters (foreign charges use the estimate; null if unknown). */
    amount: integer('amount'),
    merchant: text('merchant'),
    merchantKey: text('merchant_key'),
    categoryId: integer('category_id'),
    walletId: integer('wallet_id'),
    /** Card / bank / etc. it went through. */
    channel: text('channel').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('history_sms').on(t.smsId), index('history_on').on(t.occurredOn), index('history_merchant').on(t.merchantKey)],
);

/** What a merchant usually is, learned from how you label bank messages. */
export const merchantRules = sqliteTable('merchant_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull().unique(),
  title: text('title'),
  walletId: integer('wallet_id'),
  categoryId: integer('category_id'),
  accountId: integer('account_id'),
  /** Recipients that are really one of your own accounts (e.g. topping up Thndr). */
  counterAccountId: integer('counter_account_id'),
  /** Senders linked to a recurring income (e.g. your salary payer). */
  scheduleId: integer('schedule_id'),
  hits: integer('hits').notNull().default(0),
  updatedAt: integer('updated_at').notNull(),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const schema = {
  accounts,
  wallets,
  categories,
  contacts,
  planVersions,
  planLines,
  schedules,
  occurrences,
  installmentPlans,
  investments,
  valuations,
  loans,
  entries,
  postings,
  events,
  auditLog,
  smsMessages,
  historyTxns,
  merchantRules,
  settings,
};

export type Account = typeof accounts.$inferSelect;
export type Wallet = typeof wallets.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Schedule = typeof schedules.$inferSelect;
export type Occurrence = typeof occurrences.$inferSelect;
export type Investment = typeof investments.$inferSelect;
export type Loan = typeof loans.$inferSelect;
export type Entry = typeof entries.$inferSelect;
export type Posting = typeof postings.$inferSelect;
export type InstallmentPlan = typeof installmentPlans.$inferSelect;
export type SmsMessage = typeof smsMessages.$inferSelect;
export type MerchantRule = typeof merchantRules.$inferSelect;
export type HistoryTxn = typeof historyTxns.$inferSelect;
