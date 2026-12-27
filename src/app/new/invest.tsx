import { Stack, useLocalSearchParams } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { addMonths, today } from '../../domain/dates';
import { maturityPayout, PAYOUT_LABEL, PayoutEvery, periodicPayout } from '../../domain/investments';
import { formatAmount, parseAmount, parsePercentToBp } from '../../domain/money';
import { actSpend } from '../../lib/store';
import { createInvestment } from '../../services/investments';
import { AmountInput, ChipSelect, DateField, Field, Form, Label, Segmented, SwitchRow } from '../../ui/kit';
import { AccountPicker, ModeToggle, useLookups, WalletPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

export default function InvestForm() {
  const p = useLocalSearchParams<{ kind?: 'soft' | 'hard'; walletId?: string }>();
  const L = useLookups();
  const [kind, setKind] = useState<'soft' | 'hard'>(p.kind ?? 'soft');
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [walletId, setWalletId] = useState<number | null>(p.walletId ? Number(p.walletId) : L.activeWallets.find((w) => w.name === 'Savings')?.id ?? null);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [rate, setRate] = useState('');
  const [start, setStart] = useState(today());
  const [maturity, setMaturity] = useState(addMonths(today(), 36));
  const [payoutEvery, setPayoutEvery] = useState<PayoutEvery>('monthly');
  const [payoutAccountId, setPayoutAccountId] = useState<number | null>(L.activeAccounts.find((a) => a.type === 'bank')?.id ?? null);
  const [payoutMode, setPayoutMode] = useState<'auto' | 'confirm'>('auto');
  const [existing, setExisting] = useState(false);
  const [currentValue, setCurrentValue] = useState('');
  const value = parseAmount(amount) ?? 0;
  const rateBp = parsePercentToBp(rate) ?? 0;
  const acc = accountId ?? (kind === 'soft' ? L.activeAccounts.find((a) => a.type === 'brokerage')?.id : L.activeAccounts.find((a) => a.type === 'bank')?.id) ?? null;

  const payoutPreview =
    kind === 'hard' && value && rateBp
      ? payoutEvery === 'maturity'
        ? maturityPayout(value, rateBp, start, maturity)
        : periodicPayout(value, rateBp, payoutEvery)
      : 0;

  const save = () => {
    if (!value || !walletId || !acc) return;
    actSpend(
      (d, allowShort) =>
        createInvestment(d, {
          kind,
          name: name.trim() || (kind === 'soft' ? 'Fund' : 'Certificate'),
          walletId,
          accountId: acc,
          amount: value,
          rateBp,
          startDate: start,
          maturityDate: kind === 'hard' ? maturity : null,
          payoutEvery: kind === 'hard' ? payoutEvery : null,
          payoutAccountId: kind === 'hard' ? payoutAccountId : null,
          payoutMode,
          maturityMode: 'confirm',
          existing,
          currentValue: existing ? parseAmount(currentValue) : null,
          allowShort,
        }),
      () => closeScreen(),
    );
  };

  return (
    <Form onSave={save} saveLabel="Invest" saveDisabled={!value || !walletId || !acc}>
      <Stack.Screen options={{ title: 'Invest' }} />
      <Segmented options={[{ key: 'soft', label: 'Soft · accessible' }, { key: 'hard', label: 'Hard · locked bond' }]} value={kind} onChange={setKind} />
      <AmountInput value={amount} onChange={setAmount} autoFocus />
      <Field label="Name" value={name} onChangeText={setName} placeholder={kind === 'soft' ? 'e.g. Thndr money market fund' : 'e.g. Al Ahly 3-year certificate'} />
      <WalletPicker value={walletId} onChange={setWalletId} label="From wallet" />
      <AccountPicker value={acc} onChange={setAccountId} label={kind === 'soft' ? 'Held at' : 'Bought at'} />
      <Field label="Annual return %" value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="e.g. 22.5" />
      <SwitchRow title="I already own this" subtitle="Records it without moving cash now" value={existing} onChange={setExisting} />
      {existing && kind === 'soft' && <Field label="Worth today (optional)" value={currentValue} onChangeText={setCurrentValue} keyboardType="decimal-pad" placeholder="Current value" />}
      <DateField label="Start date" value={start} onChange={setStart} />
      {kind === 'soft' ? (
        <Text style={[T.caption, { marginBottom: S.lg }]}>
          Returns are reinvested. The app projects the value from your rate, and you can enter the real value anytime. When you redeem, the profit goes through your distribution plan.
        </Text>
      ) : (
        <>
          <DateField label="Matures on" value={maturity} onChange={setMaturity} min={start} />
          <Label>Interest is paid</Label>
          <ChipSelect
            options={(Object.keys(PAYOUT_LABEL) as PayoutEvery[]).map((k) => ({ key: k, label: PAYOUT_LABEL[k] }))}
            value={payoutEvery}
            onChange={(k) => k && setPayoutEvery(k)}
          />
          {payoutPreview > 0 && (
            <Text style={[T.sub, { color: C.positive, marginTop: S.sm }]}>
              EGP {formatAmount(payoutPreview)} {payoutEvery === 'maturity' ? 'at maturity' : PAYOUT_LABEL[payoutEvery].toLowerCase()}, split by your plan
            </Text>
          )}
          <View style={{ height: S.lg }} />
          <AccountPicker value={payoutAccountId} onChange={setPayoutAccountId} label="Interest paid into" />
          <ModeToggle value={payoutMode} onChange={setPayoutMode} />
        </>
      )}
    </Form>
  );
}
