import { Stack } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React, { useState } from 'react';
import { Text } from 'react-native';
import { splitEqual } from '../../domain/allocate';
import { addMonths, today } from '../../domain/dates';
import { formatAmount, parseAmount } from '../../domain/money';
import { Rule } from '../../domain/recurrence';
import { act } from '../../lib/store';
import { catchUpNewSchedule, createInstallmentPlan, dueAlready, PastHandling } from '../../services/scheduling';
import { PastDueChoice } from '../../ui/PastDueChoice';
import { schedules } from '../../db/schema';
import { eq } from 'drizzle-orm';
import { AmountInput, DateField, Field, Form, IntField } from '../../ui/kit';
import { AccountPicker, CategoryPicker, ModeToggle, useLookups, WalletPicker } from '../../ui/pickers';
import { RecurrencePicker } from '../../ui/RecurrencePicker';
import { C, S, T } from '../../ui/theme';

export default function InstallmentForm() {
  const L = useLookups();
  const [total, setTotal] = useState('');
  const [down, setDown] = useState('');
  const [count, setCount] = useState(12);
  const [name, setName] = useState('');
  const [first, setFirst] = useState(addMonths(today(), 1));
  const [rule, setRule] = useState<Rule>({ freq: 'months', interval: 1, day: Number(addMonths(today(), 1).slice(8)) });
  const [walletId, setWalletId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [accountId, setAccountId] = useState<number | null>(L.activeAccounts.find((a) => a.type === 'credit_card')?.id ?? L.activeAccounts[0]?.id ?? null);
  const [mode, setMode] = useState<'auto' | 'confirm'>('auto');
  const [pastHandling, setPastHandling] = useState<PastHandling>('normal');
  const t = parseAmount(total) ?? 0;
  const dp = parseAmount(down) ?? 0;
  const n = count;
  const per = t > dp ? splitEqual(t - dp, n) : [];

  const save = () => {
    if (!t || !walletId || !accountId) return;
    const ok = act((d) => {
      const planId = createInstallmentPlan(d, { name, total: t, downPayment: dp, count: n, rule, firstDueDate: first, walletId, categoryId, accountId, mode, downPaymentAt: Date.now() });
      const sched = d.select({ id: schedules.id }).from(schedules).where(eq(schedules.installmentPlanId, planId)).get();
      if (sched) catchUpNewSchedule(d, sched.id, pastHandling);
      return planId;
    });
    if (ok) closeScreen();
  };

  return (
    <Form onSave={save} saveLabel="Create plan" saveDisabled={!t || !walletId || !accountId || !name.trim()}>
      <Stack.Screen options={{ title: 'Installment plan' }} />
      <AmountInput value={total} onChange={setTotal} autoFocus label="Total price" />
      <Field label="What is it?" value={name} onChangeText={setName} placeholder="e.g. iPhone, Laptop, Course" />
      <Field label="Down payment (paid today)" value={down} onChangeText={setDown} keyboardType="decimal-pad" placeholder="0" />
      <IntField label="Number of installments" value={count} min={1} max={120} onChange={setCount} />
      {per.length > 0 && (
        <Text style={[T.sub, { color: C.text, marginTop: -S.sm, marginBottom: S.lg }]}>
          {n} × EGP {formatAmount(per[0])}
          {per[n - 1] !== per[0] ? ` (last one ${formatAmount(per[n - 1])})` : ''}
        </Text>
      )}
      <DateField label="First installment" value={first} onChange={setFirst} />
      <RecurrencePicker rule={rule} onChange={setRule} start={first} allowOnce={false} />
      <WalletPicker value={walletId} onChange={setWalletId} />
      <CategoryPicker value={categoryId} onChange={setCategoryId} />
      <AccountPicker value={accountId} onChange={setAccountId} label="Paid with" />
      <ModeToggle value={mode} onChange={setMode} autoLabel="Mark paid automatically" />
      <PastDueChoice count={dueAlready(rule, { start: first, count: n })} value={pastHandling} onChange={setPastHandling} />
    </Form>
  );
}
