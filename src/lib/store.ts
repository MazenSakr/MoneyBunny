import { useCallback, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { create } from 'zustand';
import { AppError, ConfirmError } from '../services/core';
import { OverspendError } from '../services/ops';
import { formatAmount } from '../domain/money';
import { db } from './db';
import type { DB } from '../services/core';

/** Every write bumps `version`; screens re-read their data when it changes. */
export const useStore = create<{ version: number; bump: () => void }>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),
}));

/** Read data from the DB; re-runs after any write and when the screen regains focus. */
export function useData<T>(read: (db: DB) => T, deps: unknown[] = []): T {
  const version = useStore((s) => s.version);
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(useCallback(() => setFocusTick((t) => t + 1), []));
  // Extra inputs are primitives (ids, filters), so a joined key is a stable dependency.
  const key = deps.map((d) => (typeof d === 'object' ? JSON.stringify(d) : String(d))).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => read(db), [version, focusTick, key]);
}

/** Run a write. User-facing errors become an alert; returns undefined on failure. */
export function act<T>(fn: (db: DB) => T, opts: { quiet?: boolean } = {}): T | undefined {
  try {
    const r = fn(db);
    useStore.getState().bump();
    return r;
  } catch (e) {
    if (e instanceof AppError) Alert.alert('Hold on', e.message);
    else {
      console.error(e);
      if (!opts.quiet) Alert.alert('Something went wrong', e instanceof Error ? e.message : String(e));
    }
    return undefined;
  }
}

/**
 * Runs a spend; if it would take you past what your wallets hold (or hits another warning that can
 * be overridden), asks before going ahead (`allow` = true on the second try). `done` gets the result
 * when it went through.
 */
export function actSpend<T>(fn: (db: DB, allow: boolean) => T, done: (r: T) => void) {
  try {
    const r = fn(db, false);
    useStore.getState().bump();
    done(r);
  } catch (e) {
    if (e instanceof OverspendError) {
      const past = e.amount - e.available;
      Alert.alert(
        'Spending ahead',
        `${e.available > 0 ? `You have EGP ${formatAmount(e.available)} across your wallets` : `Your wallets are already EGP ${formatAmount(-e.available)} below zero`}, so this goes EGP ${formatAmount(e.available > 0 ? past : e.amount)} further than what you have. Your credit card is covering it until it's due, so it will come out of your next income.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Log it anyway',
            onPress: () => {
              const r = act((d) => fn(d, true));
              if (r !== undefined) done(r);
            },
          },
        ],
      );
      return;
    }
    if (e instanceof ConfirmError) {
      Alert.alert(e.title, e.message, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: e.label,
          onPress: () => {
            const r = act((d) => fn(d, true));
            if (r !== undefined) done(r);
          },
        },
      ]);
      return;
    }
    act(() => {
      throw e;
    });
  }
}

export function confirmAction(title: string, message: string, label: string, onConfirm: () => void, destructive = true) {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: label, style: destructive ? 'destructive' : 'default', onPress: onConfirm },
  ]);
}
