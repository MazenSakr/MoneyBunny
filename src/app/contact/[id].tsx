import { router, Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { formatDate, toISODate } from '../../domain/dates';
import { useData } from '../../lib/store';
import { activity, contactLoans, lookups } from '../../services/queries';
import { EntryRow } from '../../ui/EntryRow';
import { Button, Money, Pad, Row, Screen, Section } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

export default function ContactScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const contactId = Number(id);
  const { L, loans, items } = useData((db) => ({ L: lookups(db), loans: contactLoans(db, contactId), items: activity(db, { contactId }) }), [contactId]);
  const c = L.contact.get(contactId);
  if (!c) return null;
  const open = loans.filter((l) => !l.loan.closedAt);
  const theyOwe = open.filter((l) => l.loan.direction === 'lent').reduce((s, l) => s + l.outstanding, 0);
  const iOwe = open.filter((l) => l.loan.direction === 'owed').reduce((s, l) => s + l.outstanding, 0);
  return (
    <Screen>
      <Stack.Screen options={{ title: '' }} />
      <View style={{ paddingHorizontal: S.lg, gap: S.sm }}>
        <Text style={T.h1}>{c.name}</Text>
        {theyOwe > 0 && (
          <>
            <Text style={T.label}>Owes you</Text>
            <Money value={theyOwe} size="hero" color={C.positive} />
          </>
        )}
        {iOwe > 0 && (
          <>
            <Text style={T.label}>You owe</Text>
            <Money value={iOwe} size={theyOwe ? 'xl' : 'hero'} color={C.negative} />
          </>
        )}
        {!theyOwe && !iOwe && <Text style={T.sub}>All settled</Text>}
      </View>
      {open.length > 0 && (
        <Section title="Open">
          {open.map((l) => (
            <Row
              key={l.loan.id}
              icon={l.loan.direction === 'lent' ? 'hand-coin-outline' : 'account-arrow-left-outline'}
              iconColor={l.loan.direction === 'lent' ? C.positive : C.negative}
              title={l.title ?? (l.loan.direction === 'lent' ? 'Lent' : 'Owed')}
              subtitle={`${formatDate(toISODate(l.loan.createdAt))}${l.loan.dueDate ? ` · due ${formatDate(l.loan.dueDate)}` : ''}${l.original !== l.outstanding ? ` · of ${Math.round(l.original / 100).toLocaleString('en-US')}` : ''}`}
              right={<Money value={l.outstanding} hideCurrency />}
              chevron
              onPress={() => router.push(`/loan/${l.loan.id}`)}
            />
          ))}
        </Section>
      )}
      <Pad style={{ marginTop: S.xl, flexDirection: 'row', gap: S.sm }}>
        <Button small icon="hand-coin-outline" title="Lend" onPress={() => router.push(`/new/loan?mode=lend&contact=${encodeURIComponent(c.name)}`)} />
        <Button small kind="secondary" icon="cash-plus" title="Borrow" onPress={() => router.push(`/new/loan?mode=borrow&contact=${encodeURIComponent(c.name)}`)} />
      </Pad>
      <Section title="History">
        {items.map((it) => (
          <EntryRow key={it.entry.id} item={it} L={L} />
        ))}
      </Section>
    </Screen>
  );
}
