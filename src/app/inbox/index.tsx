import { router, Stack } from 'expo-router';
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { smsAvailable } from '../../../modules/sms-reader';
import { formatDate, formatTime, toISODate } from '../../domain/dates';
import { db } from '../../lib/db';
import { syncSms } from '../../lib/smsSync';
import { useData, useStore } from '../../lib/store';
import { draftOf, egpAmount, getSenders, inbox, suggestionFor } from '../../services/sms';
import { SMS_KIND_ICON, SMS_KIND_LABEL } from '../../ui/format';
import { Button, Empty, Money, Pad, Row, Section } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

export default function Inbox() {
  const [refreshing, setRefreshing] = useState(false);
  const { list, senders } = useData((d) => ({
    list: inbox(d).map((m) => ({ m, d: draftOf(m), rule: suggestionFor(d, draftOf(m).merchant) })),
    senders: getSenders(d),
  }));
  const refresh = async () => {
    setRefreshing(true);
    try {
      await syncSms(db);
      useStore.getState().bump();
    } finally {
      setRefreshing(false);
    }
  };
  const setup = list.length === 0 && (!smsAvailable || senders.length === 0);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 80 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.accent} colors={[C.accent]} />}>
      <Stack.Screen options={{ title: 'Bank messages', headerRight: () => <Text onPress={() => router.push('/sms-settings')} style={[T.body, { fontWeight: '700' }]}>Setup</Text> }} />
      {setup ? (
        <Empty
          icon="message-text-outline"
          title={smsAvailable ? 'Pick your bank' : 'Not available here'}
          subtitle={smsAvailable ? 'Choose which senders are your bank (Al Ahly) and MoneyBunny will turn their messages into transactions for you to confirm.' : 'Reading SMS works in the Android app.'}
          action={smsAvailable ? 'Set up' : undefined}
          onAction={() => router.push('/sms-settings')}
        />
      ) : list.length === 0 ? (
        <Empty icon="check-all" title="All caught up" subtitle="New bank messages show up here. Pull down to check now." />
      ) : (
        <Section style={{ marginTop: S.sm }}>
          {list.map(({ m, d, rule }) => {
            const out = d.direction < 0;
            const egp = egpAmount(d);
            return (
              <Row
                key={m.id}
                icon={SMS_KIND_ICON[d.kind]}
                iconColor={d.kind === 'statement' ? C.warning : out ? C.accent : d.direction > 0 ? C.positive : C.muted}
                title={rule?.title ?? d.merchant ?? SMS_KIND_LABEL[d.kind]}
                subtitle={`${formatDate(toISODate(m.receivedAt))} · ${formatTime(m.receivedAt)} · ${rule?.source === 'learned' ? 'Remembered' : SMS_KIND_LABEL[d.kind]}`}
                right={egp != null ? <Money value={out ? -egp : egp} sign={d.direction > 0} hideCurrency color={d.direction > 0 ? C.positive : C.text} /> : undefined}
                rightSub={d.currency && d.currency !== 'EGP' && d.amount != null ? `${d.currency} ${(d.amount / 100).toFixed(2)}` : d.confidence < 0.6 ? 'Unsure' : undefined}
                onPress={() => router.push(`/inbox/${m.id}`)}
              />
            );
          })}
        </Section>
      )}
      {!setup && smsAvailable && (
        <Pad style={{ marginTop: S.xl }}>
          <Button kind="secondary" icon="refresh" title="Check for new messages" onPress={refresh} />
          <View style={{ height: S.sm }} />
          <Text style={[T.caption, { textAlign: 'center' }]}>Reading from {senders.join(', ')}</Text>
        </Pad>
      )}
    </ScrollView>
  );
}
