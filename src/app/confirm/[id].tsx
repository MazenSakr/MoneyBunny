import { eq } from 'drizzle-orm';
import { closeScreen } from '../../lib/nav';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { occurrences, schedules } from '../../db/schema';
import { addDays, diffDays, formatDateLong, today } from '../../domain/dates';
import { formatAmount, parseAmount, toInputString } from '../../domain/money';
import { db } from '../../lib/db';
import { act, confirmAction } from '../../lib/store';
import { confirmOccurrence, INCOME_LIKE, snoozeOccurrence, writeOffOccurrence } from '../../services/scheduling';
import { markLogged } from '../../services/sms';
import { logAudit } from '../../services/core';
import { cardStatus } from '../../services/card';
import { SCHEDULE_ICON, SCHEDULE_LABEL } from '../../ui/format';
import { AmountInput, Button, DateField, Form, IconTile, SwitchRow } from '../../ui/kit';
import { AccountPicker, useLookups } from '../../ui/pickers';
import { SplitPreview } from '../../ui/SplitPreview';
import { C, S, T } from '../../ui/theme';

export default function ConfirmOccurrence() {
  const { id, sms, amount: smsAmount, date: smsDate } = useLocalSearchParams<{ id: string; sms?: string; amount?: string; date?: string }>();
  const smsId = sms ? Number(sms) : null;
  const occ = db.select().from(occurrences).where(eq(occurrences.id, Number(id))).get();
  const s = occ ? db.select().from(schedules).where(eq(schedules.id, occ.scheduleId)).get() : undefined;
  const L = useLookups();
  // Card payments: what's still left of the statement now (after earlier payments and credits).
  const due = occ && s?.kind === 'card_payment' && s.toAccountId ? (cardStatus(db, s.toAccountId)?.remaining ?? occ.expectedAmount) : (occ?.expectedAmount ?? 0);
  const [amount, setAmount] = useState(smsAmount ?? (occ ? toInputString(due) : ''));
  const [date, setDate] = useState(smsDate ?? (occ && occ.dueDate > today() ? occ.dueDate : today()));
  const [accountId, setAccountId] = useState<number | null>(s?.accountId ?? null);
  const [updateExpected, setUpdateExpected] = useState(false);
  if (!occ || !s) return null;
  const value = parseAmount(amount) ?? 0;
  // Fixed incomes that change (a raise): offer to make the new amount the expected one.
  const canUpdateExpected = s.kind === 'income' && s.rule !== '{"freq":"once"}' && value > 0 && value !== s.amount;
  const incomeLike = INCOME_LIKE.includes(s.kind);
  const late = diffDays(occ.dueDate, today());

  const confirm = () => {
    const ok = act((d) => {
      const entryId = confirmOccurrence(d, occ.id, { amount: value, date, accountId });
      if (smsId) markLogged(d, smsId, entryId, { accountId, ...(s.kind === 'income' ? { scheduleId: s.id } : {}) });
      if (canUpdateExpected && updateExpected) {
        d.update(schedules).set({ amount: value }).where(eq(schedules.id, s.id)).run();
        logAudit(d, 'schedules', s.id, { amount: s.amount }, { amount: value });
      }
      return entryId ?? true;
    });
    if (ok) closeScreen();
  };
  const writeOff = () =>
    confirmAction(
      incomeLike ? 'Write off this income?' : 'Skip this one?',
      incomeLike ? 'The virtual money is removed from your wallets. You can still log it as income later if it arrives.' : 'Nothing is charged. It stays in the history as skipped.',
      incomeLike ? 'Write off' : 'Skip',
      () => act((d) => writeOffOccurrence(d, occ.id)) !== undefined && closeScreen(),
    );
  const snooze = () => act((d) => snoozeOccurrence(d, occ.id, addDays(today(), 1))) !== undefined && closeScreen();

  return (
    <Form
      onSave={confirm}
      saveLabel={incomeLike ? 'It arrived' : s.kind === 'investment_maturity' ? 'Received' : 'Mark as paid'}
      saveDisabled={occ.status !== 'due'}
      extra={
        occ.status === 'due' ? (
          <View style={{ flexDirection: 'row', gap: S.sm }}>
            <Button kind="secondary" title="Tomorrow" icon="clock-outline" onPress={snooze} style={{ flex: 1 }} />
            <Button kind="danger" title={incomeLike ? 'Write off' : 'Skip'} onPress={writeOff} style={{ flex: 1 }} />
          </View>
        ) : undefined
      }
    >
      <Stack.Screen options={{ title: SCHEDULE_LABEL[s.kind] }} />
      <View style={{ alignItems: 'center', gap: S.sm, marginTop: S.md }}>
        <IconTile icon={SCHEDULE_ICON[s.kind]} color={incomeLike ? C.positive : C.warning} size={56} />
        <Text style={T.h2}>{s.name}</Text>
        <Text style={T.sub}>
          Due {formatDateLong(occ.dueDate)}
          {late > 0 ? ` · ${late} day${late > 1 ? 's' : ''} late` : ''}
          {s.kind === 'installment' ? ` · ${occ.seq + 1} of ${s.count}` : ''}
        </Text>
      </View>
      <AmountInput value={amount} onChange={setAmount} label="Actual amount" color={incomeLike ? C.positive : C.text} />
      {canUpdateExpected && (
        <SwitchRow
          title={`Expect EGP ${formatAmount(value)} from now on`}
          subtitle={`Currently EGP ${formatAmount(s.amount)}. Turn on if ${s.name.toLowerCase()} changed for good (e.g. a raise).`}
          value={updateExpected}
          onChange={setUpdateExpected}
        />
      )}
      <DateField label={incomeLike ? 'Arrived on' : 'Paid on'} value={date} onChange={setDate} />
      <AccountPicker value={accountId} onChange={setAccountId} label={incomeLike || s.kind === 'investment_maturity' ? 'Into' : 'From'} types={s.kind === 'card_payment' ? ['bank', 'cash', 'other'] : undefined} />
      {incomeLike && <SplitPreview amount={value} walletId={s.kind === 'income' ? s.walletId : null} />}
      {s.kind === 'card_payment' && due > 0 && value < due - 99 && (
        <Text style={[T.sub, { color: C.negative, marginBottom: S.md }]}>
          That's EGP {formatAmount(due - value)} less than what's left of the statement. The bank charges interest on whatever isn't paid by the due date.
        </Text>
      )}
      {s.kind === 'card_payment' && due < occ.expectedAmount && (
        <Text style={[T.caption, { marginBottom: S.md }]}>
          EGP {formatAmount(due)} is what's left of the EGP {formatAmount(occ.expectedAmount)} statement after earlier payments and credits (like points).
        </Text>
      )}
      {s.kind === 'card_payment' && s.toAccountId && <Text style={T.caption}>Pays {L.account.get(s.toAccountId)?.name}. This is a transfer, so wallets aren't charged again.</Text>}
    </Form>
  );
}
