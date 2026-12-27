import { Stack, useLocalSearchParams } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { allocateProportional } from '../../domain/allocate';
import { today } from '../../domain/dates';
import { parseAmount } from '../../domain/money';
import { actSpend, useData } from '../../lib/store';
import { atFor } from '../../lib/when';
import { activeWalletIds, AppError, walletBuckets } from '../../services/core';
import { borrowCash, getOrCreateContact, lend } from '../../services/loans';
import { lendFromSms } from '../../services/sms';
import { AmountInput, DateField, Field, Form, Label, Money, Segmented, SwitchRow } from '../../ui/kit';
import { AccountPicker, ContactInput, useLookups, WalletPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

export default function LoanForm() {
  const p = useLocalSearchParams<{ mode?: 'lend' | 'borrow'; contact?: string; sms?: string; amount?: string; date?: string; at?: string; accountId?: string }>();
  const smsId = p.sms ? Number(p.sms) : null;
  const L = useLookups();
  const [mode, setMode] = useState<'lend' | 'borrow'>(smsId ? 'lend' : (p.mode ?? 'lend'));
  const [amount, setAmount] = useState(p.amount ?? '');
  const [contact, setContact] = useState(p.contact ?? '');
  const [accountId, setAccountId] = useState<number | null>(p.accountId ? Number(p.accountId) : (L.activeAccounts[0]?.id ?? null));
  const [walletId, setWalletId] = useState<number | null>(null);
  const [date, setDate] = useState(p.date ?? today());
  const [hasDue, setHasDue] = useState(false);
  const [due, setDue] = useState(today());
  const [existing, setExisting] = useState(false);
  const [note, setNote] = useState('');
  const value = parseAmount(amount) ?? 0;

  const preview = useData(
    (d) => {
      const b = walletBuckets(d);
      const ids = activeWalletIds(d);
      const parts = allocateProportional(value, ids.map((id) => Math.max(0, b.get(id)?.liquid ?? 0)));
      return ids.map((id, i) => ({ id, amount: parts[i] })).filter((x) => x.amount > 0);
    },
    [value],
  );

  const save = () => {
    if (!value || !contact.trim()) return;
    actSpend((d, allowOverspend) => {
      const contactId = getOrCreateContact(d, contact);
      if (smsId) {
        if (!accountId) throw new AppError('Pick the account the money left from.');
        const at = p.at && date === p.date ? Number(p.at) : atFor(date);
        return lendFromSms(d, smsId, { contactId, amount: value, accountId, at, dueDate: hasDue ? due : null, note: note.trim() || null });
      }
      if (mode === 'lend')
        return lend(d, { contactId, amount: value, accountId, at: atFor(date), dueDate: hasDue ? due : null, note: note.trim() || null, existing, allowOverspend });
      if (!walletId || !accountId) throw new AppError('Pick a wallet and account.');
      return borrowCash(d, { contactId, walletId, accountId, amount: value, at: atFor(date), dueDate: hasDue ? due : null, note: note.trim() || null });
    }, () => closeScreen());
  };

  return (
    <Form onSave={save} saveLabel={mode === 'lend' ? 'Lend' : 'Borrow'} saveDisabled={!value || !contact.trim() || (mode === 'borrow' && !walletId)}>
      <Stack.Screen options={{ title: mode === 'lend' ? 'Lend money' : 'Borrow cash' }} />
      {smsId == null && <Segmented options={[{ key: 'lend', label: 'I lent' }, { key: 'borrow', label: 'I borrowed' }]} value={mode} onChange={setMode} />}
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      <ContactInput value={contact} onChange={setContact} label={mode === 'lend' ? 'Lent to' : 'Borrowed from'} />
      {mode === 'lend' ? (
        <>
          {smsId != null ? (
            <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>From a bank message. Next time this name sends you money, the app will suggest it's them paying you back.</Text>
          ) : (
            <SwitchRow title="Lent before I started using the app" subtitle="Records the loan without moving cash now" value={existing} onChange={setExisting} />
          )}
          {!existing && <AccountPicker value={accountId} onChange={setAccountId} label="Money left from" />}
          {preview.length > 0 && (
            <View style={{ marginBottom: S.lg }}>
              <Label>Taken from each wallet</Label>
              {preview.map((x) => (
                <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingVertical: 4 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: L.wallet.get(x.id)?.color }} />
                  <Text style={[T.body, { flex: 1, color: C.muted }]}>{L.wallet.get(x.id)?.name}</Text>
                  <Money value={x.amount} size="sm" color={C.text} />
                </View>
              ))}
              <Text style={[T.caption, { marginTop: S.sm }]}>Proportional to each wallet's liquid cash. It comes back the same way when repaid.</Text>
            </View>
          )}
        </>
      ) : (
        <>
          <WalletPicker value={walletId} onChange={setWalletId} label="Into wallet" />
          <AccountPicker value={accountId} onChange={setAccountId} label="Received in" />
        </>
      )}
      <DateField label="When" value={date} onChange={setDate} />
      <SwitchRow title="Has a due date" value={hasDue} onChange={setHasDue} />
      {hasDue && <DateField label="Due" value={due} onChange={setDue} min={today()} />}
      <Field label="Note" value={note} onChangeText={setNote} placeholder="What was it for?" />
    </Form>
  );
}
