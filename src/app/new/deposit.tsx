import { eq } from 'drizzle-orm';
import { closeScreen } from '../../lib/nav';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { entries } from '../../db/schema';
import { today } from '../../domain/dates';
import { parseAmount, toInputString } from '../../domain/money';
import { db } from '../../lib/db';
import { act } from '../../lib/store';
import { atFor } from '../../lib/when';
import { addDeposit, replaceEntry } from '../../services/ops';
import { markLogged } from '../../services/sms';
import { resolveCardGap } from '../../services/bankCheck';
import { AmountInput, DateField, Field, Form } from '../../ui/kit';
import { AccountPicker, useLookups, WalletPicker } from '../../ui/pickers';

export default function DepositForm() {
  const p = useLocalSearchParams<{ edit?: string; walletId?: string; sms?: string; at?: string; amount?: string; title?: string; date?: string; accountId?: string; merchant?: string; gap?: string }>();
  const smsId = p.sms ? Number(p.sms) : null;
  const gapId = p.gap ? Number(p.gap) : null;
  // When logged from a bank message, keep the time the bank sent it.
  const whenFor = (d: string) => (p.at && d === p.date ? Number(p.at) : atFor(d));
  const editing = p.edit ? db.select().from(entries).where(eq(entries.id, Number(p.edit))).get() : undefined;
  const L = useLookups();
  const [amount, setAmount] = useState(editing ? toInputString(editing.amount) : p.amount ?? '');
  const [walletId, setWalletId] = useState<number | null>(editing?.walletId ?? (p.walletId ? Number(p.walletId) : null));
  const [accountId, setAccountId] = useState<number | null>(editing?.accountId ?? (p.accountId ? Number(p.accountId) : null) ?? L.activeAccounts.find((a) => a.type === 'cash')?.id ?? null);
  const [title, setTitle] = useState(editing?.title ?? p.title ?? '');
  const [date, setDate] = useState(editing?.occurredOn ?? p.date ?? today());
  const [note, setNote] = useState(editing?.note ?? '');
  const value = parseAmount(amount) ?? 0;

  const save = () => {
    if (!value || !walletId || !accountId) return;
    const ok = act((d) => {
      const post = (t: typeof d, replacesEntryId: number | null) =>
        addDeposit(t, { walletId, accountId, amount: value, at: whenFor(date), title: title.trim() || null, note: note.trim() || null, replacesEntryId, smsId });
      if (editing) return replaceEntry(d, editing.id, post);
      const id = post(d, null);
      if (smsId) markLogged(d, smsId, id, { merchant: p.merchant || null, title: title.trim() || null, walletId, accountId });
      if (gapId) resolveCardGap(d, gapId, 'logged');
      return id;
    });
    if (ok) closeScreen();
  };

  return (
    <Form onSave={save} saveLabel={editing ? 'Save changes' : 'Add cash'} saveDisabled={!value || !walletId || !accountId}>
      <Stack.Screen options={{ title: 'Add cash to a wallet' }} />
      <AmountInput value={amount} onChange={setAmount} autoFocus={!editing} />
      <WalletPicker value={walletId} onChange={setWalletId} label="Into wallet" />
      <AccountPicker value={accountId} onChange={setAccountId} label="Where the cash is" />
      <Field label="From" value={title} onChangeText={setTitle} placeholder="e.g. Birthday gift" />
      <DateField label="When" value={date} onChange={setDate} />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" multiline />
    </Form>
  );
}
