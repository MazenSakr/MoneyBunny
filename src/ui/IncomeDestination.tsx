import React from 'react';
import { Text, View } from 'react-native';
import { Segmented } from './kit';
import { WalletPicker } from './pickers';
import { S, T } from './theme';

/** Where an income goes: split by the distribution plan, or straight into one wallet. */
export function IncomeDestination({ walletId, onChange }: { walletId: number | null | undefined; onChange: (id: number | null) => void }) {
  const direct = walletId !== null && walletId !== undefined && walletId !== 0;
  return (
    <View>
      <Segmented
        options={[
          { key: 'plan', label: 'Split by plan' },
          { key: 'wallet', label: 'Into one wallet' },
        ]}
        value={direct || walletId === 0 ? 'wallet' : 'plan'}
        onChange={(k) => onChange(k === 'plan' ? null : 0)}
      />
      {(direct || walletId === 0) && (
        <>
          <WalletPicker value={direct ? walletId! : null} onChange={onChange} label="Into wallet" />
          <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>Still counts as income in your reports, it just skips the distribution plan.</Text>
        </>
      )}
    </View>
  );
}
