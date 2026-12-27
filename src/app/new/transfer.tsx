import { Stack, useLocalSearchParams } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { today } from '../../domain/dates';
import { formatAmount, parseAmount } from '../../domain/money';
import { act, useData } from '../../lib/store';
import { atFor } from '../../lib/when';
import { walletBuckets } from '../../services/core';
import { transferAccount, transferWallet } from '../../services/ops';
import { lookups } from '../../services/queries';
import { db } from '../../lib/db';
import { AmountInput, DateField, Field, Form, Segmented } from '../../ui/kit';
import { AccountPicker, WalletPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

export default function TransferForm() {
  const p = useLocalSearchParams<{ mode?: 'wallets' | 'accounts'; from?: string; to?: string; amount?: string }>();
  const [mode, setMode] = useState<'wallets' | 'accounts'>(p.mode ?? 'wallets');
  const [amount, setAmount] = useState(p.amount ?? '');
  // Paying a card from its screen: default the source to the bank.
  const [from, setFrom] = useState<number | null>(() =>
    p.from ? Number(p.from) : p.to && p.mode === 'accounts' ? lookups(db).activeAccounts.find((a) => a.type === 'bank')?.id ?? null : null,
  );
  const [to, setTo] = useState<number | null>(p.to ? Number(p.to) : null);
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const value = parseAmount(amount) ?? 0;
  const liquid = useData((d) => (mode === 'wallets' && from ? walletBuckets(d).get(from)?.liquid ?? 0 : null), [mode, from]);

  const save = () => {
    if (!value || !from || !to) return;
    const ok = act((d) =>
      mode === 'wallets'
        ? transferWallet(d, { fromWalletId: from, toWalletId: to, amount: value, at: atFor(date), note: note.trim() || null })
        : transferAccount(d, { fromAccountId: from, toAccountId: to, amount: value, at: atFor(date), note: note.trim() || null }),
    );
    if (ok) closeScreen();
  };

  return (
    <Form onSave={save} saveLabel="Transfer" saveDisabled={!value || !from || !to}>
      <Stack.Screen options={{ title: 'Transfer' }} />
      <Segmented
        options={[{ key: 'wallets', label: 'Between wallets' }, { key: 'accounts', label: 'Between accounts' }]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setFrom(null);
          setTo(null);
        }}
      />
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      {mode === 'wallets' ? (
        <>
          <WalletPicker label="From wallet" value={from} onChange={setFrom} />
          {liquid != null && <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>EGP {formatAmount(liquid)} liquid available</Text>}
          <WalletPicker label="To wallet" value={to} onChange={setTo} exclude={from} />
        </>
      ) : (
        <>
          <AccountPicker label="From account" value={from} onChange={setFrom} />
          <AccountPicker label="To account" value={to} onChange={setTo} exclude={from} />
          <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg, color: C.muted }]}>Moves money between places (ATM withdrawal, Al Ahly → Thndr). Wallet balances don't change.</Text>
        </>
      )}
      <DateField label="When" value={date} onChange={setDate} />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" />
    </Form>
  );
}
