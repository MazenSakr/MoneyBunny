import { allocateProportional } from './allocate';
import { Piasters } from './money';

export type PlanLineKind = 'fixed' | 'percent' | 'remainder';

export interface PlanLine {
  walletId: number;
  kind: PlanLineKind;
  /** fixed: piasters; percent: basis points (1500 = 15%); remainder: ignored */
  value: number;
}

export interface Split {
  walletId: number;
  amount: Piasters;
}

export function validatePlan(lines: PlanLine[]): string[] {
  const errors: string[] = [];
  if (lines.length === 0) errors.push('The plan needs at least one wallet.');
  const remainders = lines.filter((l) => l.kind === 'remainder');
  if (remainders.length > 1) errors.push('Only one wallet can take the remainder.');
  const pct = lines.filter((l) => l.kind === 'percent').reduce((a, l) => a + l.value, 0);
  if (remainders.length === 0 && lines.some((l) => l.kind === 'percent') && pct !== 10000)
    errors.push(`Percentages add up to ${pct / 100}%. They must total 100% unless a wallet takes the remainder.`);
  if (remainders.length === 1 && pct > 10000) errors.push('Percentages exceed 100%.');
  if (remainders.length === 0 && !lines.some((l) => l.kind === 'percent'))
    errors.push('Add percentage lines or a remainder wallet so every pound has a home.');
  const ids = new Set<number>();
  for (const l of lines) {
    if (ids.has(l.walletId)) errors.push('A wallet appears twice in the plan.');
    ids.add(l.walletId);
    if (l.kind !== 'remainder' && (!Number.isInteger(l.value) || l.value < 0)) errors.push('Plan values must be positive.');
  }
  return [...new Set(errors)];
}

/**
 * Split an income amount by the plan:
 * 1. fixed amounts first (scaled down proportionally if the income can't cover them),
 * 2. percentages of what is left,
 * 3. the remainder wallet absorbs anything left over (including rounding).
 * Without a remainder wallet, percentages (which must total 100%) absorb rounding.
 */
export function splitByPlan(amount: Piasters, lines: PlanLine[]): Split[] {
  if (amount < 0) throw new Error('Cannot split a negative income');
  const result = new Map<number, number>();
  const add = (id: number, a: number) => result.set(id, (result.get(id) ?? 0) + a);
  lines.forEach((l) => result.set(l.walletId, 0));

  const fixed = lines.filter((l) => l.kind === 'fixed');
  const fixedTotal = fixed.reduce((a, l) => a + l.value, 0);
  let rest = amount;
  if (fixedTotal > 0) {
    const parts = fixedTotal <= amount ? fixed.map((l) => l.value) : allocateProportional(amount, fixed.map((l) => l.value));
    parts.forEach((p, i) => add(fixed[i].walletId, p));
    rest -= parts.reduce((a, b) => a + b, 0);
  }

  const percent = lines.filter((l) => l.kind === 'percent');
  const remainder = lines.find((l) => l.kind === 'remainder');
  if (remainder) {
    let used = 0;
    for (const l of percent) {
      const p = Math.floor((rest * l.value) / 10000);
      add(l.walletId, p);
      used += p;
    }
    add(remainder.walletId, rest - used);
  } else if (percent.length > 0) {
    allocateProportional(rest, percent.map((l) => l.value)).forEach((p, i) => add(percent[i].walletId, p));
  } else if (rest > 0 && fixed.length > 0) {
    // Plan with only fixed lines: surplus is spread over them proportionally.
    allocateProportional(rest, fixed.map((l) => l.value)).forEach((p, i) => add(fixed[i].walletId, p));
  }
  return lines.map((l) => ({ walletId: l.walletId, amount: result.get(l.walletId) ?? 0 }));
}
