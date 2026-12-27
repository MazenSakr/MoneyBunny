import type { Cushion } from '../services/cushion';
import { formatAmount } from '../domain/money';
import { C } from './theme';

const egp = (p: number) => `EGP ${formatAmount(Math.abs(p), { decimals: 'never' })}`;

/** The one-line verdict under "Safe to spend", with its color. */
export function cushionVerdict(c: Cushion): { text: string; color: string; icon: string } {
  switch (c.status) {
    case 'covered':
      return { text: c.needed > 0 ? `Covered until the end of next month, even if income is late` : 'Nothing scheduled to pay', color: C.positive, icon: 'shield-check' };
    case 'tight':
      return { text: `Covered, but tight: only ${egp(c.safeToSpend)} to spare`, color: C.warning, icon: 'shield-alert-outline' };
    case 'reserve':
      return { text: `Short ${egp(c.safeToSpend)} from everyday money; only covered by dipping into savings`, color: C.warning, icon: 'piggy-bank-outline' };
    case 'short':
      return { text: `Short ${egp(c.spareWithReserve)} if income is late, even using savings`, color: C.negative, icon: 'alert-octagon' };
  }
}
