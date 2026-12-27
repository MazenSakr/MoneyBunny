import { router } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useData } from '../../lib/store';
import { homeSummary } from '../../services/queries';
import { Divider, Money, Row, Screen, Section } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

export default function Wallets() {
  const insets = useSafeAreaInsets();
  const s = useData(homeSummary);
  const t = s.totals;
  return (
    <Screen>
      <View style={{ paddingTop: insets.top + S.md, paddingHorizontal: S.lg }}>
        <Text style={T.h1}>Wallets</Text>
        <Text style={[T.sub, { marginTop: 4 }]}>Every pound has a job. Tap a wallet for its breakdown.</Text>
      </View>
      <Section>
        {s.wallets.map(({ wallet: w, spendable, total, buckets: b }) => {
          const extras = [
            b.pending ? `${fmt(b.pending)} pending` : null,
            b.lent ? `${fmt(b.lent)} lent` : null,
            b.soft_invested + b.hard_invested ? `${fmt(b.soft_invested + b.hard_invested)} invested` : null,
            b.owed_internal ? `owes ${fmt(-b.owed_internal)} to wallets` : null,
            b.owed ? `owes ${fmt(-b.owed)}` : null,
          ].filter(Boolean);
          return (
            <Row
              key={w.id}
              icon={w.icon}
              iconColor={w.color}
              title={w.name}
              subtitle={extras.length ? extras.join(' · ') : 'All liquid'}
              right={<Money value={spendable} color={spendable < 0 ? C.negative : C.text} hideCurrency />}
              rightSub={total !== spendable ? `total ${fmt(total)}` : undefined}
              onPress={() => router.push(`/wallet/${w.id}`)}
            />
          );
        })}
        <Row icon="plus" title="New wallet" onPress={() => router.push('/wallet/edit')} />
      </Section>
      <Section title="Across all wallets">
        <Line k="Liquid" v={t.liquid} />
        <Line k="Expected income" v={t.pending} />
        <Line k="Lent out" v={t.lent} />
        <Line k="Soft invested" v={t.soft_invested} />
        <Line k="Hard invested" v={t.hard_invested} />
        <Line k="You owe people" v={t.owed} />
        <Divider inset={S.lg} />
        <Row title="Distribution plan" subtitle="How income is split between wallets" icon="chart-donut" chevron onPress={() => router.push('/plan')} />
      </Section>
    </Screen>
  );
}

const fmt = (p: number) => Math.round(p / 100).toLocaleString('en-US');

function Line({ k, v }: { k: string; v: number }) {
  if (!v) return null;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: S.lg, paddingVertical: 8 }}>
      <Text style={[T.body, { color: C.muted }]}>{k}</Text>
      <Money value={v} />
    </View>
  );
}
