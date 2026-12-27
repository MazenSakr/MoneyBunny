import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { addMonthKey, daysInMonth, formatMonth, monthKey, today } from '../domain/dates';
import { useData } from '../lib/store';
import { lookups, monthReport } from '../services/queries';
import { Bar, Empty, Icon, Money, Pad, Row, Screen, Section } from '../ui/kit';
import { C, S, T } from '../ui/theme';

export default function Report() {
  const p = useLocalSearchParams<{ month?: string }>();
  const [key, setKey] = useState(p.month ?? monthKey(today()));
  const { r, L } = useData((db) => ({ r: monthReport(db, key), L: lookups(db) }), [key]);
  const [y, m] = key.split('-').map(Number);
  const days = daysInMonth(y, m);
  const maxDay = Math.max(1, ...r.byDay.values());
  const maxW = r.byWallet[0]?.[1] ?? 0;
  const maxC = r.byCategory[0]?.[1] ?? 0;
  const isCurrent = key >= monthKey(today());
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Monthly report' }} />
      <Pad style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => setKey(addMonthKey(key, -1))} hitSlop={12}>
          <Icon name="chevron-left" size={28} />
        </Pressable>
        <Text style={T.h2}>{formatMonth(key)}</Text>
        <Pressable onPress={() => !isCurrent && setKey(addMonthKey(key, 1))} hitSlop={12} style={{ opacity: isCurrent ? 0.3 : 1 }}>
          <Icon name="chevron-right" size={28} />
        </Pressable>
      </Pad>
      <Pad style={{ marginTop: S.lg, flexDirection: 'row', justifyContent: 'space-between' }}>
        <View>
          <Text style={T.label}>In</Text>
          <Money value={r.income} size="lg" color={C.positive} />
        </View>
        <View>
          <Text style={T.label}>Spent</Text>
          <Money value={r.spent} size="lg" />
        </View>
        <View>
          <Text style={T.label}>Net</Text>
          <Money value={r.net} size="lg" color={r.net >= 0 ? C.positive : C.negative} />
        </View>
      </Pad>
      <Pad style={{ marginTop: S.xl }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 80, gap: 2 }}>
          {Array.from({ length: days }, (_, i) => {
            const d = `${key}-${String(i + 1).padStart(2, '0')}`;
            const v = r.byDay.get(d) ?? 0;
            return <View key={d} style={{ flex: 1, height: Math.max(2, (v / maxDay) * 80), backgroundColor: v ? C.accent : C.surface2, borderRadius: 2 }} />;
          })}
        </View>
        <Text style={[T.caption, { marginTop: S.sm }]}>
          Daily spending · {r.count} expenses{r.historical ? ` · includes ${r.historical} from your imported bank history` : ''}
        </Text>
      </Pad>
      {r.spent === 0 && r.income === 0 ? (
        <Empty icon="chart-bar" title="Nothing this month" />
      ) : (
        <>
          <Section title="By wallet">
            {r.byWallet.map(([wid, v]) => {
              const w = L.wallet.get(wid);
              return <Row key={wid} icon={w?.icon} iconColor={w?.color} title={w?.name ?? ''} subtitle={<View style={{ marginTop: 6 }}><Bar value={v} max={maxW} color={w?.color} /></View>} right={<Money value={v} hideCurrency />} />;
            })}
          </Section>
          <Section title="By category">
            {r.byCategory.map(([cid, v]) => {
              const c = cid ? L.category.get(cid) : null;
              return <Row key={String(cid)} icon={c?.icon ?? 'help-circle-outline'} title={c?.name ?? 'Uncategorized'} subtitle={<View style={{ marginTop: 6 }}><Bar value={v} max={maxC} /></View>} right={<Money value={v} hideCurrency />} />;
            })}
          </Section>
        </>
      )}
    </Screen>
  );
}
