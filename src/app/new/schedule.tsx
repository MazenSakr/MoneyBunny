import { eq } from 'drizzle-orm';
import { closeScreen } from '../../lib/nav';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { ScheduleKind, schedules } from '../../db/schema';
import { today } from '../../domain/dates';
import { parseAmount, toInputString } from '../../domain/money';
import { parseRule, Rule } from '../../domain/recurrence';
import { db } from '../../lib/db';
import { act, confirmAction } from '../../lib/store';
import { archiveSchedule, catchUpNewSchedule, createSchedule, dueAlready, PastHandling, ScheduleInput, updateSchedule } from '../../services/scheduling';
import { PastDueChoice } from '../../ui/PastDueChoice';
import { setStatement as saveCardStatement } from '../../services/card';
import { SCHEDULE_LABEL } from '../../ui/format';
import { AmountInput, Button, ChipSelect, DateField, Field, Form, IntField, Label } from '../../ui/kit';
import { AccountPicker, CategoryPicker, ModeToggle, useLookups, WalletPicker } from '../../ui/pickers';
import { RecurrencePicker } from '../../ui/RecurrencePicker';
import { SplitPreview } from '../../ui/SplitPreview';
import { IncomeDestination } from '../../ui/IncomeDestination';
import { S, T } from '../../ui/theme';

type End = 'never' | 'count' | 'date';

export default function ScheduleForm() {
  const p = useLocalSearchParams<{ kind?: ScheduleKind; id?: string }>();
  const existing = p.id ? db.select().from(schedules).where(eq(schedules.id, Number(p.id))).get() : undefined;
  const kind: ScheduleKind = existing?.kind ?? p.kind ?? 'bill';
  const L = useLookups();
  const card = L.activeAccounts.find((a) => a.type === 'credit_card');
  const [name, setName] = useState(existing?.name ?? (kind === 'card_payment' ? 'Credit card payment' : ''));
  const [amount, setAmount] = useState(existing?.amount ? toInputString(existing.amount) : '');
  const [start, setStart] = useState(existing?.startDate ?? today());
  const [rule, setRule] = useState<Rule>(existing ? parseRule(existing.rule) : { freq: 'months', interval: 1, day: Number(today().slice(8)) });
  const [end, setEnd] = useState<End>(existing?.count ? 'count' : existing?.endDate ? 'date' : 'never');
  const [count, setCount] = useState(existing?.count ?? 12);
  const [endDate, setEndDate] = useState(existing?.endDate ?? today());
  const [mode, setMode] = useState<'auto' | 'confirm'>(existing?.mode ?? 'confirm');
  const [walletId, setWalletId] = useState<number | null>(existing?.walletId ?? null);
  const [directWallet, setDirectWallet] = useState<number | null>(existing?.kind === 'income' ? existing.walletId ?? null : null);
  const [categoryId, setCategoryId] = useState<number | null>(existing?.categoryId ?? null);
  const [accountId, setAccountId] = useState<number | null>(existing?.accountId ?? L.activeAccounts.find((a) => a.type === 'bank')?.id ?? null);
  const [toAccountId, setToAccountId] = useState<number | null>(existing?.toAccountId ?? card?.id ?? null);
  const cardAcc = toAccountId ? L.account.get(toAccountId) : null;
  const [statement, setStatement] = useState(cardAcc?.statementAmount ? toInputString(cardAcc.statementAmount) : '');
  const [pastHandling, setPastHandling] = useState<PastHandling>('normal');
  const value = parseAmount(amount) ?? 0;
  const readOnly = kind === 'installment' || kind === 'investment_payout' || kind === 'investment_maturity';

  const save = () => {
    if (kind === 'income' && directWallet === 0) return;
    const input: ScheduleInput = {
      kind,
      name,
      amount: kind === 'card_payment' ? 0 : value,
      rule,
      startDate: start,
      endDate: end === 'date' ? endDate : null,
      count: end === 'count' ? count : null,
      mode,
      walletId: kind === 'bill' ? walletId : kind === 'income' ? directWallet || null : null,
      categoryId: kind === 'bill' ? categoryId : null,
      accountId,
      toAccountId: kind === 'card_payment' ? toAccountId : null,
    };
    const ok = act((d) => {
      if (kind === 'card_payment' && toAccountId && (parseAmount(statement) ?? 0) !== (cardAcc?.statementAmount ?? 0)) saveCardStatement(d, toAccountId, parseAmount(statement) ?? 0);
      if (existing) {
        if (readOnly) {
          d.update(schedules).set({ mode, name: name.trim() || existing.name }).where(eq(schedules.id, existing.id)).run();
          return existing.id;
        }
        updateSchedule(d, existing.id, input);
        return existing.id;
      }
      const id = createSchedule(d, input);
      // Show (or log) anything already due right away instead of waiting for the next refresh.
      catchUpNewSchedule(d, id, pastHandling);
      return id;
    });
    if (ok) closeScreen();
  };

  const remove = () =>
    confirmAction('Stop this schedule?', 'Past entries stay in your history. Nothing new will be created.', 'Stop', () => {
      if (act((d) => (archiveSchedule(d, existing!.id), true))) closeScreen();
    });

  return (
    <Form
      onSave={save}
      saveLabel={existing ? 'Save' : `Add ${SCHEDULE_LABEL[kind].toLowerCase()}`}
      extra={existing && !existing.archivedAt ? <Button kind="danger" title="Stop schedule" onPress={remove} /> : undefined}
    >
      <Stack.Screen options={{ title: existing ? existing.name : `New ${SCHEDULE_LABEL[kind].toLowerCase()}` }} />
      {kind !== 'card_payment' && !readOnly && <AmountInput value={amount} onChange={setAmount} autoFocus={!existing} label={kind === 'income' ? 'Expected amount' : 'Amount'} />}
      <Field label="Name" value={name} onChangeText={setName} placeholder={kind === 'income' ? 'e.g. Salary' : 'e.g. Internet, Gym, Netflix'} />
      {readOnly ? (
        <Text style={[T.sub, { marginBottom: S.lg }]}>This schedule is managed by its {kind === 'installment' ? 'installment plan' : 'investment'}. You can change its name and whether it posts automatically.</Text>
      ) : (
        <>
          {kind === 'card_payment' && (
            <>
              <AccountPicker value={toAccountId} onChange={setToAccountId} label="Card" types={['credit_card']} />
              <Field label="Latest statement amount" value={statement} onChangeText={setStatement} keyboardType="decimal-pad" placeholder="What the bank will take" />
              <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>Each payment uses the latest statement amount. Your bank's statement message can set it from Bank messages.</Text>
            </>
          )}
          <DateField label="First date" value={start} onChange={setStart} />
          <RecurrencePicker rule={rule} onChange={setRule} start={start} allowOnce={kind === 'income' || kind === 'bill'} />
          {rule.freq !== 'once' && (
            <>
              <Label>Ends</Label>
              <ChipSelect options={[{ key: 'never' as End, label: 'Never' }, { key: 'count' as End, label: 'After N times' }, { key: 'date' as End, label: 'On a date' }]} value={end} onChange={(k) => k && setEnd(k)} />
              <S_ />
              {end === 'count' && <IntField label="Times" value={count} min={1} max={999} onChange={setCount} />}
              {end === 'date' && <DateField label="Last date" value={endDate} onChange={setEndDate} min={start} />}
            </>
          )}
          {kind === 'bill' && (
            <>
              <WalletPicker value={walletId} onChange={setWalletId} />
              <CategoryPicker value={categoryId} onChange={setCategoryId} />
            </>
          )}
          <AccountPicker value={accountId} onChange={setAccountId} label={kind === 'income' ? 'Arrives in' : 'Paid from'} types={kind === 'card_payment' ? ['bank', 'cash', 'other'] : undefined} />
          {kind === 'income' && (
        <>
          <IncomeDestination walletId={directWallet} onChange={setDirectWallet} />
          {directWallet !== 0 && <SplitPreview amount={value} walletId={directWallet || null} />}
        </>
      )}
        </>
      )}
      <ModeToggle value={mode} onChange={setMode} />
      {!existing && (
        <PastDueChoice
          count={dueAlready(rule, { start, end: end === 'date' ? endDate : null, count: end === 'count' ? count : null })}
          income={kind === 'income'}
          value={pastHandling}
          onChange={setPastHandling}
        />
      )}
    </Form>
  );
}

function S_() {
  return <Text style={{ height: S.md }} />;
}
