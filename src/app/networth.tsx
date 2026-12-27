import { Stack } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { useData } from '../lib/store';
import { accountsSummary, homeSummary } from '../services/queries';
import { Divider, KV, Money, Screen, Section } from '../ui/kit';
import { C, S, T } from '../ui/theme';

export default function NetWorth() {
  const { s, accounts } = useData((db) => ({ s: homeSummary(db), accounts: accountsSummary(db) }));
  const t = s.totals;
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Net worth' }} />
      <View style={{ paddingHorizontal: S.lg }}>
        <Text style={T.label}>Net worth</Text>
        <Money value={s.netWorth} size="hero" />
      </View>
      <Section title="What it's made of">
        <KV k="Liquid cash" v={t.liquid} />
        <KV k="Expected income" v={t.pending} hint="Not received yet" />
        <KV k="Soft invested" v={t.soft_invested} />
        {s.unrealized !== 0 && <KV k="Estimated returns" v={s.unrealized} hint="Reinvested, not redeemed" color={C.positive} />}
        <KV k="Hard invested" v={t.hard_invested} />
        <KV k="Lent to people" v={t.lent} />
        <KV k="You owe people" v={t.owed} color={t.owed ? C.negative : undefined} />
        <Divider inset={S.lg} />
        <KV k="Accessible now" v={s.accessible} hint="Spendable + soft investments" />
      </Section>
      <Section title="Where the cash is">
        {accounts.map(({ account: a, balance }) => (
          <KV key={a.id} k={a.name} v={balance} color={balance < 0 ? C.negative : undefined} />
        ))}
      </Section>
    </Screen>
  );
}
