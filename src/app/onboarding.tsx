import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PlanLine, splitByPlan } from '../domain/plan';
import { bpToPercentString, formatAmount, parseAmount, parsePercentToBp, toInputString } from '../domain/money';
import { db } from '../lib/db';
import { rescheduleReminders, setupNotifications } from '../lib/notifications';
import { act, useData } from '../lib/store';
import { activePlan, savePlan } from '../services/plan';
import { biometricAvailable, setBiometricEnabled, setPin } from '../lib/lock';
import { PinDots, PinPad } from '../ui/PinPad';
import { lookups } from '../services/queries';
import { completeOnboarding } from '../services/setup';
import { Button, Field, Icon, IconTile, IntField, Label, Segmented, SwitchRow } from '../ui/kit';
import { AccountPicker } from '../ui/pickers';
import { C, R, S, T } from '../ui/theme';

function MoneyRow({ icon, color, label, value, onChange, hint }: { icon: string; color?: string; label: string; value: string; onChange: (s: string) => void; hint?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, paddingVertical: S.sm }}>
      <IconTile icon={icon} color={color ?? C.muted} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[T.body, { fontWeight: '700' }]} numberOfLines={2}>{label}</Text>
        {hint && <Text style={T.caption}>{hint}</Text>}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.md, paddingHorizontal: S.md, height: 44, width: 150 }}>
        <Text style={T.sub}>EGP </Text>
        <TextInput value={value} onChangeText={onChange} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={C.faint} selectionColor={C.accent} style={{ flex: 1, minWidth: 0, width: '100%', color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'right' }} />
      </View>
    </View>
  );
}

export default function Onboarding() {
  const insets = useSafeAreaInsets();
  const L = useData(lookups);
  const plan = useData(activePlan);
  const [step, setStep] = useState(0);
  const [acc, setAcc] = useState<Record<number, string>>({});
  const [wal, setWal] = useState<Record<number, string>>({});
  const [salary, setSalary] = useState('');
  const [salaryDay, setSalaryDay] = useState(5);
  const bank = L.activeAccounts.find((a) => a.type === 'bank');
  const card = L.activeAccounts.find((a) => a.type === 'credit_card');
  const [salaryAccount, setSalaryAccount] = useState<number | null>(bank?.id ?? null);
  const [cardDay, setCardDay] = useState(25);
  const [statement, setStatement] = useState('');
  // Distribution plan, pre-filled with the current plan (percent lines only here).
  const [pct, setPct] = useState<Record<number, string>>(() =>
    Object.fromEntries(plan.lines.filter((l) => l.kind === 'percent').map((l) => [l.walletId, bpToPercentString(l.value)])),
  );
  // App lock: on by default (PIN + fingerprint), skippable.
  const security = Platform.OS !== 'web';
  const [pinLen, setPinLen] = useState(4);
  const [pinStage, setPinStage] = useState<'new' | 'confirm' | 'set'>('new');
  const [pinEntry, setPinEntry] = useState('');
  const [pinFirst, setPinFirst] = useState('');
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [bioAvail, setBioAvail] = useState(false);
  const [bioOn, setBioOn] = useState(true);
  const [skipLock, setSkipLock] = useState(false);
  useEffect(() => {
    let alive = true;
    biometricAvailable()
      .then((a) => alive && setBioAvail(a))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const planLines: PlanLine[] = L.activeWallets
    .filter((w) => (parsePercentToBp(pct[w.id] ?? '') ?? 0) > 0)
    .map((w) => ({ walletId: w.id, kind: 'percent' as const, value: parsePercentToBp(pct[w.id] ?? '') ?? 0 }));
  const pctTotal = planLines.reduce((t, l) => t + l.value, 0);
  const planChanged =
    planLines.length !== plan.lines.length || planLines.some((l) => !plan.lines.some((p) => p.walletId === l.walletId && p.kind === 'percent' && p.value === l.value));

  const pinDigit = (dgt: string) => {
    if (pinEntry.length >= pinLen) return;
    const next = pinEntry + dgt;
    setPinEntry(next);
    setPinMsg(null);
    if (next.length < pinLen) return;
    if (pinStage === 'new') {
      setPinFirst(next);
      setPinEntry('');
      setPinStage('confirm');
    } else if (next === pinFirst) {
      setPinStage('set');
    } else {
      setPinFirst('');
      setPinEntry('');
      setPinStage('new');
      setPinMsg("PINs didn't match. Try again.");
    }
  };

  const accountValue = (id: number) => {
    const v = parseAmount(acc[id] ?? '') ?? 0;
    return L.account.get(id)?.type === 'credit_card' ? -Math.abs(v) : v;
  };
  const accTotal = L.activeAccounts.reduce((s, a) => s + accountValue(a.id), 0);
  const walTotal = L.activeWallets.reduce((s, w) => s + (parseAmount(wal[w.id] ?? '') ?? 0), 0);
  const left = accTotal - walTotal;

  const fillByPlan = () => {
    const splits = splitByPlan(Math.max(0, accTotal), pctTotal === 10000 ? planLines : plan.lines);
    setWal(Object.fromEntries(splits.map((s) => [s.walletId, s.amount ? toInputString(s.amount) : ''])));
  };

  const finish = async () => {
    const ok = act((d) => {
      if (planChanged && pctTotal === 10000) savePlan(d, planLines);
      completeOnboarding(d, {
        accountBalances: L.activeAccounts.map((a) => ({ accountId: a.id, balance: accountValue(a.id) })),
        walletBalances: L.activeWallets.map((w) => ({ walletId: w.id, balance: parseAmount(wal[w.id] ?? '') ?? 0 })),
        salary: parseAmount(salary) && salaryAccount ? { amount: parseAmount(salary)!, day: salaryDay, accountId: salaryAccount } : null,
        cardPayment: card && bank ? { cardAccountId: card.id, fromAccountId: bank.id, day: cardDay, statementAmount: parseAmount(statement) ?? 0 } : null,
      });
      return true;
    });
    if (!ok) return;
    if (security && pinStage === 'set' && !skipLock) {
      try {
        await setPin(pinFirst);
        await setBiometricEnabled(bioOn && bioAvail);
      } catch (e) {
        console.warn('Could not set app lock', e);
      }
    }
    setupNotifications(true)
      .then((granted) => {
        if (granted) return rescheduleReminders(db);
      })
      .catch(() => {});
    router.replace('/');
  };

  const pages = [
    <View key="0" style={{ flex: 1, justifyContent: 'center', gap: S.lg }}>
      <View style={{ width: 88, height: 88, borderRadius: 28, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="rabbit" size={52} color="#fff" />
      </View>
      <Text style={[T.hero, { fontSize: 40 }]}>MoneyBunny</Text>
      <Text style={[T.body, { color: C.muted, fontSize: 17, lineHeight: 24 }]}>
        Every pound gets a wallet. Income is split by your plan, expenses come out of wallets, and everything you do is kept as history.
      </Text>
    </View>,
    <View key="plan">
      <Text style={T.h1}>Your plan</Text>
      <Text style={[T.sub, { marginTop: S.sm, marginBottom: S.lg }]}>Every income is split between your wallets like this. You can change it any time.</Text>
      {L.activeWallets.map((w) => (
        <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, paddingVertical: S.sm }}>
          <IconTile icon={w.icon} color={w.color} />
          <Text style={[T.body, { flex: 1, fontWeight: '700' }]} numberOfLines={2}>
            {w.name}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.md, paddingHorizontal: S.md, height: 44, width: 110 }}>
            <TextInput
              value={pct[w.id] ?? ''}
              onChangeText={(t) => setPct({ ...pct, [w.id]: t.replace(/[^0-9.]/g, '') })}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={C.faint}
              selectionColor={C.accent}
              style={{ flex: 1, minWidth: 0, width: '100%', color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'right' }}
            />
            <Text style={T.sub}> %</Text>
          </View>
        </View>
      ))}
      <Text style={[T.h3, { marginTop: S.lg, color: pctTotal === 10000 ? C.positive : C.warning }]}>
        {pctTotal === 10000 ? 'Adds up to 100% ✓' : `Adds up to ${bpToPercentString(pctTotal)}%: needs to be 100%`}
      </Text>
    </View>,
    <View key="1">
      <Text style={T.h1}>Where's your money?</Text>
      <Text style={[T.sub, { marginTop: S.sm, marginBottom: S.lg }]}>Enter what each account holds right now.</Text>
      {L.activeAccounts.map((a) => (
        <MoneyRow
          key={a.id}
          icon={a.icon ?? 'bank'}
          label={a.name}
          hint={a.type === 'credit_card' ? 'Amount you currently owe' : a.type === 'brokerage' ? 'Uninvested cash only' : undefined}
          value={acc[a.id] ?? ''}
          onChange={(s) => setAcc({ ...acc, [a.id]: s })}
        />
      ))}
      <Text style={[T.h3, { marginTop: S.lg }]}>Total: EGP {formatAmount(accTotal)}</Text>
      <Text style={[T.caption, { marginTop: S.sm }]}>Investments and loans you already have can be added afterwards with "I already own this" and "Lent before I started".</Text>
    </View>,
    <View key="2">
      <Text style={T.h1}>Give it jobs</Text>
      <Text style={[T.sub, { marginTop: S.sm, marginBottom: S.lg }]}>Decide how much of that EGP {formatAmount(accTotal)} each wallet holds today.</Text>
      {L.activeWallets.map((w) => (
        <MoneyRow key={w.id} icon={w.icon} color={w.color} label={w.name} value={wal[w.id] ?? ''} onChange={(s) => setWal({ ...wal, [w.id]: s })} />
      ))}
      <Text style={[T.h3, { marginTop: S.lg, color: left === 0 ? C.positive : C.warning }]}>
        {left === 0 ? 'Every pound has a home ✓' : left > 0 ? `EGP ${formatAmount(left)} left to assign` : `EGP ${formatAmount(-left)} too much`}
      </Text>
      <Button kind="ghost" small title="Fill in using my plan percentages" onPress={fillByPlan} style={{ alignSelf: 'flex-start', marginTop: S.sm, paddingHorizontal: 0 }} />
    </View>,
    <View key="3">
      <Text style={T.h1}>Regulars</Text>
      <Text style={[T.sub, { marginTop: S.sm, marginBottom: S.lg }]}>When salary is due it shows up as expected cash until you confirm it arrived.</Text>
      <Label>Salary</Label>
      <Field value={salary} onChangeText={setSalary} keyboardType="decimal-pad" placeholder="Monthly amount (optional)" />
      <IntField label="Arrives on day" value={salaryDay} min={1} max={31} onChange={setSalaryDay} />
      <AccountPicker value={salaryAccount} onChange={setSalaryAccount} label="Into" />
      {card && (
        <>
          <Label style={{ marginTop: S.md }}>Credit card auto-payment</Label>
          <IntField label="Paid from Al Ahly on day" value={cardDay} min={1} max={31} onChange={setCardDay} />
          <Field label="Latest statement amount" value={statement} onChangeText={setStatement} keyboardType="decimal-pad" placeholder="0" />
        </>
      )}
    </View>,
    ...(security
      ? [
          <View key="lock" style={{ alignItems: 'center' }}>
            <Text style={[T.h1, { alignSelf: 'flex-start' }]}>Lock it</Text>
            <Text style={[T.sub, { marginTop: S.sm, alignSelf: 'flex-start' }]}>
              {skipLock ? 'App lock is off. You can turn it on later in Settings.' : pinStage === 'set' ? 'PIN set ✓' : pinStage === 'new' ? 'Choose a PIN to open MoneyBunny.' : 'Enter it again.'}
            </Text>
            {!skipLock && pinStage !== 'set' && (
              <>
                {pinStage === 'new' && (
                  <View style={{ width: '100%', marginTop: S.lg }}>
                    <Segmented
                      options={[
                        { key: '4', label: '4 digits' },
                        { key: '6', label: '6 digits' },
                      ]}
                      value={String(pinLen) as '4' | '6'}
                      onChange={(k) => {
                        setPinLen(Number(k));
                        setPinEntry('');
                      }}
                    />
                  </View>
                )}
                <PinDots length={pinLen} filled={pinEntry.length} error={!!pinMsg} />
                <Text style={[T.sub, { color: C.negative, minHeight: 20, marginBottom: S.md }]}>{pinMsg ?? ' '}</Text>
                <PinPad onDigit={pinDigit} onDelete={() => setPinEntry((p) => p.slice(0, -1))} />
              </>
            )}
            {!skipLock && pinStage === 'set' && bioAvail && (
              <View style={{ width: '100%', marginTop: S.lg }}>
                <SwitchRow title="Unlock with fingerprint" subtitle="Faster than typing your PIN, which stays as a backup" value={bioOn} onChange={setBioOn} />
              </View>
            )}
            {!skipLock && pinStage !== 'set' && (
              <Button kind="ghost" small title="Skip for now" onPress={() => setSkipLock(true)} style={{ marginTop: S.md }} />
            )}
            {skipLock && <Button kind="ghost" small title="Set a PIN after all" onPress={() => setSkipLock(false)} style={{ marginTop: S.md }} />}
          </View>,
        ]
      : []),
  ];

  const last = step === pages.length - 1;
  const key = (pages[step] as React.ReactElement).key;
  const canNext =
    (key !== '2' || left === 0) && (key !== 'plan' || pctTotal === 10000) && (key !== 'lock' || skipLock || pinStage === 'set');
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: S.lg, paddingTop: insets.top + S.xl }} keyboardShouldPersistTaps="handled">
        {pages[step]}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: S.sm, padding: S.lg, paddingBottom: insets.bottom + S.lg }}>
        {step > 0 && <Button kind="secondary" title="Back" onPress={() => setStep(step - 1)} style={{ flex: 1 }} />}
        <Button title={step === 0 ? "Let's set up" : last ? 'Start' : 'Next'} onPress={() => (last ? finish() : setStep(step + 1))} disabled={!canNext} style={{ flex: 2 }} />
      </View>
    </KeyboardAvoidingView>
  );
}
