import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { authenticateBiometric, biometricEnabled, lockoutRemaining, pinLength, verifyPin } from '../lib/lock';
import { Icon } from './kit';
import { PinDots, PinPad } from './PinPad';
import { C, S, T } from './theme';

/** Full-screen lock shown over the app until the PIN or biometrics unlock it. */
export function LockScreen({ onUnlock, onAuthStart, onAuthEnd }: { onUnlock: () => void; onAuthStart?: () => void; onAuthEnd?: () => void }) {
  const insets = useSafeAreaInsets();
  const [len, setLen] = useState(4);
  const [pin, setPin] = useState('');
  const [bio, setBio] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);

  const tryBiometric = useCallback(async () => {
    onAuthStart?.();
    const ok = await authenticateBiometric();
    onAuthEnd?.();
    if (ok) onUnlock();
  }, [onUnlock, onAuthStart, onAuthEnd]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [l, b, w] = await Promise.all([pinLength(), biometricEnabled(), lockoutRemaining()]);
      if (!alive) return;
      setLen(l);
      setBio(b);
      setWait(w);
      if (b && w === 0) tryBiometric();
    })();
    return () => {
      alive = false;
    };
  }, [tryBiometric]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const submit = async (value: string) => {
    setBusy(true);
    const r = await verifyPin(value);
    setBusy(false);
    if (r.ok) return onUnlock();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    setPin('');
    if (r.lockedForSec) {
      setWait(r.lockedForSec);
      setError(null);
    } else setError(`Wrong PIN · ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left`);
  };

  const digit = (d: string) => {
    if (busy || wait > 0 || pin.length >= len) return;
    const next = pin + d;
    setError(null);
    setPin(next);
    if (next.length === len) submit(next);
  };

  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: C.bg, paddingTop: insets.top + 60, paddingBottom: insets.bottom + S.xl, alignItems: 'center', justifyContent: 'space-between' }}>
      <View style={{ alignItems: 'center', gap: S.md }}>
        <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="rabbit" size={38} color="#fff" />
        </View>
        <Text style={T.h2}>Enter your PIN</Text>
        <PinDots length={len} filled={pin.length} error={!!error} />
        <Text style={[T.sub, { color: error || wait ? C.negative : C.muted, minHeight: 20 }]}>
          {wait > 0 ? `Too many tries. Try again in ${wait}s` : error ?? (busy ? 'Checking…' : ' ')}
        </Text>
      </View>
      <PinPad onDigit={digit} onDelete={() => setPin((p) => p.slice(0, -1))} onBiometric={bio ? tryBiometric : undefined} disabled={busy || wait > 0} />
    </View>
  );
}
