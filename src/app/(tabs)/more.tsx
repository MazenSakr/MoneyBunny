import { router } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useData } from '../../lib/store';
import { accountsSummary, contactsSummary, investmentsSummary } from '../../services/queries';
import { Divider, Money, Row, Screen, Section } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

export default function More() {
  const insets = useSafeAreaInsets();
  const { accounts, people, inv } = useData((db) => ({ accounts: accountsSummary(db), people: contactsSummary(db), inv: investmentsSummary(db) }));
  const owedToMe = people.reduce((s, p) => s + p.theyOwe, 0);
  const iOwe = people.reduce((s, p) => s + p.iOwe, 0);
  const invested = inv.filter((i) => !i.investment.closedAt).reduce((s, i) => s + i.value, 0);
  return (
    <Screen>
      <View style={{ paddingTop: insets.top + S.md, paddingHorizontal: S.lg }}>
        <Text style={T.h1}>More</Text>
      </View>
      <Section title="Accounts" action="Manage" onAction={() => router.push('/accounts')}>
        {accounts.map(({ account: a, balance }) => (
          <Row key={a.id} icon={a.icon ?? 'bank'} title={a.name} right={<Money value={balance} color={balance < 0 ? C.negative : C.text} hideCurrency />} onPress={() => router.push(`/account/${a.id}`)} />
        ))}
      </Section>
      <Section title="Money tools">
        <Row icon="chart-line" iconColor={C.positive} title="Investments" subtitle="Soft funds and hard bonds" right={<Money value={invested} hideCurrency size="sm" />} chevron onPress={() => router.push('/investments')} />
        <Row
          icon="account-multiple-outline"
          iconColor="#58A6FF"
          title="People & loans"
          subtitle={owedToMe || iOwe ? `Owed to you ${fmt(owedToMe)} · You owe ${fmt(iOwe)}` : 'Lend, borrow and pay back'}
          chevron
          onPress={() => router.push('/contacts')}
        />
        <Row icon="message-text-outline" iconColor={C.accent} title="Bank messages" subtitle="Turn Al Ahly SMS into transactions" chevron onPress={() => router.push('/inbox')} />
        <Row icon="calendar-sync" iconColor={C.warning} title="Schedules" subtitle="Recurring income, bills, installments, card" chevron onPress={() => router.push('/schedules')} />
        <Row icon="chart-donut" iconColor={C.accent} title="Distribution plan" subtitle="How income is split" chevron onPress={() => router.push('/plan')} />
        <Row icon="history" iconColor="#58A6FF" title="Spending history" subtitle="Your bank history from before MoneyBunny" chevron onPress={() => router.push('/history')} />
        <Row icon="chart-bar" iconColor="#A371F7" title="Monthly report" subtitle="Where the money went" chevron onPress={() => router.push('/report')} />
        <Row icon="shape-outline" iconColor="#39C5CF" title="Categories" chevron onPress={() => router.push('/categories')} />
      </Section>
      <Section>
        <Divider inset={S.lg} />
        <Row icon="cog-outline" title="Settings & backup" chevron onPress={() => router.push('/settings')} />
      </Section>
    </Screen>
  );
}

const fmt = (p: number) => Math.round(p / 100).toLocaleString('en-US');
