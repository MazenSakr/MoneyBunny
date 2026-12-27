import type { DB } from '../services/core';
import { ingest, setSenders } from '../services/sms';

/**
 * Preview-only sample bank messages, loaded when the app is built with
 * EXPO_PUBLIC_DEMO_SMS=1 (used for web screenshots; never in real builds).
 */
export function seedDemoSms(db: DB) {
  if (process.env.EXPO_PUBLIC_DEMO_SMS !== '1') return;
  const t = Date.now();
  const d = new Date(t - 86400e3);
  const yesterday = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  setSenders(db, ['BanK-AlAhly']);
  ingest(db, [
    { id: 'demo-1', address: 'BanK-AlAhly', body: 'تم خصم 245.75 جم من بطاقة الائتمان رقم 1111  عند TALABAT يوم 11-04 الساعة 18:06 المتاح 30000.00 جم للمزيد اتصل ب 19623.', date: t - 3600e3 },
    { id: 'demo-2', address: 'BanK-AlAhly', body: 'تم خصم 2000.00EGP من بطاقة الخصم المباشر رقم 2222 عند NBE ATM205 يوم 04/11 الساعه 17:06 المتاح 57100.00 للمزيد إتصل ب 19623', date: t - 7200e3 },
    { id: 'demo-3', address: 'BanK-AlAhly', body: 'تم تنفيذ تحويل لحظي من حسابكم رقم 3333 بمبلغ 5000.00 جم إلى MY NAME A**** رقم مرجعي 000000000001 يوم 11-04 الساعة 16:36 للمزيد اتصل بـ 19623', date: t - 9000e3 },
    { id: 'demo-4', address: 'BanK-AlAhly', body: `إجمالي رصيد مديونية بطاقتكم الائتمانية رقم 1111 بتاريخ 10/30 هو 3210.40 جم، الحد الأدنى للسداد 160 جم قبل ${yesterday}. برجاء تجاهل الرسالة إذا تم السداد`, date: t - 6 * 86400e3 },
    { id: 'demo-5', address: 'BanK-AlAhly', body: 'هذا الكود سري يرجى عدم مشاركته مع أحد 000000', date: t - 90000e3 },
  ]);
}
