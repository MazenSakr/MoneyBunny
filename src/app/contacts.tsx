import { router, Stack } from 'expo-router';
import React from 'react';
import { Text } from 'react-native';
import { useData } from '../lib/store';
import { contactsSummary } from '../services/queries';
import { Button, Empty, Money, Pad, Row, Screen, Section } from '../ui/kit';
import { C, S, T } from '../ui/theme';

export default function Contacts() {
  const list = useData(contactsSummary);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'People & loans' }} />
      {list.length === 0 && <Empty icon="account-multiple-outline" title="No one yet" subtitle="People appear here when you lend, borrow or someone pays for you." />}
      <Section style={{ marginTop: S.sm }}>
        {list.map((p) => (
          <Row
            key={p.contact.id}
            icon="account"
            title={p.contact.name}
            subtitle={p.open ? `${p.open} open` : 'All settled'}
            right={
              p.theyOwe > 0 ? (
                <Money value={p.theyOwe} hideCurrency color={C.positive} />
              ) : p.iOwe > 0 ? (
                <Money value={-p.iOwe} hideCurrency color={C.negative} />
              ) : (
                <Text style={T.sub}>—</Text>
              )
            }
            rightSub={p.theyOwe > 0 ? 'owes you' : p.iOwe > 0 ? 'you owe' : undefined}
            onPress={() => router.push(`/contact/${p.contact.id}`)}
          />
        ))}
      </Section>
      <Pad style={{ marginTop: S.xl, gap: S.sm }}>
        <Button icon="hand-coin-outline" title="Lend money" onPress={() => router.push('/new/loan?mode=lend')} />
        <Button kind="secondary" icon="account-arrow-left-outline" title="Someone paid for me" onPress={() => router.push('/new/expense?paidBy=1')} />
      </Pad>
    </Screen>
  );
}
