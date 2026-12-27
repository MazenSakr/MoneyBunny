import { describe, expect, it } from 'vitest';
import { merchantKey, parseSms } from './sms';

// NOTE: these are invented, bank-style sample messages that exercise the generic
// heuristics. Real Al Ahly formats get their own templates + tests once labeled.

describe('generic SMS parser', () => {
  it('reads a card purchase', () => {
    const d = parseSms('Your credit card ending with 1234 was charged EGP 850.50 at CARREFOUR MAADI on 04/11/2026. Available balance EGP 12,000.00');
    expect(d.kind).toBe('purchase');
    expect(d.direction).toBe(-1);
    expect(d.amount).toBe(85050);
    expect(d.merchant).toBe('CARREFOUR MAADI');
    expect(d.last4).toBe('1234');
    expect(d.isCard).toBe(true);
    expect(d.balance).toBe(1200000);
  });

  it('reads a salary credit', () => {
    const d = parseSms('Your account no. **5678 has been credited with EGP 40,000.00 (Salary). Balance: EGP 62,150.00');
    expect(d.kind).toBe('credit');
    expect(d.direction).toBe(1);
    expect(d.amount).toBe(4000000);
    expect(d.last4).toBe('5678');
  });

  it('names who sent incoming money', () => {
    const d = parseSms('Your account **5678 has been credited with EGP 5,500.00 transfer from ACME LLC. Balance EGP 59,100.00');
    expect(d.kind).toBe('credit');
    expect(d.merchant).toBe('ACME LLC');
    expect(d.amount).toBe(550000);
  });

  it('reads an ATM withdrawal', () => {
    const d = parseSms('Cash withdrawal of 2000 EGP from ATM using card ***9012 on 03-11-2026');
    expect(d.kind).toBe('withdrawal');
    expect(d.amount).toBe(200000);
  });

  it('reads Arabic messages with Arabic digits', () => {
    const d = parseSms('تم خصم مبلغ ٣٥٠ جنيه من بطاقتك المنتهية ب ٤٤٥٦ لدى UBER بتاريخ ٢٠٢٦/١١/٠٤');
    expect(d.kind).toBe('purchase');
    expect(d.amount).toBe(35000);
    expect(d.last4).toBe('4456');
    expect(d.merchant).toBe('UBER');
  });

  it('reads a card statement', () => {
    const d = parseSms('Your credit card statement is ready. Total amount due EGP 5,430.20, minimum due EGP 271.51, due date 25/11/2026.');
    expect(d.kind).toBe('statement');
    expect(d.due).toBe(543020);
    expect(d.minDue).toBe(27151);
    expect(d.amount).toBe(543020);
    expect(d.direction).toBe(0);
  });

  it('recognises OTPs and refunds', () => {
    expect(parseSms('Your OTP is 482913. Do not share it with anyone.').kind).toBe('otp');
    const r = parseSms('A refund of EGP 199 from NOON was credited to your card ending 1234');
    expect(r.kind).toBe('refund');
    expect(r.direction).toBe(1);
    expect(r.amount).toBe(19900);
  });

  it('keys merchants stably', () => {
    expect(merchantKey('CARREFOUR MAADI 0123')).toBe('CARREFOUR MAADI');
    expect(merchantKey('Carrefour  Maadi')).toBe('CARREFOUR MAADI');
    expect(merchantKey('UBER *TRIP HELP.UBER.COM')).toBe('UBER TRIP HELP');
  });
});
