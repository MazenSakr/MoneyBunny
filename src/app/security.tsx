import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import {
  authenticateBiometric,
  biometricAvailable,
  biometricEnabled,
  disableLock,
  lockEnabled,
  pinLength,
  setBiometricEnabled,
  setPin,
  verifyPin,
} from '../lib/lock';
import { Button, Empty, Pad, Row, Screen, Section, Segmented, SwitchRow } from '../ui/kit';
import { PinDots, PinPad } from '../ui/PinPad';
import { C, S, T } from '../ui/theme';

type Step = 'idle' | 'verify-off' | 'verify-change' | 'new' | 'confirm';

export default function Security() {
  const [enabled, setEnabled] = useState(false);
  const [bioAvail, setBioAvail] = useState(false);
  const [bioOn, setBioOn] = useState(false);
  const [step, setStep] = useState<Step>('idle');
  const [len, setLen] = useState(4);
  const [currentLen, setCurrentLen] = useState(4);
  const [pin, setPinText] = useState('');
  const [first, setFirst] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    Promise.all([lockEnabled(), biometricAvailable(), biometricEnabled(), pinLength()])
      .then(([e, a, b, l]) => {
        if (!alive) return;
        setEnabled(e);
        setBioAvail(a);
        setBioOn(b);
        setCurrentLen(l);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [version]);

  const start = (s: Step) => {
    setStep(s);
    setPinText('');
    setFirst('');
    setMsg(null);
  };

  const finish = async (value: string) => {
    if (step === 'verify-off' || step === 'verify-change') {
      const r = await verifyPin(value);
      if (!r.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        setPinText('');
        setMsg(r.lockedForSec ? `Too many tries. Wait ${r.lockedForSec}s.` : `Wrong PIN · ${r.attemptsLeft} left`);
        return;
      }
      if (step === 'verify-off') {
        await disableLock();
        start('idle');
        setMsg('App lock is off.');
        return load();
      }
      return start('new');
    }
    if (step === 'new') {
      setFirst(value);
      setPinText('');
      setStep('confirm');
      setMsg(null);
      return;
    }
    if (step === 'confirm') {
      if (value !== first) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        setFirst('');
        setPinText('');
        setStep('new');
        setMsg("PINs didn't match. Try again.");
        return;
      }
      await setPin(value);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      start('idle');
      setMsg(enabled ? 'PIN changed.' : 'App lock is on.');
      return load();
    }
  };

  const target = step === 'new' || step === 'confirm' ? len : currentLen;
  const digit = (d: string) => {
    if (pin.length >= target) return;
    const next = pin + d;
    setPinText(next);
    if (next.length === target) finish(next);
  };

  if (Platform.OS === 'web')
    return (
      <Screen>
        <Stack.Screen options={{ title: 'App lock' }} />
        <Empty icon="lock-outline" title="Only on the phone" subtitle="App lock uses Android's secure storage and fingerprint unlock." />
      </Screen>
    );

  if (step !== 'idle') {
    const title = { 'verify-off': 'Enter your current PIN', 'verify-change': 'Enter your current PIN', new: 'Choose a new PIN', confirm: 'Enter it again', idle: '' }[step];
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'space-between', paddingVertical: S.xl }}>
        <Stack.Screen options={{ title: 'App lock' }} />
        <View style={{ alignItems: 'center', width: '100%', paddingHorizontal: S.lg }}>
          <Text style={[T.h2, { marginTop: S.xl }]}>{title}</Text>
          {step === 'new' && (
            <View style={{ width: '100%', marginTop: S.lg }}>
              <Segmented
                options={[
                  { key: '4', label: '4 digits' },
                  { key: '6', label: '6 digits' },
                ]}
                value={String(len) as '4' | '6'}
                onChange={(k) => {
                  setLen(Number(k));
                  setPinText('');
                }}
              />
            </View>
          )}
          <PinDots length={target} filled={pin.length} error={!!msg} />
          <Text style={[T.sub, { color: msg ? C.negative : C.muted, minHeight: 20 }]}>{msg ?? ' '}</Text>
        </View>
        <PinPad
          onDigit={digit}
          onDelete={() => setPinText((p) => p.slice(0, -1))}
          onBiometric={
            (step === 'verify-off' || step === 'verify-change') && bioOn
              ? async () => {
                  if (await authenticateBiometric()) {
                    if (step === 'verify-off') {
                      await disableLock();
                      start('idle');
                      setMsg('App lock is off.');
                      load();
                    } else start('new');
                  }
                }
              : undefined
          }
        />
        <Button kind="ghost" title="Cancel" onPress={() => start('idle')} />
      </View>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'App lock' }} />
      <Pad>
        <Text style={T.sub}>
          Lock MoneyBunny with a PIN{bioAvail ? ' and unlock it with your fingerprint' : ''}. It locks when you open the app and when you come back after 30 seconds away.
        </Text>
        {msg && <Text style={[T.sub, { color: C.positive, marginTop: S.md }]}>{msg}</Text>}
      </Pad>
      {!enabled ? (
        <Pad style={{ marginTop: S.xl }}>
          <Button icon="lock-outline" title="Turn on app lock" onPress={() => start('new')} />
        </Pad>
      ) : (
        <Section>
          {bioAvail && (
            <Pad>
              <SwitchRow
                title="Unlock with fingerprint"
                subtitle="Your PIN still works as a backup"
                value={bioOn}
                onChange={async (on) => {
                  if (on && !(await authenticateBiometric())) return;
                  await setBiometricEnabled(on);
                  setBioOn(on);
                }}
              />
            </Pad>
          )}
          <Row icon="form-textbox-password" title="Change PIN" chevron onPress={() => start('verify-change')} />
          <Row icon="lock-open-variant-outline" title="Turn off app lock" danger onPress={() => start('verify-off')} />
          <Pad style={{ marginTop: S.lg }}>
            <Text style={T.caption}>
              Forgot your PIN? {bioOn ? 'Unlock with your fingerprint, then change it here. ' : ''}Otherwise the only way back in is reinstalling, which erases data on this phone, so keep a backup (Settings → Export backup).
            </Text>
          </Pad>
        </Section>
      )}
    </Screen>
  );
}
