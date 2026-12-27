import React from 'react';
import { Text, View } from 'react-native';
import type { PastHandling } from '../services/scheduling';
import { ChipSelect, Label } from './kit';
import { S, T } from './theme';

/** Asked when a new schedule already has a payment due today (or earlier). */
export function PastDueChoice({ count, income, value, onChange }: { count: number; income?: boolean; value: PastHandling; onChange: (v: PastHandling) => void }) {
  if (count <= 0) return null;
  const one = count === 1;
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>{one ? (income ? 'Has this one arrived?' : 'Has this one been paid?') : `${count} payments are already due. Have they ${income ? 'arrived' : 'been paid'}?`}</Label>
      <ChipSelect
        wrap
        options={[
          { key: 'normal' as PastHandling, label: 'Not yet' },
          { key: 'paid_now' as PastHandling, label: 'Yes, log it now' },
          { key: 'already_logged' as PastHandling, label: 'Yes, I already logged it' },
        ]}
        value={value}
        onChange={(k) => k && onChange(k)}
      />
      <Text style={[T.caption, { marginTop: S.sm }]}>
        {value === 'already_logged'
          ? "It's skipped, so it won't be counted twice. Future ones work as usual."
          : value === 'paid_now'
            ? `${one ? "It's" : "They're"} logged now as ${income ? 'received' : 'paid'}.`
            : income
              ? 'It waits as expected money until you confirm it arrived.'
              : 'Automatic ones are logged now; otherwise it waits in Needs attention.'}
      </Text>
    </View>
  );
}
