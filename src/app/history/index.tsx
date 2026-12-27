import { router, Stack } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { formatMonth } from '../../domain/dates';
import { useData } from '../../lib/store';
import { historyByMonth, historyMerchants, historyRange } from '../../services/history';
import { lookups } from '../../services/queries';
import { qs } from '../../ui/format';
import { Bar, Button, Empty, Money, Pad, Row, Screen, Section, Segmented } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

const fmt = (p: number) => Math.round(p / 100).toLocaleString('en-US');

export default function History() {
  const [tab, setTab] = useState<'label' | 'all'>('label');
  const { range, months, todo, all, L } = useData((db) => ({
    range: historyRange(db),
    months: historyByMonth(db),
    todo: historyMerchants(db, { uncategorizedOnly: true }),
    all: historyMerchants(db),
    L: lookups(db),
  }));
  if (!range.count)
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Spending history' }} />
        <Empty
          icon="history"
          title="No history yet"
          subtitle="Import your bank messages from before you started MoneyBunny to see where your money went."
          action="Import bank history"
          onAction={() => router.push('/sms-settings')}
        />
      </Screen>
    );

  const spent = months.reduce((s, m) => s + m.spent, 0);
  const cash = months.reduce((s, m) => s + m.cash, 0);
  const income = months.reduce((s, m) => s + m.income, 0);
  const maxMonth = Math.max(1, ...months.map((m) => m.spent));
  const spendTotal = all.filter((m) => m.kind === 'expense').reduce((s, m) => s + m.total, 0);
  const labeledShare = spendTotal > 0 ? 1 - todo.reduce((s, m) => s + m.total, 0) / spendTotal : 1;
  const list = tab === 'label' ? todo : all;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Spending history' }} />
      <Pad>
        <Text style={T.label}>Before MoneyBunny</Text>
        <Text style={T.sub}>
          {range.from && formatMonth(range.from.slice(0, 7))} – {range.to && formatMonth(range.to.slice(0, 7))} · {range.count} transactions from your bank messages
        </Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: S.lg }}>
          <View>
            <Text style={T.caption}>SPENT</Text>
            <Money value={spent} size="lg" />
          </View>
          <View>
            <Text style={T.caption}>CASH OUT</Text>
            <Money value={cash} size="lg" />
          </View>
          <View>
            <Text style={T.caption}>MONEY IN</Text>
            <Money value={income} size="lg" color={C.positive} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 90, gap: 2, marginTop: S.xl }}>
          {months.map((m) => (
            <Pressable key={m.month} onPress={() => router.push(`/report${qs({ month: m.month })}` as never)} style={{ flex: 1, height: Math.max(3, (m.spent / maxMonth) * 90), backgroundColor: C.accent, borderRadius: 2 }} />
          ))}
        </View>
        <Text style={[T.caption, { marginTop: S.sm }]}>Monthly spending. Tap a bar for that month's report. These never change your balances.</Text>
      </Pad>

      <Section title="Labels">
        <Pad style={{ gap: S.sm }}>
          <Text style={T.sub}>
            {Math.round(labeledShare * 100)}% of past spending has a category. Label a merchant once and all its past transactions, and its future bank messages, follow.
          </Text>
          <Bar value={labeledShare} max={1} height={5} />
          <View style={{ height: S.sm }} />
          <Segmented options={[{ key: 'label', label: `To label (${todo.length})` }, { key: 'all', label: `All (${all.length})` }]} value={tab} onChange={setTab} />
        </Pad>
        {list.length === 0 && <Empty icon="check-all" title="Everything has a label" />}
        {list.slice(0, 150).map((m) => {
          const cat = m.categoryId ? L.category.get(m.categoryId) : null;
          const w = m.walletId ? L.wallet.get(m.walletId) : null;
          const sub =
            m.kind === 'move' ? 'Your own account' : m.kind === 'income' ? 'Money in' : [cat?.name ?? 'No category', w?.name].filter(Boolean).join(' · ');
          return (
            <Row
              key={`${m.kind}-${m.key}`}
              icon={m.kind === 'move' ? 'bank-transfer' : m.kind === 'income' ? 'arrow-down' : cat?.icon ?? 'help-circle-outline'}
              iconColor={w?.color ?? (m.kind === 'income' ? C.positive : cat ? C.muted : C.warning)}
              title={m.label}
              subtitle={`${m.count}× · ${sub}`}
              right={<Money value={m.total} hideCurrency color={m.kind === 'income' ? C.positive : C.text} />}
              onPress={() => router.push(`/history/label${qs({ key: m.key, dir: m.kind === 'income' ? 'in' : 'out' })}` as never)}
            />
          );
        })}
      </Section>
      <Pad style={{ marginTop: S.xl }}>
        <Button kind="ghost" icon="database-import-outline" title="Import more history" onPress={() => router.push('/sms-settings')} />
        <Text style={[T.caption, { textAlign: 'center' }]}>EGP {fmt(spent)} spent across {months.length} months</Text>
      </Pad>
    </Screen>
  );
}
