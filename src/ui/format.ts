import type { Entry, EntryType, ScheduleKind } from '../db/schema';
import type { Lookups } from '../services/queries';

export const TYPE_LABEL: Record<EntryType, string> = {
  opening_balance: 'Opening balance',
  income: 'Income',
  income_expected: 'Expected income',
  income_writeoff: 'Income written off',
  expense: 'Expense',
  refund: 'Refund',
  deposit: 'Added to wallet',
  transfer_wallet: 'Wallet transfer',
  transfer_account: 'Account transfer',
  rollover: 'Rollover',
  lend: 'Lent',
  lend_repay: 'Repaid to you',
  lend_writeoff: 'Loan written off',
  owe: 'Borrowed',
  owe_repay: 'You paid back',
  owe_forgiven: 'Debt forgiven',
  invest: 'Invested',
  redeem: 'Redeemed',
  payout: 'Investment return',
  maturity: 'Matured',
  adjustment: 'Adjustment',
  rebalance: 'Rebalance',
  reversal: 'Reversal',
};

export const TYPE_ICON: Record<EntryType, string> = {
  opening_balance: 'flag-outline',
  income: 'arrow-down-bold-circle-outline',
  income_expected: 'clock-outline',
  income_writeoff: 'close-circle-outline',
  expense: 'arrow-up-bold-circle-outline',
  refund: 'undo-variant',
  deposit: 'plus-circle-outline',
  transfer_wallet: 'swap-horizontal',
  transfer_account: 'bank-transfer',
  rollover: 'debug-step-over',
  lend: 'hand-coin-outline',
  lend_repay: 'hand-coin',
  lend_writeoff: 'account-cancel-outline',
  owe: 'account-arrow-left-outline',
  owe_repay: 'account-arrow-right-outline',
  owe_forgiven: 'heart-outline',
  invest: 'chart-line',
  redeem: 'cash-refund',
  payout: 'sprout-outline',
  maturity: 'trophy-outline',
  adjustment: 'scale-balance',
  rebalance: 'scale-balance',
  reversal: 'undo',
};

/** +1 money in, -1 money out, 0 moved around. Seen from your total. */
export function entrySign(t: EntryType): 1 | -1 | 0 {
  switch (t) {
    case 'income':
    case 'payout':
    case 'deposit':
    case 'refund':
    case 'owe_forgiven':
      return 1;
    case 'expense':
    case 'lend_writeoff':
      return -1;
    default:
      return 0;
  }
}

export function entryLabel(e: Entry, L: Lookups): string {
  if (e.title) return e.title;
  const cat = e.categoryId ? L.category.get(e.categoryId)?.name : null;
  const contact = e.contactId ? L.contact.get(e.contactId)?.name : null;
  switch (e.type) {
    case 'expense':
      return contact ? `${cat ?? 'Expense'} · paid by ${contact}` : cat ?? 'Expense';
    case 'lend':
      return `Lent to ${contact ?? 'someone'}`;
    case 'lend_repay':
      return `${contact ?? 'Someone'} paid you back`;
    case 'lend_writeoff':
      return `Wrote off ${contact ?? ''}'s loan`.replace("  ", ' ');
    case 'owe':
      return `Borrowed from ${contact ?? 'someone'}`;
    case 'owe_repay':
      return `Paid back ${contact ?? 'someone'}`;
    case 'owe_forgiven':
      return `${contact ?? 'They'} forgave it`;
    case 'transfer_wallet':
    case 'rollover': {
      const from = e.walletId ? L.wallet.get(e.walletId)?.name : '?';
      const to = e.toWalletId ? L.wallet.get(e.toWalletId)?.name : '?';
      return `${from} → ${to}`;
    }
    case 'transfer_account': {
      const from = e.accountId ? L.account.get(e.accountId)?.name : '?';
      const to = e.toAccountId ? L.account.get(e.toAccountId)?.name : '?';
      return `${from} → ${to}`;
    }
    case 'deposit':
      return `Added to ${e.walletId ? L.wallet.get(e.walletId)?.name : 'wallet'}`;
    default:
      return TYPE_LABEL[e.type];
  }
}

export function entryIcon(e: Entry, L: Lookups): string {
  if (e.type === 'expense' && e.categoryId) return L.category.get(e.categoryId)?.icon ?? TYPE_ICON.expense;
  return TYPE_ICON[e.type];
}

export const SCHEDULE_LABEL: Record<ScheduleKind, string> = {
  income: 'Income',
  bill: 'Bill',
  installment: 'Installment',
  card_payment: 'Card payment',
  investment_payout: 'Investment return',
  investment_maturity: 'Maturity',
};

export const SCHEDULE_ICON: Record<ScheduleKind, string> = {
  income: 'cash-plus',
  bill: 'receipt',
  installment: 'calendar-sync',
  card_payment: 'credit-card-check-outline',
  investment_payout: 'sprout-outline',
  investment_maturity: 'trophy-outline',
};

export const ACCOUNT_TYPE_LABEL = { bank: 'Bank', brokerage: 'Brokerage', cash: 'Cash', credit_card: 'Credit card', other: 'Other' } as const;

export const SMS_KIND_LABEL = {
  purchase: 'Purchase',
  withdrawal: 'Cash withdrawal',
  credit: 'Money in',
  transfer_out: 'Transfer out',
  transfer_in: 'Transfer in',
  refund: 'Refund',
  statement: 'Card statement',
  card_payment: 'Card payment',
  card_installment: 'Card installments',
  otp: 'Code / OTP',
  info: 'Notice',
} as const;

export const SMS_KIND_ICON: Record<keyof typeof SMS_KIND_LABEL, string> = {
  purchase: 'cart-outline',
  withdrawal: 'cash-minus',
  credit: 'cash-plus',
  transfer_out: 'bank-transfer-out',
  transfer_in: 'bank-transfer-in',
  refund: 'undo-variant',
  statement: 'file-document-outline',
  card_payment: 'credit-card-check-outline',
  card_installment: 'calendar-month-outline',
  otp: 'shield-key-outline',
  info: 'information-outline',
};

/** Builds a query string from defined values. */
export function qs(params: Record<string, string | number | null | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}
