import { Stack, useLocalSearchParams } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { parseAmount } from '../../domain/money';
import { act } from '../../lib/store';
import { startRecurringFromSms } from '../../services/sms';
import { AmountInput, Field, Form } from '../../ui/kit';
import { IncomeDestination } from '../../ui/IncomeDestination';
import { AccountPicker, ModeToggle, useLookups } from '../../ui/pickers';
import { SplitPreview } from '../../ui/SplitPreview';
import { S, T } from '../../ui/theme';

/** "Make it a recurring income" from a bank message (e.g. social insurance on the 1st). */
export default function RecurringFromSms() {
  const p = useLocalSearchParams<{ sms: string; amount?: string; title?: string; accountId?: string }>();
  const L = useLookups();
  const [amount, setAmount] = useState(p.amount ?? '');
  const [name, setName] = useState(p.title ?? '');
  const [accountId, setAccountId] = useState<number | null>(p.accountId ? Number(p.accountId) : L.activeAccounts.find((a) => a.type === 'bank')?.id ?? null);
  const [directWallet, setDirectWallet] = useState<number | null>(null);
  const [mode, setMode] = useState<'auto' | 'confirm'>('confirm');
  const value = parseAmount(amount) ?? 0;

  const save = () => {
    if (!value || !accountId || !name.trim() || directWallet === 0) return;
    const ok = act((d) => startRecurringFromSms(d, Number(p.sms), { name: name.trim(), amount: value, accountId, walletId: directWallet || null, mode }));
    if (ok) closeScreen();
  };

  return (
    <Form onSave={save} saveLabel="Make it monthly" saveDisabled={!value || !accountId || !name.trim() || directWallet === 0}>
      <Stack.Screen options={{ title: 'Recurring income' }} />
      <AmountInput value={amount} onChange={setAmount} label="Expected each month" />
      <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Social insurance" />
      <AccountPicker value={accountId} onChange={setAccountId} label="Arrives in" />
      <IncomeDestination walletId={directWallet} onChange={setDirectWallet} />
      {directWallet !== 0 && <SplitPreview amount={value} walletId={directWallet || null} />}
      <ModeToggle value={mode} onChange={setMode} />
      <Text style={[T.caption, { marginTop: -S.sm }]}>
        This payment is logged as the first one. Future payments from the same sender are matched to it automatically.
      </Text>
    </Form>
  );
}
