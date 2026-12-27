import { describe, expect, it } from 'vitest';
import { allocateProportional, splitEqual } from './allocate';
import { addMonths, diffDays } from './dates';
import { maturityPayout, payoutRule, periodicPayout, projectedValue, redemptionSplit } from './investments';
import { formatAmount, parseAmount } from './money';
import { splitByPlan, validatePlan } from './plan';
import { nextOccurrence, occurrencesBetween, occurrencesUntil } from './recurrence';

describe('money', () => {
  it('parses and formats piasters', () => {
    expect(parseAmount('1,234.5')).toBe(123450);
    expect(parseAmount('0.07')).toBe(7);
    expect(parseAmount('12')).toBe(1200);
    expect(parseAmount('١٢٣')).toBe(12300);
    expect(parseAmount('1.234')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(formatAmount(123450)).toBe('1,234.50');
    expect(formatAmount(123400)).toBe('1,234');
    expect(formatAmount(-500)).toBe('−5');
  });
});

describe('allocate', () => {
  it('always sums exactly', () => {
    const parts = allocateProportional(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
    expect(allocateProportional(60000, [100000, 300000, 20000])).toEqual([14286, 42857, 2857]);
    expect(allocateProportional(50, [0, 0])).toEqual([0, 0]);
    expect(allocateProportional(-10, [1, 1])).toEqual([-5, -5]);
  });
  it('splits equally with remainder on the last part', () => {
    expect(splitEqual(1000, 3)).toEqual([333, 333, 334]);
  });
});

describe('distribution plan', () => {
  const user = [
    { walletId: 1, kind: 'percent' as const, value: 1500 },
    { walletId: 2, kind: 'percent' as const, value: 1500 },
    { walletId: 3, kind: 'percent' as const, value: 1500 },
    { walletId: 4, kind: 'percent' as const, value: 1500 },
    { walletId: 5, kind: 'percent' as const, value: 2000 },
    { walletId: 6, kind: 'percent' as const, value: 2000 },
  ];
  it("splits a salary by percentages", () => {
    const s = splitByPlan(3000001, user);
    expect(s.reduce((a, x) => a + x.amount, 0)).toBe(3000001);
    expect(s.map((x) => x.amount)).toEqual([450000, 450000, 450000, 450000, 600001, 600000]);
    expect(validatePlan(user)).toEqual([]);
  });
  it('does fixed first, then percent, then remainder', () => {
    const lines = [
      { walletId: 1, kind: 'fixed' as const, value: 400000 },
      { walletId: 2, kind: 'percent' as const, value: 5000 },
      { walletId: 3, kind: 'remainder' as const, value: 0 },
    ];
    expect(splitByPlan(1000000, lines).map((x) => x.amount)).toEqual([400000, 300000, 300000]);
    // Income smaller than fixed amounts: everything goes to fixed lines.
    expect(splitByPlan(100000, lines).map((x) => x.amount)).toEqual([100000, 0, 0]);
  });
  it('rejects plans that do not add up', () => {
    expect(validatePlan([{ walletId: 1, kind: 'percent', value: 9000 }])).toHaveLength(1);
  });
});

describe('recurrence', () => {
  it('monthly on the 5th', () => {
    const r = { freq: 'months' as const, interval: 1, day: 5 };
    expect(occurrencesUntil(r, { start: '2026-11-04' }, '2027-01-10').map((o) => o.date)).toEqual(['2026-11-05', '2026-12-05', '2027-01-05']);
    expect(occurrencesUntil(r, { start: '2026-11-06' }, '2026-12-31').map((o) => o.date)).toEqual(['2026-12-05']);
  });
  it('clamps the 31st to month end', () => {
    const r = { freq: 'months' as const, interval: 1, day: 31 };
    expect(occurrencesUntil(r, { start: '2027-01-01' }, '2027-04-30').map((o) => o.date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });
  it('respects count and end', () => {
    const r = { freq: 'months' as const, interval: 1, day: 10 };
    expect(occurrencesUntil(r, { start: '2026-01-10', count: 3 }, '2030-01-01')).toHaveLength(3);
    expect(occurrencesUntil(r, { start: '2026-01-10', end: '2026-02-15' }, '2030-01-01')).toHaveLength(2);
  });
  it('weekly and every-n-days', () => {
    expect(occurrencesBetween({ freq: 'weeks', interval: 1, weekday: 5 }, { start: '2026-11-04' }, '2026-11-01', '2026-11-20').map((o) => o.date)).toEqual(['2026-11-06', '2026-11-13', '2026-11-20']);
    expect(occurrencesUntil({ freq: 'days', interval: 10 }, { start: '2026-11-01' }, '2026-11-25').map((o) => o.date)).toEqual(['2026-11-01', '2026-11-11', '2026-11-21']);
  });
  it('finds far-future and skips handled occurrences', () => {
    expect(nextOccurrence({ freq: 'once' }, { start: '2029-11-04', end: '2029-11-04' }, '2026-11-04')?.date).toBe('2029-11-04');
    const monthly = { freq: 'months' as const, interval: 1, day: 4 };
    expect(nextOccurrence(monthly, { start: '2026-11-04' }, '2026-11-04', new Set(['2026-11-04']))?.date).toBe('2026-12-04');
    expect(nextOccurrence({ freq: 'once' }, { start: '2026-11-04' }, '2026-11-04', new Set(['2026-11-04']))).toBeNull();
  });
  it('finds the next occurrence', () => {
    expect(nextOccurrence({ freq: 'years', interval: 1, month: 2, day: 29 }, { start: '2026-01-01' }, '2026-03-01')?.date).toBe('2027-02-28');
  });
});

describe('investments', () => {
  it('pays simple interest', () => {
    // 100,000 EGP at 20% paid monthly = 1,666.67
    expect(periodicPayout(10000000, 2000, 'monthly')).toBe(166667);
    expect(maturityPayout(10000000, 2000, '2026-01-01', '2027-01-01')).toBe(2000000);
  });
  it('schedules payouts after the start date', () => {
    const p = payoutRule('quarterly', '2026-01-15', '2027-01-15');
    expect(occurrencesUntil(p.rule, { start: p.start, end: p.end }, '2030-01-01').map((o) => o.date)).toEqual(['2026-04-15', '2026-07-15', '2026-10-15', '2027-01-15']);
  });
  it('compounds soft investments (returns reinvested)', () => {
    const v = projectedValue(10000000, '2026-01-01', 1200, addMonths('2026-01-01', 12));
    expect(v).toBeGreaterThan(11268000);
    expect(v).toBeLessThan(11269000);
  });
  it('splits redemptions into principal and profit', () => {
    expect(redemptionSplit(1000, 1200, 600, false)).toEqual({ principalPart: 500, profit: 100 });
    expect(redemptionSplit(1000, 900, 900, true)).toEqual({ principalPart: 1000, profit: -100 });
  });
  it('day counts', () => {
    expect(diffDays('2026-01-01', '2026-12-31')).toBe(364);
  });
});
