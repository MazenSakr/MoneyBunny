import { parseAmount } from './money';
import type { SmsTemplate } from './sms';

/**
 * National Bank of Egypt (Al Ahly) message formats, built from a real export
 * (sender "BanK-AlAhly"). Text is normalised before matching: Arabic digits → Latin,
 * whitespace collapsed. Order matters: OTPs and notices first (purchase OTPs contain
 * amounts), then transactions.
 */

const n = (s: string | undefined) => (s ? parseAmount(s) : null);
const AMT = '(\\d+(?:\\.\\d{1,2})?|\\.\\d{1,2})';
const L4 = '(\\d{4})';
const cleanName = (s: string) => s.replace(/\s+/g, ' ').replace(/[.،,]+$/, '').trim();
const mmdd = (m?: string, d?: string) => (m && d ? `${m.padStart(2, '0')}-${d.padStart(2, '0')}` : null);
const isAtm = (merchant: string) => /\bATM/i.test(merchant);

export const AHLY_TEMPLATES: SmsTemplate[] = [
  // ---- noise ----
  {
    name: 'ahly.otp',
    senders: [],
    pattern: /هذا الكود سر[ىي]|الرقم السري المتغير|\bOTP\b/,
    build: () => ({ kind: 'otp' }),
  },
  // ---- credit card ----
  {
    name: 'ahly.cc.purchase',
    senders: [],
    pattern: new RegExp(
      `^تم خصم\\s*(USD|EUR|GBP|EGP)?\\s*${AMT}\\s*(جم|EGP|USD|EUR)?\\s*من بطاقة الائتمان رقم\\s*${L4}\\s*عند\\s*(.+?)\\s*يوم\\s*[\\d/-]+\\s*الساعة\\s*[\\d:]+\\s*المتاح\\s*${AMT}`,
    ),
    build: (m) => {
      const cur = (m[1] ?? (m[3] === 'جم' ? 'EGP' : m[3]) ?? 'EGP').toUpperCase();
      return { kind: 'purchase', amount: n(m[2]), currency: cur, last4: m[4], merchant: cleanName(m[5]), isCard: true, balance: n(m[6]) };
    },
  },
  {
    name: 'ahly.cc.refund',
    senders: [],
    pattern: new RegExp(`^تم رد مبلغ\\s*${AMT}\\s*(جم|EGP|USD)?\\s*لبطاقة الائتمان رقم\\s*${L4}.*?الذ[يى] تم خصمه من\\s*(.+?)\\s*$`),
    build: (m) => ({ kind: 'refund', amount: n(m[1]), currency: m[2] === 'USD' ? 'USD' : 'EGP', last4: m[3], merchant: cleanName(m[4]), isCard: true }),
  },
  {
    name: 'ahly.cc.payment',
    senders: [],
    pattern: new RegExp(`^نشكركم (?:على|علي) سداد مبلغ\\s*${AMT}\\s*جم\\s*لبطاقة رقم\\s*#?\\s*${L4}`),
    build: (m) => ({ kind: 'card_payment', amount: n(m[1]), currency: 'EGP', last4: m[2], isCard: true }),
  },
  {
    name: 'ahly.cc.statement',
    senders: [],
    pattern: new RegExp(`إجمالي رصيد مديونية بطاقتكم الائتمانية رقم\\s*${L4}.*?هو\\s*${AMT}\\s*جم.*?الحد الأدنى للسداد\\s*${AMT}\\s*جم(?:\\s*قبل\\s*(\\d{1,2})/(\\d{1,2}))?`),
    build: (m) => ({ kind: 'statement', last4: m[1], due: n(m[2]), amount: n(m[2]), minDue: n(m[3]), currency: 'EGP', isCard: true, dueDate: mmdd(m[4], m[5]) }),
  },
  {
    name: 'ahly.cc.reminder',
    senders: [],
    pattern: new RegExp(`(?:ب?رجاء) سداد(?: مبلغ)?\\s*${AMT}\\s*جم\\s*كحد (?:ادني|أدنى|ادنى|أدني)\\s*قبل\\s*(\\d{1,2})/(\\d{1,2}).*?لبطاقة\\s*#?\\s*${L4}\\s*من رصيد\\s*${AMT}\\s*جم`),
    build: (m) => ({ kind: 'statement', minDue: n(m[1]), dueDate: mmdd(m[2], m[3]), last4: m[4], due: n(m[5]), amount: n(m[5]), currency: 'EGP', isCard: true }),
  },
  {
    name: 'ahly.cc.installment',
    senders: [],
    pattern: new RegExp(`تم تقسيط مبلغ\\s*${AMT}\\s*جم.*?المنتهية بـ?\\s*${L4}\\s*(?:علي|على)\\s*(\\d+).*?عمولة تقسيط\\s*${AMT}\\s*جم.*?قسط شهري\\s*${AMT}\\s*جم`),
    build: (m) => ({
      kind: 'card_installment',
      // The purchase itself was already charged; the fee is the new expense.
      amount: n(m[4]),
      currency: 'EGP',
      last4: m[2],
      isCard: true,
      installment: { total: n(m[1]) ?? 0, count: Number(m[3]), fee: n(m[4]) ?? 0, monthly: n(m[5]) ?? 0 },
    }),
  },

  // Login notices and promotions (after transactional templates, since some of those include links).
  {
    name: 'ahly.notice',
    senders: [],
    pattern: /تم الدخول على خدمة الأهلي|was logged into|تغيير كلمة المرور|تم تقديم طلبكم|سيتم إجراء تحديثات|حدّث تطبيق|nbe\.com\.eg|بدون فوائد|كاش باك|هتدخل سحب|أضف بطاقتك/i,
    build: () => ({ kind: 'info' }),
  },

  // ---- debit card ----
  {
    name: 'ahly.debit.card',
    senders: [],
    pattern: new RegExp(`^تم خصم\\s*${AMT}\\s*(?:EGP|جم)?\\s*من بطاقة الخصم المباشر رقم\\s*${L4}\\s*(?:By Mobile payment\\s*)?عند\\s*(.+?)\\s*يوم\\s*[\\d/]+\\s*الساع[ةه]\\s*[\\d:]+\\s*المتاح\\s*${AMT}`, 'i'),
    build: (m) => {
      const merchant = cleanName(m[3]);
      return { kind: isAtm(merchant) ? 'withdrawal' : 'purchase', amount: n(m[1]), currency: 'EGP', last4: m[2], merchant: isAtm(merchant) ? null : merchant, isCard: false, balance: n(m[4]) };
    },
  },

  // ---- account: InstaPay / IPN ----
  {
    name: 'ahly.instapay.out',
    senders: [],
    pattern: new RegExp(`^تم تنفيذ تحويل لحظي من حسابكم رقم\\s*${L4}\\s*بمبلغ\\s*${AMT}\\s*جم\\s*إلى\\s*(.+?)\\s*رقم مرجعي`),
    build: (m) => ({ kind: 'transfer_out', last4: m[1], amount: n(m[2]), currency: 'EGP', merchant: cleanName(m[3]) }),
  },
  {
    name: 'ahly.instapay.in',
    senders: [],
    pattern: new RegExp(`^تم إضافة تحويل لحظي لحسابكم رقم\\s*${L4}\\s*بمبلغ\\s*${AMT}\\s*جم\\s*من\\s*(.+?)\\s*رقم مرجعي`),
    build: (m) => ({ kind: 'transfer_in', last4: m[1], amount: n(m[2]), currency: 'EGP', merchant: cleanName(m[3]) }),
  },
  {
    name: 'ahly.instapay.returned',
    senders: [],
    pattern: new RegExp(`^تم رد تحويل لحظي لحسابكم رقم\\s*${L4}\\s*بمبلغ\\s*${AMT}\\s*جم`),
    build: (m) => ({ kind: 'refund', last4: m[1], amount: n(m[2]), currency: 'EGP', merchant: 'InstaPay reversal' }),
  },
  {
    name: 'ahly.ipn.debit',
    senders: [],
    pattern: new RegExp(`^تم خصم مبلغ\\s*${AMT}\\s*جم\\s*لحظيا.*?من حسابكم رقم\\s*${L4}\\s*عند\\s*(.+?)\\s*يوم`),
    build: (m) => ({ kind: 'purchase', amount: n(m[1]), currency: 'EGP', last4: m[2], merchant: cleanName(m[3]) }),
  },

  // ---- account: incoming credits ----
  {
    name: 'ahly.credit.from',
    senders: [],
    pattern: new RegExp(`^تم إضافة\\s*${AMT}\\s*جم\\s*لحساب\\s*${L4}\\s*من\\s*(.+?)\\s*$`),
    build: (m) => ({ kind: 'credit', amount: n(m[1]), currency: 'EGP', last4: m[2], merchant: cleanName(m[3]) }),
  },
  {
    name: 'ahly.credit.transfer',
    senders: [],
    pattern: new RegExp(`^تم اضافه تحويل بمبلغ\\s*${AMT}\\s*جني[هة] مصر[ىي]\\s*على الحساب رقم\\s*${L4}[#\\d]*\\s*من\\s*(.+?)\\s*برقم مرجعي`),
    build: (m) => ({ kind: 'credit', amount: n(m[1]), currency: 'EGP', last4: m[2], merchant: cleanName(m[3]) }),
  },
  {
    name: 'ahly.credit.short',
    senders: [],
    pattern: new RegExp(`^تم اضافه تحويل\\s*${AMT}\\s*EGP\\s*لحساب\\s*${L4}`),
    build: (m) => ({ kind: 'credit', amount: n(m[1]), currency: 'EGP', last4: m[2] }),
  },
];
