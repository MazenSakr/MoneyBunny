import { describe, expect, it } from 'vitest';
import { estimateForeignCharge, merchantKey, parseSms, resolveDueDate } from './sms';

// Real Al Ahly (NBE) formats with personal details replaced: names, card/account
// digits, reference numbers and amounts are placeholders.
const S = 'BanK-AlAhly';

describe('Al Ahly templates', () => {
  it('credit card purchase', () => {
    const d = parseSms('تم خصم 412.5 جم من بطاقة الائتمان رقم 1111  عند PAYMOB-MAKERS يوم 02-03 الساعة 14:55 المتاح 15000.25 جم للمزيد اتصل ب 19623.', S);
    expect(d).toMatchObject({ via: 'ahly.cc.purchase', kind: 'purchase', amount: 41250, currency: 'EGP', last4: '1111', merchant: 'PAYMOB-MAKERS', isCard: true, balance: 1500025, direction: -1 });
  });

  it('credit card purchase in USD, with EGP from the available limit', () => {
    const d = parseSms('تم خصم USD 10.00 من بطاقة الائتمان رقم 1111  عند CURSOR AIPOWERE يوم 03-05 الساعة 10:01 المتاح 20000.00 جم والمتبقي من حد الاستخدام الشهري بالعملة الأجنبية بما يعادل 35000.00 جم للمزيد اتصل ب 19623.', S);
    expect(d).toMatchObject({ kind: 'purchase', amount: 1000, currency: 'USD', merchant: 'CURSOR AIPOWERE', balance: 2000000 });
    expect(estimateForeignCharge(d, 2050000)).toBe(50000);
    expect(estimateForeignCharge(d, 9000000)).toBeNull(); // implied rate is implausible
    expect(parseSms('تم خصم USD .42 من بطاقة الائتمان رقم 1111  عند Google CLOUD zN يوم 11-01 الساعة 20:58 المتاح 18000.00 جم', S).amount).toBe(42);
  });

  it('credit card refund, payment, statement and reminder', () => {
    expect(parseSms('تم رد مبلغ 9 جم لبطاقة الائتمان رقم 1111 الساعة 15:21 يوم 11-14 الذى تم خصمه من GOOGLE TEMPORAR', S)).toMatchObject({ kind: 'refund', amount: 900, merchant: 'GOOGLE TEMPORAR', isCard: true, direction: 1 });
    expect(parseSms('نشكركم على سداد مبلغ 2500 جم لبطاقة رقم 1111 يوم 24/05', S)).toMatchObject({ kind: 'card_payment', amount: 250000, last4: '1111' });
    expect(parseSms('نشكركم علي سداد مبلغ 3000.50 جم لبطاقة رقم #1111 يوم 08/25', S)).toMatchObject({ kind: 'card_payment', amount: 300050 });
    expect(parseSms('إجمالي رصيد مديونية بطاقتكم الائتمانية رقم 1111 بتاريخ 09/30 هو 12345.67 جم، الحد الأدنى للسداد 1200 جم قبل 10/25. برجاء تجاهل الرسالة إذا تم السداد', S)).toMatchObject({
      kind: 'statement',
      due: 1234567,
      minDue: 120000,
      dueDate: '10-25',
      direction: 0,
    });
    expect(parseSms('رجاء سداد 500.00 جم كحد ادني قبل09/25 لبطاقة#1111 من رصيد2500.75 جم', S)).toMatchObject({ kind: 'statement', due: 250075, minDue: 50000, dueDate: '09-25' });
    expect(parseSms('برجاء سداد مبلغ  900 جم كحد أدنى قبل  06/25 لبطاقة  1111 من رصيد  7000.10 جم', S)).toMatchObject({ kind: 'statement', due: 700010, minDue: 90000, dueDate: '06-25' });
    expect(resolveDueDate('01-25', '2026-12-30')).toBe('2027-01-25');
    expect(resolveDueDate('10-25', '2026-10-01')).toBe('2026-10-25');
  });

  it('card purchase converted to installments', () => {
    const d = parseSms('عميلنا العزيز، تم تقسيط مبلغ 1200 جم حركة (مشتريات) باستخدام بطاقة ائتمان المنتهية بـ 1111 علي 6 (شهر/أشهر)، عمولة تقسيط 90.00 جم، قسط شهري 200.00 جم.تطبق الشروط والأحكام https://www.nbe.com.eg/USH/RLOP', S);
    expect(d).toMatchObject({ kind: 'card_installment', amount: 9000, installment: { total: 120000, count: 6, fee: 9000, monthly: 20000 } });
  });

  it('debit card purchases and ATM withdrawals (both layouts, Arabic digits)', () => {
    expect(parseSms('تم خصم 700.00EGP من بطاقة الخصم المباشر رقم 2222 عند NBE ATM205 يوم 03/09 الساعه 13:39 المتاح 2400.00 للمزيد إتصل ب 19623', S)).toMatchObject({ kind: 'withdrawal', amount: 70000, last4: '2222', isCard: false });
    expect(parseSms('تم خصم 400 EGP من بطاقة الخصم المباشر رقم2222 عندNBE ATM205                يوم23/06/26 الساعة16:05 المتاح12000.50EGP  للمزيد اتصل ب ١٩٦٢٣', S)).toMatchObject({ kind: 'withdrawal', amount: 40000, balance: 1200050 });
    expect(parseSms('تم خصم 150.25EGP من بطاقة الخصم المباشر رقم 2222 By Mobile payment عند Talabat يوم 02/04 الساعه 20:55 المتاح 9000.00 للمزيد إتصل ب 19623', S)).toMatchObject({ kind: 'purchase', merchant: 'Talabat', amount: 15025 });
  });

  it('InstaPay out, in and returned; IPN payments', () => {
    expect(parseSms('تم تنفيذ تحويل لحظي من حسابكم رقم 3333 بمبلغ 150.00 جم إلى ALI E******* A** رقم مرجعي 000000000001 يوم 11-02 الساعة 22:27 للمزيد اتصل بـ 19623', S)).toMatchObject({ kind: 'transfer_out', amount: 15000, last4: '3333', merchant: 'ALI E******* A**' });
    expect(parseSms('تم إضافة تحويل لحظي لحسابكم رقم 3333 بمبلغ 1000.00 جم من اسم المرسل هنا رقم مرجعي 000000000002 يوم 10-10 الساعة 20:06 للمزيد اتصل بـ 19623', S)).toMatchObject({ kind: 'transfer_in', amount: 100000, merchant: 'اسم المرسل هنا', direction: 1 });
    expect(parseSms('تم رد تحويل لحظي لحسابكم رقم 3333 بمبلغ 75.00 جم رقم مرجعي 000000000003 يوم 12-20 الساعة 00:03 للمزيد اتصل بـ 19623', S)).toMatchObject({ kind: 'refund', amount: 7500 });
    expect(parseSms('تم خصم مبلغ 60.00 جم لحظيا باستخدام (شبكة المدفوعات اللحظية) من حسابكم رقم 3333 عند شحن موبايل يوم 02-19 الساعة17:14 مرجع التاجر 1000000000 للمزيد اتصل بـ 19623.', S)).toMatchObject({ kind: 'purchase', amount: 6000, merchant: 'شحن موبايل' });
  });

  it('incoming credits to another account', () => {
    expect(parseSms('تم إضافة 1000 جم  لحساب 4444 من هيئه التأمينات', S)).toMatchObject({ kind: 'credit', amount: 100000, last4: '4444', merchant: 'هيئه التأمينات' });
    expect(parseSms('تم اضافه تحويل بمبلغ 800 جنية مصرى  على الحساب رقم 4444###########5555 من National Organization for Social Insurance(GOV) برقم مرجعي599XXXX000000000', S)).toMatchObject({ kind: 'credit', amount: 80000, last4: '4444' });
    expect(parseSms('تم اضافه تحويل  5000 EGP   لحساب  4444  مرجع  599XXXX0000000', S)).toMatchObject({ kind: 'credit', amount: 500000 });
  });

  it('OTPs (even with amounts) and notices are noise', () => {
    expect(parseSms('هذا الكود سرى يرجى عدم مشاركته مع أي شخص آخر وهو مخصص لعملية الشراء التي تقوم بها الآن بمبلغ EGP 50.00  عند التاجرTalabat بالبطاقة المنتهية برقم1111      NBE OTP: 000000', S).kind).toBe('otp');
    expect(parseSms('عميلنا العزيز، الرقم السري المتغير "OTP" الخاص تسجيل الدخول هو 000000 .هذا الكود يستخدم لمرة واحدة فقط', S).kind).toBe('otp');
    expect(parseSms('تم الدخول على خدمة الأهلي (نت/موبايل) بتاريخ 07-11-2025 17:25:24', S).kind).toBe('info');
    expect(parseSms('اللي كارته في إيديه… هيكسب لحد 600 ألف جنيه! استخدم أكتر بطاقاتنا الائتمانية للمزيد https://www.nbe.com.eg/USH/summer26', S)).toMatchObject({ kind: 'info', amount: null });
  });

  it('keeps masked names apart in merchant memory', () => {
    expect(merchantKey('احمد م*** ا*** ك***')).toBe('احمد م* ا* ك*');
    expect(merchantKey('احمد ع** م*** د*****')).not.toBe(merchantKey('احمد م*** ا*** ك***'));
    expect(merchantKey('ALI E******* A**')).toBe('ALI E* A*');
  });
});
