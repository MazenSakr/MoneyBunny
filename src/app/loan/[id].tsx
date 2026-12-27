import { eq } from 'drizzle-orm';
import { closeScreen } from '../../lib/nav';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { loans } from '../../db/schema';
import { formatAmount, parseAmount, toInputString } from '../../domain/money';
import { act, confirmAction, useData } from '../../lib/store';
import { forgiveOwed, loanOutstanding, loanParts, repayLent, repayOwed, writeOffLent } from '../../services/loans';
import { repayFromSms } from '../../services/sms';
import { today } from '../../domain/dates';
import { atFor } from '../../lib/when';
import { lookups } from '../../services/queries';
import { AmountInput, Button, DateField, Form, KV, Label } from '../../ui/kit';
import { AccountPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

export default function LoanScreen() {
  const p = useLocalSearchParams<{ id: string; sms?: string; amount?: string; date?: string; at?: string; accountId?: string }>();
  const loanId = Number(p.id);
  const smsId = p.sms ? Number(p.sms) : null;
  const data = useData((db) => {
    const loan = db.select().from(loans).where(eq(loans.id, loanId)).get();
    return loan ? { loan, outstanding: loanOutstanding(db, loanId), parts: loanParts(db, loanId), L: lookups(db) } : null;
  }, [loanId]);
  const [amount, setAmount] = useState(p.amount ?? (data ? toInputString(data.outstanding) : ''));
  const [accountId, setAccountId] = useState<number | null>(p.accountId ? Number(p.accountId) : (data?.L.activeAccounts[0]?.id ?? null));
  const [date, setDate] = useState(p.date ?? today());
  if (!data) return null;
  const { loan, outstanding, parts, L } = data;
  const lent = loan.direction === 'lent';
  const who = L.contact.get(loan.contactId)?.name ?? 'them';
  const v = parseAmount(amount) ?? 0;

  const repay = () => {
    if (!v || !accountId) return;
    const at = smsId && p.at && date === p.date ? Number(p.at) : atFor(date);
    const ok = act((d) =>
      lent
        ? smsId
          ? repayFromSms(d, smsId, { loanId, amount: v, accountId, at })
          : repayLent(d, { loanId, amount: v, accountId, at })
        : repayOwed(d, { loanId, amount: v, accountId, at }),
    );
    if (ok) closeScreen();
  };
  const giveUp = () =>
    confirmAction(
      lent ? `Write off what ${who} owes?` : `${who} forgave it?`,
      lent ? `EGP ${formatAmount(outstanding)} is booked as bad debt across the wallets it came from.` : `EGP ${formatAmount(outstanding)} you owed is cleared.`,
      lent ? 'Write off' : 'Clear it',
      () => {
        if (act((d) => (lent ? writeOffLent(d, { loanId, at: Date.now() }) : forgiveOwed(d, { loanId, at: Date.now() })))) closeScreen();
      },
    );

  if (outstanding === 0)
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, padding: S.lg }}>
        <Stack.Screen options={{ title: 'Loan' }} />
        <Text style={T.h2}>Settled</Text>
      </View>
    );

  return (
    <Form onSave={repay} saveLabel={lent ? `${who} paid me back` : `I paid ${who} back`} saveDisabled={!v || !accountId} extra={<Button kind="danger" title={lent ? 'Write off' : 'They forgave it'} onPress={giveUp} />}>
      <Stack.Screen options={{ title: lent ? `${who} owes you` : `You owe ${who}` }} />
      <Text style={[T.sub, { textAlign: 'center', marginTop: S.md }]}>Outstanding EGP {formatAmount(outstanding)}</Text>
      <AmountInput value={amount} onChange={setAmount} label="Repayment" color={lent ? C.positive : C.text} />
      {lent && v > outstanding && (
        <Text style={[T.sub, { color: C.warning, marginBottom: S.md }]}>
          That's more than the EGP {formatAmount(outstanding)} still owed. Log EGP {formatAmount(outstanding)} here, then log the rest from the message as income.
        </Text>
      )}
      <AccountPicker value={accountId} onChange={setAccountId} label={lent ? 'Received in' : 'Paid from'} />
      <DateField label="When" value={date} onChange={setDate} max={today()} />
      <Label>{lent ? 'Goes back to' : 'Belongs to'}</Label>
      {[...parts.entries()].map(([wid, amt]) => (
        <KV key={wid} k={L.wallet.get(wid)?.name ?? ''} v={amt} />
      ))}
    </Form>
  );
}
