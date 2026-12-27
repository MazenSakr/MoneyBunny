import { parseAmount, Piasters } from './money';
import { AHLY_TEMPLATES } from './smsAhly';

/**
 * Turns a bank SMS into a draft transaction.
 *
 * This is a generic, bank-agnostic parser (English + Arabic keywords). Bank-specific
 * templates — starting with Al Ahly, once we've labeled real messages — go in
 * `TEMPLATES` and are tried first; the heuristics below are the fallback.
 */

export type SmsKind =
  | 'purchase'
  | 'withdrawal'
  | 'credit'
  | 'transfer_out'
  | 'transfer_in'
  | 'refund'
  | 'statement'
  /** A payment towards the credit card was received. */
  | 'card_payment'
  /** The bank split a card purchase into installments (the fee is the new cost). */
  | 'card_installment'
  | 'otp'
  | 'info';

export interface SmsDraft {
  kind: SmsKind;
  /** Money in (+1) or out (-1) of your accounts; 0 for statements/info. */
  direction: 1 | -1 | 0;
  amount: Piasters | null;
  currency: string | null;
  merchant: string | null;
  /** Last 4 digits of the card/account the message mentions. */
  last4: string | null;
  /** True when it's about a credit card (purchases on it don't touch the bank balance). */
  isCard: boolean;
  balance: Piasters | null;
  /** Statement messages: amount due and minimum due. */
  due: Piasters | null;
  minDue: Piasters | null;
  /** Statement payment deadline as the bank wrote it ('MM-DD'). */
  dueDate?: string | null;
  /** Card installment conversions. */
  installment?: { total: Piasters; count: number; fee: Piasters; monthly: Piasters } | null;
  /** Foreign-currency charges: EGP worked out from the drop in available limit. */
  estimatedEgp?: Piasters | null;
  /** 0..1 — how sure the parser is. Low-confidence drafts still go to the inbox. */
  confidence: number;
  /** Which template or heuristic matched (for debugging the parser). */
  via: string;
}

export interface SmsTemplate {
  name: string;
  /** Sender ids it applies to (case-insensitive). Empty = any. */
  senders: string[];
  pattern: RegExp;
  build: (m: RegExpMatchArray) => Partial<SmsDraft> & Pick<SmsDraft, 'kind'>;
}

/** Bank-specific templates, tried before the generic heuristics. */
export const TEMPLATES: SmsTemplate[] = [...AHLY_TEMPLATES];

const ARABIC_DIGITS = /[٠-٩]/g;
const normalizeDigits = (s: string) => s.replace(ARABIC_DIGITS, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/٬/g, ',');

const CUR = '(?:EGP|LE|L\\.E\\.?|E£|جنيه(?:\\s*مصري)?|ج\\.م\\.?|USD|\\$|EUR|€)';
const NUM = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)';
const AMOUNT_RES = [new RegExp(`(${CUR})\\s*${NUM}`, 'i'), new RegExp(`${NUM}\\s*(${CUR})`, 'i')];

function findAmounts(text: string): { amount: Piasters; currency: string; index: number }[] {
  const out: { amount: Piasters; currency: string; index: number }[] = [];
  for (const re of AMOUNT_RES) {
    const g = new RegExp(re.source, 'gi');
    for (const m of text.matchAll(g)) {
      const curFirst = re === AMOUNT_RES[0];
      const cur = curFirst ? m[1] : m[2];
      const num = curFirst ? m[2] : m[1];
      const amount = parseAmount(num);
      if (amount != null) out.push({ amount, currency: normalizeCurrency(cur), index: m.index ?? 0 });
    }
  }
  return out.sort((a, b) => a.index - b.index).filter((a, i, arr) => i === 0 || Math.abs(a.index - arr[i - 1].index) > 3);
}

function normalizeCurrency(c: string): string {
  const s = c.toUpperCase();
  if (s.includes('USD') || s.includes('$')) return 'USD';
  if (s.includes('EUR') || s.includes('€')) return 'EUR';
  return 'EGP';
}

const KW: Record<Exclude<SmsKind, 'info' | 'card_payment' | 'card_installment'>, RegExp> = {
  otp: /\b(otp|one[- ]time|verification code|passcode|password)\b|رمز|كود التفعيل|كلمة المرور|الرقم السري/i,
  statement: /\b(statement|min(imum)?\.? (amount )?due|total due|amount due|due date)\b|كشف حساب|الحد الأدنى|المستحق|تاريخ الاستحقاق/i,
  refund: /\b(refund(ed)?|reversal|reversed|returned)\b|استرداد|مرتجع|عكس/i,
  withdrawal: /\b(atm|cash withdrawal|withdrawn|withdrawal)\b|سحب نقدي|سحب|ماكينة/i,
  transfer_in: /\b(transfer(red)? (to you|in)|incoming transfer|received (a )?transfer|instapay.*(received|from))\b|تحويل وارد|استلام تحويل/i,
  transfer_out: /\b(transfer(red)? (to|out)|outgoing transfer|sent to|instapay.*(sent|to))\b|تحويل صادر|تم تحويل/i,
  credit: /\b(credited|deposit(ed)?|salary|added to your|has been added|received)\b|إيداع|ايداع|إضافة|اضافة|راتب|تم إضافة/i,
  purchase: /\b(purchase|spent|paid|payment|charged|debited|pos|transaction (of|for)|used for)\b|شراء|خصم|عملية|دفع|سداد/i,
};

const CARD_RE = /\b(credit card|card|cc|visa|mastercard|meeza)\b|بطاقة|كارت|الائتمان|ائتمان/i;
const CREDIT_CARD_RE = /\b(credit card|cc)\b|بطاقة الائتمان|الائتمانية|ائتمان/i;
const LAST4_RE = /(?:ending(?: with| in)?|ends with|\*{2,}|x{2,}|no\.?|number|رقم|المنتهية ب|منتهي(?:ة)? ب)\s*[*xX#]*\s*(\d{4})\b/i;
const BALANCE_RE = new RegExp(`(?:available balance|avail(?:able)?\\.? bal(?:ance)?|bal(?:ance)?|الرصيد(?: المتاح)?|رصيدك)[^\\d]{0,20}?(?:${CUR})?\\s*${NUM}`, 'i');
const MERCHANT_RES = [
  /\b(?:at|@|from merchant|merchant:?|to merchant)\s+([A-Za-z0-9][A-Za-z0-9 .&'_\-/*]{1,40}?)(?=\s+(?:on|at|dated|for|with|using|via|card|in)\b|[.,;\n]|\s+\d{1,2}[/-]|$)/i,
  /(?:لدى|عند|من|في)\s+([A-Za-z0-9][A-Za-z0-9 .&'_\-/*]{1,40}?)(?=\s+(?:بتاريخ|يوم|في|بمبلغ)|[.,؛\n]|$)/,
];
const FROM_RE = /\b(?:from|by)\s+([A-Za-z][A-Za-z0-9 .&'_\-]{1,40}?)(?=\s+(?:on|at|dated|to|via|ref|reference|balance)\b|[.,;\n(]|$)/i;
const DUE_RE = new RegExp(`(?:total (?:amount )?due|amount due|statement balance|المستحق|إجمالي المستحق)[^\\d]{0,25}?(?:${CUR})?\\s*${NUM}`, 'i');
const MIN_DUE_RE = new RegExp(`(?:min(?:imum)?\\.? (?:amount )?(?:due|payment)|الحد الأدنى)[^\\d]{0,25}?(?:${CUR})?\\s*${NUM}`, 'i');

const DIRECTION: Record<SmsKind, 1 | -1 | 0> = {
  purchase: -1,
  withdrawal: -1,
  transfer_out: -1,
  credit: 1,
  transfer_in: 1,
  refund: 1,
  statement: 0,
  card_payment: 0,
  card_installment: -1,
  otp: 0,
  info: 0,
};

export function parseSms(body: string, sender = ''): SmsDraft {
  const text = normalizeDigits(body).replace(/\s+/g, ' ').trim();

  for (const t of TEMPLATES) {
    if (t.senders.length && !t.senders.some((s) => s.toLowerCase() === sender.toLowerCase())) continue;
    const m = text.match(t.pattern);
    if (!m) continue;
    const d = t.build(m);
    return { ...blank(), direction: DIRECTION[d.kind], confidence: 0.95, via: t.name, ...d };
  }

  const draft = blank();
  if (KW.otp.test(text) && !findAmounts(text).length) return { ...draft, kind: 'otp', confidence: 0.9, via: 'otp' };

  const order: (keyof typeof KW)[] = ['otp', 'statement', 'refund', 'withdrawal', 'transfer_in', 'transfer_out', 'credit', 'purchase'];
  const kind: SmsKind = order.find((k) => KW[k].test(text)) ?? 'info';
  const amounts = findAmounts(text);
  const balanceMatch = text.match(BALANCE_RE);
  const balance = balanceMatch ? parseAmount(balanceMatch[1]) : null;
  // The transaction amount is the first amount that isn't the balance.
  const tx = amounts.find((a) => !(balanceMatch && balanceMatch.index != null && a.index >= balanceMatch.index && a.index <= balanceMatch.index + balanceMatch[0].length));

  let merchant: string | null = null;
  for (const re of MERCHANT_RES) {
    const m = text.match(re);
    if (m) {
      merchant = cleanMerchant(m[1]);
      if (merchant) break;
    }
  }

  // Incoming money: who sent it.
  if (!merchant && (kind === 'credit' || kind === 'transfer_in')) {
    const f = text.match(FROM_RE);
    if (f && !/^(atm|your|the|account|card)\b/i.test(f[1])) merchant = cleanMerchant(f[1]);
  }

  const due = kind === 'statement' ? parseMaybe(text.match(DUE_RE)?.[1]) ?? tx?.amount ?? null : null;
  const minDue = kind === 'statement' ? parseMaybe(text.match(MIN_DUE_RE)?.[1]) : null;

  let confidence = 0.3;
  if (kind !== 'info') confidence += 0.3;
  if (tx) confidence += 0.25;
  if (merchant) confidence += 0.1;
  if (kind === 'otp') confidence = 0.9;

  return {
    ...draft,
    kind,
    direction: DIRECTION[kind],
    amount: kind === 'statement' ? due : tx?.amount ?? null,
    currency: tx?.currency ?? null,
    merchant: kind === 'purchase' || kind === 'refund' || kind === 'transfer_out' || kind === 'transfer_in' || kind === 'credit' ? merchant : null,
    last4: text.match(LAST4_RE)?.[1] ?? null,
    isCard: CREDIT_CARD_RE.test(text) || (CARD_RE.test(text) && kind === 'statement'),
    balance,
    due,
    minDue,
    confidence: Math.min(1, confidence),
    via: 'heuristic',
  };
}

function parseMaybe(s?: string): Piasters | null {
  return s ? parseAmount(s) : null;
}

function blank(): SmsDraft {
  return { kind: 'info', direction: 0, amount: null, currency: null, merchant: null, last4: null, isCard: false, balance: null, due: null, minDue: null, confidence: 0, via: 'none' };
}

function cleanMerchant(raw: string): string | null {
  const s = raw
    .replace(/\s+/g, ' ')
    .replace(/[*_]+/g, ' ')
    .replace(/\s+(EG|EGY|EGYPT|CAIRO|GIZA|ALEXANDRIA)\s*$/i, '')
    .trim();
  if (s.length < 2 || /^\d+$/.test(s)) return null;
  return s;
}

/**
 * Stable key for remembering what a merchant usually is:
 * "CARREFOUR MAADI 0123" and "Carrefour  Maadi" → "CARREFOUR MAADI".
 * Masked names keep their initials so different people stay apart:
 * "احمد م*** ا***" → "احمد م* ا*".
 */
export function merchantKey(merchant: string): string {
  const words: string[] = [];
  for (const raw of merchant.toUpperCase().split(/\s+/)) {
    const masked = raw.match(/^([A-Z\u0600-\u06FF])[A-Z\u0600-\u06FF]*\*+$/);
    if (masked) {
      words.push(masked[1] + '*');
      continue;
    }
    for (const w of raw.replace(/[^A-Z\u0600-\u06FF]+/g, ' ').split(' ')) if (w.length > 1) words.push(w);
  }
  const masked = words.some((w) => w.endsWith('*'));
  return words.slice(0, masked ? 5 : 3).join(' ');
}

/**
 * Foreign-currency card charges only state the USD amount, but Al Ahly reports the
 * card's available limit after each charge. The drop since the previous card message
 * is the EGP actually charged (FX + fees). Returns null when it can't be trusted.
 */
export function estimateForeignCharge(draft: SmsDraft, previousAvailable: Piasters | null): Piasters | null {
  if (draft.kind !== 'purchase' || !draft.isCard || !draft.currency || draft.currency === 'EGP') return null;
  if (draft.balance == null || previousAvailable == null || draft.amount == null) return null;
  const egp = previousAvailable - draft.balance;
  if (egp <= 0) return null;
  // Sanity: an implied rate outside 10–200 EGP per unit means other activity happened in between.
  const rate = egp / Math.max(1, draft.amount);
  return rate >= 10 && rate <= 200 ? egp : null;
}

/** Turns a bank 'MM-DD' deadline into a full date: the next such day on/after the message. */
export function resolveDueDate(mmdd: string | null | undefined, messageDate: string): string | null {
  if (!mmdd) return null;
  const [m, d] = mmdd.split('-').map(Number);
  if (!m || !d || m > 12 || d > 31) return null;
  let y = Number(messageDate.slice(0, 4));
  const pad = (x: number) => String(x).padStart(2, '0');
  if (`${y}-${pad(m)}-${pad(d)}` < messageDate) y += 1;
  return `${y}-${pad(m)}-${pad(d)}`;
}
