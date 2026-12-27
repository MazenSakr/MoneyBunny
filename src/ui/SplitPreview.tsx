import React from 'react';
import { Text, View } from 'react-native';
import { splitByPlan } from '../domain/plan';
import { useData } from '../lib/store';
import { activePlan } from '../services/plan';
import { Label, Money } from './kit';
import { useLookups } from './pickers';
import { C, S, T } from './theme';

/** Shows how an income amount will be split by the active plan. */
export function SplitPreview({ amount, walletId }: { amount: number; walletId?: number | null }) {
  const plan = useData(activePlan);
  const L = useLookups();
  if (amount <= 0) return null;
  const splits = walletId ? [{ walletId, amount }] : splitByPlan(amount, plan.lines);
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>Goes to</Label>
      {splits.map((s) => {
        const w = L.wallet.get(s.walletId);
        return (
          <View key={s.walletId} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: S.sm }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: w?.color ?? C.muted }} />
            <Text style={[T.body, { flex: 1, color: C.muted }]}>{w?.name}</Text>
            <Money value={s.amount} size="sm" color={C.text} />
          </View>
        );
      })}
    </View>
  );
}
