import { Stack, useLocalSearchParams } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { entries } from '../../db/schema';
import { eq } from 'drizzle-orm';
import { toISODate, today } from '../../domain/dates';
import { formatAmount, parseAmount, toInputString } from '../../domain/money';
import { db } from '../../lib/db';
import { actSpend, useData } from '../../lib/store';
import { atFor } from '../../lib/when';
import { accountBalances, walletBuckets } from '../../services/core';
import { getOrCreateContact } from '../../services/loans';
import { addExpense, replaceEntry } from '../../services/ops';
import { lastUsed, usualPairs } from '../../services/queries';
import { markLogged } from '../../services/sms';
import { resolveCardGap } from '../../services/bankCheck';
import { AmountInput, DateField, Field, Form, Segmented } from '../../ui/kit';
import { AccountPicker, CategoryPicker, ContactInput, useLookups, WalletPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

export default function ExpenseForm() {
  const p = useLocalSearchParams<{ walletId?: string; edit?: string; paidBy?: string; sms?: string; at?: string; amount?: string; title?: string; date?: string; categoryId?: string; accountId?: string; merchant?: string; gap?: string }>();
  const smsId = p.sms ? Number(p.sms) : null;
  const gapId = p.gap ? Number(p.gap) : null;
  // When logged from a bank message, keep the time the bank sent it.
  const whenFor = (d: string) => (p.at && d === p.date ? Number(p.at) : atFor(d));
  const editing = p.edit ? db.select().from(entries).where(eq(entries.id, Number(p.edit))).get() : undefined;
  const L = useLookups();
  const defaults = useData(lastUsed);
  const pairs = useData(usualPairs);
  const [amount, setAmount] = useState(editing ? toInputString(editing.amount) : p.amount ?? '');
  const [title, setTitle] = useState(editing?.title ?? p.title ?? '');
  const [walletId, setWalletId] = useState<number | null>(editing?.walletId ?? (p.walletId ? Number(p.walletId) : null));
  const [categoryId, setCategoryId] = useState<number | null>(editing?.categoryId ?? (p.categoryId ? Number(p.categoryId) : null));
  const [who, setWho] = useState<'me' | 'them'>(editing?.contactId || p.paidBy ? 'them' : 'me');
  const [contact, setContact] = useState(editing?.contactId ? L.contact.get(editing.contactId)?.name ?? '' : '');
  const [accountId, setAccountId] = useState<number | null>(editing?.accountId ?? (p.accountId ? Number(p.accountId) : null) ?? defaults.accountId ?? L.activeAccounts[0]?.id ?? null);
  const [date, setDate] = useState(editing ? editing.occurredOn : p.date ?? today());
  const [note, setNote] = useState(editing?.note ?? '');

  const value = parseAmount(amount) ?? 0;
  const liquid = useData((d) => (walletId ? walletBuckets(d).get(walletId)?.liquid ?? 0 : 0), [walletId]);
  const fronted = who === 'me' && walletId && value > liquid ? value - Math.max(0, liquid) : 0;
  // Real cash can't go below zero: warn before logging an expense the cash account can't have paid.
  const cashLeft = useData(
    (d) => {
      const acc = accountId ? L.account.get(accountId) : null;
      if (who !== 'me' || !acc || acc.type !== 'cash') return null;
      const back = editing && editing.accountId === accountId ? editing.amount : 0;
      return (accountBalances(d).get(acc.id) ?? 0) + back - value;
    },
    [accountId, value, who],
  );

  const pickCategory = (id: number | null) => {
    setCategoryId(id);
    if (id && !walletId) {
      const usual = pairs.walletForCategory.get(id);
      if (usual) setWalletId(usual.id);
    }
  };

  const save = () => {
    if (!value || !walletId) return;
    actSpend((d, allowOverspend) => {
      const post = (t: typeof d, replacesEntryId: number | null) =>
        addExpense(t, {
          walletId,
          categoryId,
          accountId: who === 'me' ? accountId : null,
          paidByContactId: who === 'them' ? getOrCreateContact(t, contact) : null,
          amount: value,
          at: editing && date === editing.occurredOn ? editing.occurredAt : whenFor(date),
          title: title.trim() || null,
          note: note.trim() || null,
          replacesEntryId,
          smsId,
          // Logged from a bank message: it already happened, so the liquid limit doesn't apply.
          enforceLimit: smsId == null && gapId == null && !allowOverspend,
        });
      if (editing) return replaceEntry(d, editing.id, post);
      const id = post(d, null);
      if (smsId) markLogged(d, smsId, id, { merchant: p.merchant || title, title: title.trim() || null, walletId, categoryId, accountId: who === 'me' ? accountId : null });
      if (gapId) resolveCardGap(d, gapId, 'logged');
      return id;
    }, () => closeScreen());
  };

  const wallet = walletId ? L.wallet.get(walletId) : null;
  return (
    <Form onSave={save} saveLabel={editing ? 'Save changes' : 'Add expense'} saveDisabled={!value || !walletId}>
      <Stack.Screen options={{ title: editing ? 'Edit expense' : who === 'them' ? 'Someone paid for me' : 'Expense' }} />
      <AmountInput value={amount} onChange={setAmount} autoFocus={!editing} />
      <Field label="What was it?" value={title} onChangeText={setTitle} placeholder="e.g. Carrefour, Uber, Gym" />
      <WalletPicker value={walletId} onChange={setWalletId} />
      {fronted > 0 && wallet && (
        <Text style={[T.caption, { color: C.warning, marginTop: -S.sm, marginBottom: S.lg }]}>
          {wallet.name} has EGP {formatAmount(Math.max(0, liquid))} liquid. The other EGP {formatAmount(fronted)} is fronted by your other wallets until {wallet.name} gets income.
        </Text>
      )}
      <CategoryPicker value={categoryId} onChange={pickCategory} ordered={walletId ? pairs.categoriesForWallet.get(walletId)?.map((c) => c.id) : undefined} />
      <Segmented options={[{ key: 'me', label: 'I paid' }, { key: 'them', label: 'Someone paid for me' }]} value={who} onChange={setWho} />
      {who === 'me' ? <AccountPicker value={accountId} onChange={setAccountId} label="Paid with" /> : <ContactInput value={contact} onChange={setContact} label="Who paid?" />}
      {cashLeft != null && cashLeft < 0 && value > 0 && (
        <Text style={[T.caption, { color: C.warning, marginTop: -S.sm, marginBottom: S.lg }]}>
          The app thinks you only have EGP {formatAmount(cashLeft + value)} in cash, so this would take it below zero. If you paid another way, change the account. If you got cash the app doesn&apos;t know about, log it or match your cash on the Cash account screen.
        </Text>
      )}
      <DateField label="When" value={date} onChange={setDate} max={toISODate()} />
      {smsId != null && <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>From a bank message. Next time this merchant shows up, your wallet and category are filled in for you.</Text>}
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" multiline />
    </Form>
  );
}
