import { router, Stack } from 'expo-router';
import React, { useState } from 'react';
import { accounts } from '../db/schema';
import { act, useData } from '../lib/store';
import { AppError, now } from '../services/core';
import { accountsSummary } from '../services/queries';
import { ACCOUNT_TYPE_LABEL } from '../ui/format';
import { Button, ChipSelect, Field, Label, Money, Pad, Row, Screen, Section } from '../ui/kit';
import { C, S } from '../ui/theme';

const TYPES = Object.keys(ACCOUNT_TYPE_LABEL) as (keyof typeof ACCOUNT_TYPE_LABEL)[];
const ICON = { bank: 'bank', brokerage: 'chart-line', cash: 'cash', credit_card: 'credit-card-outline', other: 'safe' } as const;

export default function Accounts() {
  const list = useData(accountsSummary);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<keyof typeof ACCOUNT_TYPE_LABEL>('bank');
  const add = () => {
    const ok = act((d) => {
      if (!name.trim()) throw new AppError('Enter a name.');
      return d.insert(accounts).values({ name: name.trim(), type, icon: ICON[type], sort: list.length, createdAt: now() }).run();
    });
    if (ok) {
      setAdding(false);
      setName('');
    }
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Accounts' }} />
      <Section style={{ marginTop: S.sm }}>
        {list.map(({ account: a, balance }) => (
          <Row key={a.id} icon={a.icon ?? 'bank'} title={a.name} subtitle={ACCOUNT_TYPE_LABEL[a.type]} right={<Money value={balance} color={balance < 0 ? C.negative : C.text} hideCurrency />} chevron onPress={() => router.push(`/account/${a.id}`)} />
        ))}
      </Section>
      <Pad style={{ marginTop: S.xl }}>
        {adding ? (
          <>
            <Field label="Name" value={name} onChangeText={setName} autoFocus placeholder="e.g. CIB, Wallet, InstaPay" />
            <Label>Type</Label>
            <ChipSelect options={TYPES.map((t) => ({ key: t, label: ACCOUNT_TYPE_LABEL[t], icon: ICON[t] }))} value={type} onChange={(k) => k && setType(k)} />
            <Button title="Add account" onPress={add} style={{ marginTop: S.lg }} />
          </>
        ) : (
          <Button kind="secondary" icon="plus" title="New account" onPress={() => setAdding(true)} />
        )}
      </Pad>
    </Screen>
  );
}
