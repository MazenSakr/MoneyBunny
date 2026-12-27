import * as Haptics from 'expo-haptics';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from './kit';
import { C, S, T } from './theme';

/** Dots for the digits entered so far. */
export function PinDots({ length, filled, error }: { length: number; filled: number; error?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 18, justifyContent: 'center', marginVertical: S.xl }}>
      {Array.from({ length }, (_, i) => (
        <View key={i} style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: i < filled ? (error ? C.negative : C.accent) : 'transparent', borderWidth: 2, borderColor: error ? C.negative : i < filled ? C.accent : C.faint }} />
      ))}
    </View>
  );
}

/** Numeric keypad with an optional fingerprint key. */
export function PinPad({ onDigit, onDelete, onBiometric, disabled }: { onDigit: (d: string) => void; onDelete: () => void; onBiometric?: () => void; disabled?: boolean }) {
  const tap = (fn: () => void) => () => {
    if (disabled) return;
    Haptics.selectionAsync().catch(() => {});
    fn();
  };
  const key = (label: React.ReactNode, onPress: () => void, k: string) => (
    <Pressable key={k} onPress={tap(onPress)} style={({ pressed }) => ({ width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? C.surface2 : 'transparent', opacity: disabled ? 0.4 : 1 })}>
      {typeof label === 'string' ? <Text style={[T.h1, { fontWeight: '600' }]}>{label}</Text> : label}
    </Pressable>
  );
  const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']];
  return (
    <View style={{ gap: S.sm, alignItems: 'center' }}>
      {rows.map((r) => (
        <View key={r.join('')} style={{ flexDirection: 'row', gap: 28 }}>
          {r.map((d) => key(d, () => onDigit(d), d))}
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap: 28 }}>
        {onBiometric ? key(<Icon name="fingerprint" size={32} color={C.accent} />, onBiometric, 'bio') : <View style={{ width: 76 }} />}
        {key('0', () => onDigit('0'), '0')}
        {key(<Icon name="backspace-outline" size={26} color={C.muted} />, onDelete, 'del')}
      </View>
    </View>
  );
}
