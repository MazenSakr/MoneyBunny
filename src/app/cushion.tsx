import { router, Stack } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { formatDate, formatMonth, monthKey } from '../domain/dates';
import { useData } from '../lib/store';
import { cushion } from '../services/cushion';
import { lookups } from '../services/queries';
import { cushionVerdict } from '../ui/cushionText';
import { Divider, Icon, KV, Money, Pad, Row, Screen, Section } from '../ui/kit';
import { C, S, T } from '../ui/theme';

const ROLE_LABEL = { everyday: 'Everyday', essential: 'Essentials', reserve: 'Reserve' } as const;

export default function CushionScreen() {
  const { c, L } = useData((db) => ({ c: cushion(db), L: lookups(db) }));
  const v = cushionVerdict(c);
  const runway = c.runwayMonths;
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Safe to spend' }} />
      <Pad>
        <Text style={T.label}>Safe to spend</Text>
        <Money value={c.safeToSpend} size="hero" color={c.safeToSpend < 0 ? C.negative : C.text} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
          <Icon name={v.icon} size={18} color={v.color} />
          <Text style={[T.body, { color: v.color, flex: 1 }]}>{v.text}</Text>
        </View>
        <Text style={[T.sub, { marginTop: S.md }]}>
          What&apos;s left of your everyday money after everything you&apos;ll need to pay until the end of {formatMonth(monthKey(c.horizon))}, assuming no income arrives. Expected income you haven&apos;t confirmed, money lent out and locked bonds don&apos;t count.
        </Text>
      </Pad>

      <Section title="What you have">
        <KV k="Everyday money" v={c.everyday} hint="Everyday + essentials wallets" />
        <KV k="Reserve" v={c.reserve} hint="Reserve wallets + soft investments: only for emergencies" />
      </Section>

      <Section title="What you'll need">
        <KV k="Bills & installments" v={-c.scheduled} hint={`${c.scheduledCount} payment${c.scheduledCount === 1 ? '' : 's'} unpaid or due by ${formatDate(c.horizon)}`} />
        <KV k="Usual essential spending" v={-c.essentials} hint={`Your 3-month average is EGP ${Math.round(c.essentialsMonthly / 100).toLocaleString('en-US')}/month, for the rest of this month and next`} />
        <Divider inset={S.lg} />
        <KV k="Safe to spend" v={c.safeToSpend} color={c.safeToSpend < 0 ? C.negative : C.positive} />
        <KV k="Including reserve" v={c.spareWithReserve} color={c.spareWithReserve < 0 ? C.negative : C.text} />
      </Section>

      {c.monthlyFixed > 0 && (
      <Section title="Every month">
        <KV k="Recurring bills & installments" v={c.monthlyBills} hint="Your active schedules, averaged per month" />
        <KV k="Usual essential spending" v={c.essentialsMonthly} />
        <KV k="Fixed costs per month" v={c.monthlyFixed} />
      </Section>
      )}

      {runway != null && (
        <Section title="Runway">
          <Pad>
            <Text style={T.h2}>{runway >= 24 ? '2+ years' : `${runway.toFixed(1)} months`}</Text>
            <Text style={[T.sub, { marginTop: 4 }]}>How long all your money (reserve included) would cover your fixed costs with no income at all.</Text>
          </Pad>
        </Section>
      )}

      <Section title="Wallet roles">
        <Pad>
          <Text style={[T.caption, { marginBottom: S.sm }]}>Change a wallet&apos;s role in its settings. Essentials&apos; usual spending counts as a need.</Text>
        </Pad>
        {L.activeWallets.map((w) => (
          <Row key={w.id} icon={w.icon} iconColor={w.color} title={w.name} right={<Text style={T.sub}>{ROLE_LABEL[w.role]}</Text>} chevron onPress={() => router.push(`/wallet/edit?id=${w.id}`)} />
        ))}
      </Section>
      <Pad style={{ marginTop: S.lg }}>
        <Text style={T.caption}>The credit card statement isn&apos;t counted: card purchases already left your wallets when you made them.</Text>
      </Pad>
    </Screen>
  );
}
