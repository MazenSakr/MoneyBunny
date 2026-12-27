/** All money is integer piasters (1 EGP = 100 pt). */
export type Piasters = number;

export const CURRENCY = 'EGP';

export function assertPiasters(n: number, label = 'amount'): void {
  if (!Number.isInteger(n)) throw new Error(`${label} must be an integer number of piasters, got ${n}`);
}

/** Parse user input like "1,234.5" or "1234" into piasters. Returns null when invalid. */
export function parseAmount(input: string): Piasters | null {
  const clean = input.replace(/[,\s]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if (clean === '' || !/^-?\d*(\.\d{0,2})?$/.test(clean) || clean === '.' || clean === '-') return null;
  const negative = clean.startsWith('-');
  const [whole, frac = ''] = clean.replace('-', '').split('.');
  const value = Number(whole || '0') * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(value)) return null;
  return negative ? -value : value;
}

const groupFmt = new Intl.NumberFormat('en-US');

/** 123450 -> "1,234.50"; whole amounts drop the decimals: 123400 -> "1,234". */
export function formatAmount(p: Piasters, opts: { decimals?: 'auto' | 'always' | 'never'; sign?: boolean } = {}): string {
  const { decimals = 'auto', sign = false } = opts;
  const abs = Math.abs(p);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  let s = groupFmt.format(whole);
  if (decimals === 'always' || (decimals === 'auto' && frac !== 0)) s += '.' + String(frac).padStart(2, '0');
  if (p < 0) s = '−' + s;
  else if (sign && p > 0) s = '+' + s;
  return s;
}

/** Compact for tight spaces: 1,250,000 EGP -> "1.25M", 12,500 -> "12.5K". */
export function formatCompact(p: Piasters): string {
  const v = Math.abs(p) / 100;
  const sign = p < 0 ? '−' : '';
  if (v >= 1_000_000) return sign + trimZeros((v / 1_000_000).toFixed(2)) + 'M';
  if (v >= 10_000) return sign + trimZeros((v / 1000).toFixed(1)) + 'K';
  return sign + groupFmt.format(Math.round(v));
}

function trimZeros(s: string) {
  return s.replace(/\.?0+$/, '');
}

/** Amount input string for an existing value (for edit forms). */
export function toInputString(p: Piasters): string {
  const abs = Math.abs(p);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return (p < 0 ? '-' : '') + whole + (frac ? '.' + String(frac).padStart(2, '0') : '');
}

/** Basis points <-> percent. 1500 bp = 15%. */
export function bpToPercentString(bp: number): string {
  return trimZeros((bp / 100).toFixed(2));
}
export function parsePercentToBp(input: string): number | null {
  const clean = input.replace(/[%\s]/g, '');
  if (!/^\d*(\.\d{0,2})?$/.test(clean) || clean === '' || clean === '.') return null;
  return Math.round(Number(clean) * 100);
}
