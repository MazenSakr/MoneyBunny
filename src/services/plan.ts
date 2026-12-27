import { desc, eq } from 'drizzle-orm';
import { planLines, planVersions } from '../db/schema';
import { PlanLine, splitByPlan, validatePlan } from '../domain/plan';
import { AppError, DB, logAudit, now, tx } from './core';

export function activePlanVersionId(db: DB): number {
  const v = db.select().from(planVersions).orderBy(desc(planVersions.id)).limit(1).get();
  if (!v) throw new Error('No distribution plan');
  return v.id;
}

export function planLinesFor(db: DB, versionId: number): PlanLine[] {
  return db
    .select()
    .from(planLines)
    .where(eq(planLines.planVersionId, versionId))
    .orderBy(planLines.sort, planLines.id)
    .all()
    .map((l) => ({ walletId: l.walletId, kind: l.kind, value: l.value }));
}

export function activePlan(db: DB): { versionId: number; lines: PlanLine[] } {
  const versionId = activePlanVersionId(db);
  return { versionId, lines: planLinesFor(db, versionId) };
}

/**
 * How an income amount lands in wallets: split by the plan, or all of it into
 * one wallet when the income is marked as going straight there.
 */
export function splitIncome(db: DB, amount: number, versionId?: number, directWalletId?: number | null): { versionId: number | null; splits: { walletId: number; amount: number }[] } {
  if (directWalletId) return { versionId: null, splits: [{ walletId: directWalletId, amount }] };
  const v = versionId ?? activePlanVersionId(db);
  return { versionId: v, splits: splitByPlan(amount, planLinesFor(db, v)) };
}

/** Saves a new plan version; past income keeps the version it was split with. */
export function savePlan(db: DB, lines: PlanLine[]): number {
  const errors = validatePlan(lines);
  if (errors.length) throw new AppError(errors[0]);
  return tx(db, (t) => {
    const before = activePlan(t);
    const id = t.insert(planVersions).values({ createdAt: now() }).returning({ id: planVersions.id }).get().id;
    t.insert(planLines)
      .values(lines.map((l, i) => ({ planVersionId: id, walletId: l.walletId, kind: l.kind, value: l.kind === 'remainder' ? 0 : l.value, sort: i })))
      .run();
    logAudit(t, 'plan_versions', id, before.lines, lines);
    return id;
  });
}
