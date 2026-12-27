import { router, Stack } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { bpToPercentString } from '../domain/money';
import { formatDate } from '../domain/dates';
import { PAYOUT_LABEL } from '../domain/investments';
import { useData } from '../lib/store';
import { investmentsSummary, lookups } from '../services/queries';
import { Button, Empty, Money, Pad, Row, Screen, Section } from '../ui/kit';
import { C, S, T } from '../ui/theme';

export default function Investments() {
  const { list, L } = useData((db) => ({ list: investmentsSummary(db), L: lookups(db) }));
  const open = list.filter((i) => !i.investment.closedAt);
  const soft = open.filter((i) => i.investment.kind === 'soft');
  const hard = open.filter((i) => i.investment.kind === 'hard');
  const closed = list.filter((i) => i.investment.closedAt);
  const softTotal = soft.reduce((s, i) => s + i.value, 0);
  const hardTotal = hard.reduce((s, i) => s + i.value, 0);
  const row = (i: (typeof list)[number]) => {
    const inv = i.investment;
    const w = L.wallet.get(inv.walletId);
    const gain = i.value - i.principal;
    return (
      <Row
        key={inv.id}
        icon={inv.kind === 'soft' ? 'water-outline' : 'lock-outline'}
        iconColor={w?.color}
        title={inv.name}
        subtitle={`${bpToPercentString(inv.rateBp)}% · ${w?.name}${inv.kind === 'hard' && inv.maturityDate ? ` · matures ${formatDate(inv.maturityDate)}` : ''}${inv.kind === 'hard' && inv.payoutEvery ? ` · ${PAYOUT_LABEL[inv.payoutEvery].toLowerCase()}` : ''}`}
        right={<Money value={inv.closedAt ? i.principal : i.value} hideCurrency color={inv.closedAt ? C.faint : C.text} />}
        rightSub={!inv.closedAt && gain !== 0 ? <Text style={[T.caption, { color: gain > 0 ? C.positive : C.negative }]}>{gain > 0 ? '+' : ''}{Math.round(gain / 100).toLocaleString('en-US')}</Text> : undefined}
        onPress={() => router.push(`/investment/${inv.id}`)}
      />
    );
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Investments' }} />
      <View style={{ paddingHorizontal: S.lg, flexDirection: 'row', gap: S.xl }}>
        <View>
          <Text style={T.label}>Soft · accessible</Text>
          <Money value={softTotal} size="lg" />
        </View>
        <View>
          <Text style={T.label}>Hard · locked</Text>
          <Money value={hardTotal} size="lg" />
        </View>
      </View>
      {open.length === 0 && <Empty icon="sprout-outline" title="No investments yet" subtitle="Soft funds stay accessible. Hard bonds are locked and pay interest on their own schedule." />}
      {soft.length > 0 && <Section title="Soft">{soft.map(row)}</Section>}
      {hard.length > 0 && <Section title="Bonds & certificates">{hard.map(row)}</Section>}
      <Pad style={{ marginTop: S.xl, gap: S.sm }}>
        <Button icon="plus" title="Soft investment" onPress={() => router.push('/new/invest?kind=soft')} />
        <Button kind="secondary" icon="lock-outline" title="Hard bond / certificate" onPress={() => router.push('/new/invest?kind=hard')} />
      </Pad>
      {closed.length > 0 && <Section title="Closed">{closed.map(row)}</Section>}
    </Screen>
  );
}
