import { allCardIssues } from './card';
import { DB, getSetting, setSetting } from './core';
import { homeSummary } from './queries';
import { dueItems } from './scheduling';
import { inboxCount } from './sms';
import { isOnboarded } from './setup';
import { templates } from './templates';
import { cushion } from './cushion';
import { balanceIssues, cardGaps, negativeAccounts } from './bankCheck';

/** Everything the home-screen widget shows. Read-only: it never changes data. */
export interface WidgetData {
  ready: boolean;
  spendable: number;
  accessible: number;
  /** Everyday money left after everything due until the end of next month (no income assumed). */
  safeToSpend: number;
  cushion: 'covered' | 'tight' | 'reserve' | 'short';
  wallets: { name: string; color: string; spendable: number }[];
  /** Things waiting for you: due incomes/bills, bank messages, card problems. */
  attention: number;
  cardIssue: boolean;
  hideAmounts: boolean;
  /** Your usual expenses, tappable on the widget to log instantly. */
  shortcuts: { key: string; title: string; amount: number; fixed: boolean }[];
  /** A short-lived message after logging from the widget ("Logged · Undo"). */
  flash: WidgetFlash | null;
  updatedAt: number;
}

export interface WidgetFlash {
  text: string;
  entryId: number | null;
  error: boolean;
  at: number;
}

const FLASH_MS = 3 * 60 * 1000;

export function setWidgetFlash(db: DB, flash: Omit<WidgetFlash, 'at'> | null) {
  setSetting(db, 'widget.flash', flash ? JSON.stringify({ ...flash, at: Date.now() }) : '');
}

function readFlash(db: DB): WidgetFlash | null {
  try {
    const raw = getSetting(db, 'widget.flash');
    if (!raw) return null;
    const f = JSON.parse(raw) as WidgetFlash;
    return Date.now() - f.at < FLASH_MS ? f : null;
  } catch {
    return null;
  }
}

export function widgetHideAmounts(db: DB): boolean {
  return getSetting(db, 'widget.hideAmounts') === '1';
}

export function setWidgetHideAmounts(db: DB, hide: boolean) {
  setSetting(db, 'widget.hideAmounts', hide ? '1' : '0');
}

export function widgetData(db: DB): WidgetData {
  const empty: WidgetData = { ready: false, spendable: 0, accessible: 0, safeToSpend: 0, cushion: 'covered', wallets: [], attention: 0, cardIssue: false, hideAmounts: false, shortcuts: [], flash: null, updatedAt: Date.now() };
  if (!isOnboarded(db)) return empty;
  const s = homeSummary(db);
  const cards = allCardIssues(db);
  const cu = cushion(db);
  return {
    ready: true,
    spendable: s.spendable,
    accessible: s.accessible,
    safeToSpend: cu.safeToSpend,
    cushion: cu.status,
    wallets: s.wallets.map((w) => ({ name: w.wallet.name, color: w.wallet.color, spendable: w.spendable })),
    attention: dueItems(db).length + inboxCount(db) + cards.length + balanceIssues(db).length + (cardGaps(db).length ? 1 : 0) + negativeAccounts(db).length,
    cardIssue: cards.length > 0,
    hideAmounts: widgetHideAmounts(db),
    shortcuts: templates(db, { kind: 'expense', limit: 6 })
      .filter((t) => t.walletId)
      .map((t) => ({ key: t.key, title: t.title, amount: t.amount, fixed: t.fixed })),
    flash: readFlash(db),
    updatedAt: Date.now(),
  };
}
