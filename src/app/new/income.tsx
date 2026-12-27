import { eq } from 'drizzle-orm';
import { closeScreen } from '../../lib/nav';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { entries } from '../../db/schema';
import { today } from '../../domain/dates';
import { parseAmount, toInputString } from '../../domain/money';
import { db } from '../../lib/db';
import { act } from '../../lib/store';
import { atFor } from '../../lib/when';
import { addIncome, replaceEntry } from '../../services/ops';
import { catchUpNewSchedule, createSchedule } from '../../services/scheduling';
import { markLogged } from '../../services/sms';
import { AmountInput, Button, DateField, Field, Form, Segmented } from '../../ui/kit';
import { AccountPicker, useLookups } from '../../ui/pickers';
import { SplitPreview } from '../../ui/SplitPreview';
import { IncomeDestination } from '../../ui/IncomeDestination';
import { S, T } from '../../ui/theme';

export default function IncomeForm() {
  const p = useLocalSearchParams<{ edit?: string; sms?: string; at?: string; amount?: string; title?: string; date?: string; accountId?: string }>();
  const smsId = p.sms ? Number(p.sms) : null;
  // When logged from a bank message, keep the time the bank sent it.
  const whenFor = (d: string) => (p.at && d === p.date ? Number(p.at) : atFor(d));
  const editing = p.edit ? db.select().from(entries).where(eq(entries.id, Number(p.edit))).get() : undefined;
  const L = useLookups();
  const [mode, setMode] = useState<'now' | 'later'>('now');
  const [amount, setAmount] = useState(editing ? toInputString(editing.amount) : p.amount ?? '');
  const [title, setTitle] = useState(editing?.title ?? p.title ?? '');
  const [accountId, setAccountId] = useState<number | null>(editing?.accountId ?? (p.accountId ? Number(p.accountId) : null) ?? L.activeAccounts.find((a) => a.type === 'bank')?.id ?? null);
  const [date, setDate] = useState(editing?.occurredOn ?? p.date ?? today());
  const [note, setNote] = useState(editing?.note ?? '');
  // null = split by plan; 0 = 'one wallet' chosen but not picked yet; id = that wallet.
  const [directWallet, setDirectWallet] = useState<number | null>(editing?.walletId ?? null);
  const value = parseAmount(amount) ?? 0;

  const save = () => {
    if (!value || !accountId || directWallet === 0) return;
    const walletId = directWallet || null;
    const ok = act((d) => {
      if (mode === 'later' && !editing) {
        const id = createSchedule(d, { kind: 'income', name: title.trim() || 'Expected income', amount: value, rule: { freq: 'once' }, startDate: date, mode: 'confirm', accountId, walletId, note: note.trim() || null });
        catchUpNewSchedule(d, id, 'normal'); // due today or earlier → expected money shows up now
        return id;
      }
      const post = (t: typeof d, replacesEntryId: number | null) =>
        addIncome(t, { amount: value, accountId, at: editing && date === editing.occurredOn ? editing.occurredAt : whenFor(date), title: title.trim() || null, note: note.trim() || null, replacesEntryId, smsId, walletId });
      if (editing) return replaceEntry(d, editing.id, post);
      const id = post(d, null);
      if (smsId) markLogged(d, smsId, id, { accountId });
      return id;
    });
    if (ok) closeScreen();
  };

  return (
    <Form onSave={save} saveLabel={editing ? 'Save changes' : mode === 'now' ? 'Add income' : 'Expect it'} saveDisabled={!value || !accountId || directWallet === 0}>
      <Stack.Screen options={{ title: editing ? 'Edit income' : 'Income' }} />
      {!editing && !smsId && <Segmented options={[{ key: 'now', label: 'Received' }, { key: 'later', label: 'Expected on a date' }]} value={mode} onChange={setMode} />}
      <AmountInput value={amount} onChange={setAmount} autoFocus={!editing} />
      <Field label="From" value={title} onChangeText={setTitle} placeholder="e.g. Salary, Freelance, Gift" />
      <AccountPicker value={accountId} onChange={setAccountId} label={mode === 'now' ? 'Received in' : 'Will arrive in'} />
      <DateField label={mode === 'now' ? 'When' : 'Expected on'} value={date} onChange={setDate} />
      {mode === 'later' && (
        <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>On that date it becomes virtual cash in your wallets until you confirm it arrived. You can edit the amount when you confirm.</Text>
      )}
      <IncomeDestination walletId={directWallet} onChange={setDirectWallet} />
      {directWallet !== 0 && <SplitPreview amount={value} walletId={directWallet || null} />}
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" multiline />
      {!editing && !smsId && <Button kind="ghost" icon="repeat" title="Make it recurring instead" onPress={() => router.replace('/new/schedule?kind=income')} />}
    </Form>
  );
}
