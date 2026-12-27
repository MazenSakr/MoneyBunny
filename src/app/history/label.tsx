import { Stack, useLocalSearchParams } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { formatDate } from '../../domain/dates';
import { act, useData } from '../../lib/store';
import { historyFor, labelHistoryMerchant } from '../../services/history';
import { suggestionFor } from '../../services/sms';
import { Field, Form, Label, Money, Segmented } from '../../ui/kit';
import { AccountPicker, CategoryPicker, useLookups, WalletPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

/** Label one merchant/recipient across all of its imported history. */
export default function LabelMerchant() {
  const p = useLocalSearchParams<{ key: string; dir?: 'in' | 'out' }>();
  const dir = p.dir ?? 'out';
  const L = useLookups();
  const { rows, sug } = useData((db) => {
    const rows = historyFor(db, p.key, 30).filter((r) => (dir === 'in' ? r.kind === 'income' || r.kind === 'move' : r.kind !== 'income'));
    return { rows, sug: suggestionFor(db, rows[0]?.merchant ?? p.key) };
  }, [p.key, dir]);
  const first = rows[0];
  const [what, setWhat] = useState<'spend' | 'own'>(first?.kind === 'move' || sug?.counterAccountId ? 'own' : 'spend');
  const [categoryId, setCategoryId] = useState<number | null>(first?.categoryId ?? sug?.categoryId ?? null);
  const [walletId, setWalletId] = useState<number | null>(first?.walletId ?? sug?.walletId ?? null);
  const [ownAccount, setOwnAccount] = useState<number | null>(sug?.counterAccountId ?? L.activeAccounts.find((a) => a.type === 'brokerage')?.id ?? null);
  const [title, setTitle] = useState(sug?.title ?? '');
  const total = rows.reduce((s, r) => s + (r.amount ?? 0) * (r.kind === 'refund' ? -1 : 1), 0);

  const save = () => {
    const ok = act((d) => {
      labelHistoryMerchant(
        d,
        p.key,
        what === 'own'
          ? { counterAccountId: ownAccount, direction: dir, title: title.trim() || undefined }
          : { categoryId: dir === 'in' ? undefined : categoryId, walletId, counterAccountId: null, direction: dir, title: title.trim() || undefined },
      );
      return true;
    });
    if (ok) closeScreen();
  };

  return (
    <Form onSave={save} saveLabel={`Apply to ${rows.length} transaction${rows.length === 1 ? '' : 's'}`}>
      <Stack.Screen options={{ title: first?.merchant ?? p.key }} />
      <View style={{ alignItems: 'center', paddingVertical: S.lg, gap: 4 }}>
        <Money value={total} size="xl" color={dir === 'in' ? C.positive : C.text} />
        <Text style={T.sub}>
          {rows.length} transaction{rows.length === 1 ? '' : 's'} {dir === 'in' ? 'from' : 'to'} {first?.merchant ?? p.key}
        </Text>
      </View>
      <Segmented
        options={[
          { key: 'spend', label: dir === 'in' ? 'Income' : 'Spending' },
          { key: 'own', label: 'My own account' },
        ]}
        value={what}
        onChange={setWhat}
      />
      <Field label="Name to show" value={title} onChangeText={setTitle} placeholder={first?.merchant ?? ''} />
      {what === 'own' ? (
        <>
          <AccountPicker value={ownAccount} onChange={setOwnAccount} label="Moved to / from" />
          <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>Money moved between your accounts (like topping up Thndr) isn't spending or income.</Text>
        </>
      ) : (
        <>
          {dir === 'out' && <CategoryPicker value={categoryId} onChange={setCategoryId} />}
          <WalletPicker value={walletId} onChange={setWalletId} label={dir === 'in' ? 'Usually goes to (optional)' : 'Wallet it would come from (optional)'} />
        </>
      )}
      <Label style={{ marginTop: S.md }}>Recent</Label>
      {rows.slice(0, 8).map((r) => (
        <View key={r.id} style={{ flexDirection: 'row', paddingVertical: 6 }}>
          <Text style={[T.sub, { flex: 1 }]}>{formatDate(r.occurredOn)}</Text>
          <Money value={r.amount ?? 0} size="sm" color={C.text} />
        </View>
      ))}
      <Text style={[T.caption, { marginTop: S.md }]}>Future bank messages from this {dir === 'in' ? 'sender' : 'merchant'} will be pre-filled the same way.</Text>
    </Form>
  );
}
