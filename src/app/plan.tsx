import { Stack } from 'expo-router';
import { closeScreen } from '../lib/nav';
import React, { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { bpToPercentString, formatAmount, parseAmount, parsePercentToBp, toInputString } from '../domain/money';
import { PlanLine, PlanLineKind, splitByPlan, validatePlan } from '../domain/plan';
import { act, useData } from '../lib/store';
import { activePlan, savePlan } from '../services/plan';
import { Form, Icon, IconTile, Label, Segmented } from '../ui/kit';
import { useLookups } from '../ui/pickers';
import { C, R, S, T } from '../ui/theme';

type Draft = { walletId: number; kind: PlanLineKind | 'off'; text: string };

export default function PlanScreen() {
  const plan = useData(activePlan);
  const L = useLookups();
  const [rows, setRows] = useState<Draft[]>(() =>
    L.activeWallets.map((w) => {
      const l = plan.lines.find((x) => x.walletId === w.id);
      return { walletId: w.id, kind: l?.kind ?? 'off', text: !l ? '' : l.kind === 'percent' ? bpToPercentString(l.value) : l.kind === 'fixed' ? toInputString(l.value) : '' };
    }),
  );
  const lines: PlanLine[] = rows
    .filter((r) => r.kind !== 'off')
    .map((r) => ({ walletId: r.walletId, kind: r.kind as PlanLineKind, value: r.kind === 'percent' ? parsePercentToBp(r.text) ?? 0 : r.kind === 'fixed' ? parseAmount(r.text) ?? 0 : 0 }))
    // fixed first, then percent, then remainder
    .sort((a, b) => ['fixed', 'percent', 'remainder'].indexOf(a.kind) - ['fixed', 'percent', 'remainder'].indexOf(b.kind));
  const errors = validatePlan(lines);
  const pct = lines.filter((l) => l.kind === 'percent').reduce((s, l) => s + l.value, 0);
  const example = errors.length ? [] : splitByPlan(4000000, lines);
  const set = (i: number, patch: Partial<Draft>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  const save = () => {
    if (act((d) => savePlan(d, lines))) closeScreen();
  };

  return (
    <Form onSave={save} saveLabel="Save plan" saveDisabled={errors.length > 0}>
      <Stack.Screen options={{ title: 'Distribution plan' }} />
      <Text style={[T.sub, { marginBottom: S.lg }]}>
        Every income is split like this: fixed amounts first, then percentages of what's left, then one wallet takes the remainder. Changes apply to future income only.
      </Text>
      {rows.map((r, i) => {
        const w = L.wallet.get(r.walletId)!;
        return (
          <View key={r.walletId} style={{ paddingVertical: S.md, borderBottomWidth: 1, borderBottomColor: C.hairline, gap: S.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
              <IconTile icon={w.icon} color={w.color} size={36} />
              <Text style={[T.body, { flex: 1, fontWeight: '700' }]}>{w.name}</Text>
              {(r.kind === 'percent' || r.kind === 'fixed') && (
                <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.md, paddingHorizontal: S.md, height: 40 }}>
                  {r.kind === 'fixed' && <Text style={T.sub}>EGP </Text>}
                  <TextInput value={r.text} onChangeText={(text) => set(i, { text })} keyboardType="decimal-pad" style={{ color: C.text, fontSize: 16, fontWeight: '700', width: 72, textAlign: 'right' }} placeholder="0" placeholderTextColor={C.faint} />
                  {r.kind === 'percent' && <Text style={T.sub}> %</Text>}
                </View>
              )}
            </View>
            <Segmented
              options={[
                { key: 'percent', label: '%' },
                { key: 'fixed', label: 'Fixed' },
                { key: 'remainder', label: 'Remainder' },
                { key: 'off', label: 'Off' },
              ]}
              value={r.kind}
              onChange={(kind) => setRows((rs) => rs.map((x, k) => (k === i ? { ...x, kind } : kind === 'remainder' && x.kind === 'remainder' ? { ...x, kind: 'off' } : x)))}
            />
          </View>
        );
      })}
      <View style={{ marginTop: S.lg, gap: S.xs }}>
        <Text style={[T.h3, { color: pct === 10000 || lines.some((l) => l.kind === 'remainder') ? C.positive : C.warning }]}>Percentages: {bpToPercentString(pct)}%</Text>
        {errors.map((e) => (
          <View key={e} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            <Icon name="alert-circle-outline" size={16} color={C.warning} />
            <Text style={[T.sub, { color: C.warning, flex: 1 }]}>{e}</Text>
          </View>
        ))}
      </View>
      {example.length > 0 && (
        <View style={{ marginTop: S.lg }}>
          <Label>Example: EGP 40,000 income</Label>
          {example.map((s) => (
            <Pressable key={s.walletId} style={{ flexDirection: 'row', paddingVertical: 4 }}>
              <Text style={[T.sub, { flex: 1 }]}>{L.wallet.get(s.walletId)?.name}</Text>
              <Text style={[T.sub, { color: C.text }]}>{formatAmount(s.amount)}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </Form>
  );
}
