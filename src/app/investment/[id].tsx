import { desc, eq } from 'drizzle-orm';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { investments, valuations } from '../../db/schema';
import { diffDays, formatDate, today } from '../../domain/dates';
import { PAYOUT_LABEL } from '../../domain/investments';
import { bpToPercentString, formatAmount, parseAmount, toInputString } from '../../domain/money';
import { act, actSpend, confirmAction, useData } from '../../lib/store';
import { currentValue, principalOf, redeem, revalue, topUp } from '../../services/investments';
import { activity, lookups } from '../../services/queries';
import { EntryRow } from '../../ui/EntryRow';
import { Bar, Button, Field, IconTile, KV, Money, Pad, Screen, Section, Segmented } from '../../ui/kit';
import { AccountPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

type Action = 'none' | 'revalue' | 'redeem' | 'topup' | 'break';

export default function InvestmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const invId = Number(id);
  const data = useData((db) => {
    const inv = db.select().from(investments).where(eq(investments.id, invId)).get();
    if (!inv) return null;
    return {
      inv,
      L: lookups(db),
      principal: principalOf(db, invId),
      value: currentValue(db, invId),
      vals: db.select().from(valuations).where(eq(valuations.investmentId, invId)).orderBy(desc(valuations.id)).limit(10).all(),
      items: activity(db, { investmentId: invId }),
    };
  }, [invId]);
  const [action, setAction] = useState<Action>('none');
  const [amount, setAmount] = useState('');
  const [full, setFull] = useState<'part' | 'all'>('all');
  const [accountId, setAccountId] = useState<number | null>(null);
  if (!data) return null;
  const { inv, L, principal, value, vals, items } = data;
  const w = L.wallet.get(inv.walletId);
  const v = parseAmount(amount) ?? 0;
  const acc = accountId ?? inv.payoutAccountId ?? inv.accountId;
  const open = !inv.closedAt;

  const start = (a: Action) => {
    setAction(a);
    setAmount(a === 'revalue' || (a === 'redeem' && full === 'all') || a === 'break' ? toInputString(value) : '');
  };
  const run = () => {
    const at = Date.now();
    if (action === 'topup') {
      actSpend((d, allowShort) => topUp(d, { investmentId: invId, amount: v, at, allowShort }), () => setAction('none'));
      return;
    }
    const ok = act((d) => {
      if (action === 'revalue') return revalue(d, { investmentId: invId, value: v, on: today() }) ?? true;
      if (action === 'redeem') return redeem(d, { investmentId: invId, received: v, accountId: acc, at, full: full === 'all' });
      if (action === 'break') return redeem(d, { investmentId: invId, received: v, accountId: acc, at, full: true });
      return true;
    });
    if (ok) setAction('none');
  };
  const confirmBreak = () =>
    confirmAction('Break this bond early?', `Principal is EGP ${formatAmount(principal)}. Anything less you receive is booked as a penalty against ${w?.name}.`, 'Break it', run);

  const term = inv.maturityDate ? diffDays(inv.startDate, inv.maturityDate) : 0;
  const elapsed = inv.maturityDate ? Math.min(term, Math.max(0, diffDays(inv.startDate, today()))) : 0;

  return (
    <Screen>
      <Stack.Screen options={{ title: '' }} />
      <View style={{ paddingHorizontal: S.lg, gap: S.sm }}>
        <IconTile icon={inv.kind === 'soft' ? 'water-outline' : 'lock-outline'} color={w?.color} size={56} />
        <Text style={T.h1}>{inv.name}</Text>
        <Text style={T.sub}>
          {inv.kind === 'soft' ? 'Soft · accessible' : 'Hard · locked'} · {bpToPercentString(inv.rateBp)}% a year · {w?.name}
        </Text>
        <Text style={[T.label, { marginTop: S.md }]}>{inv.kind === 'soft' ? 'Estimated value' : 'Principal'}</Text>
        <Money value={open ? value : 0} size="hero" />
        {inv.kind === 'soft' && open && (
          <Text style={[T.sub, { color: value >= principal ? C.positive : C.negative }]}>
            {value >= principal ? '+' : '−'}EGP {formatAmount(Math.abs(value - principal))} on EGP {formatAmount(principal)} invested · returns reinvested
          </Text>
        )}
        {inv.kind === 'hard' && inv.maturityDate && (
          <View style={{ gap: 6, marginTop: S.sm }}>
            <Bar value={elapsed} max={term} height={5} color={w?.color} />
            <Text style={T.sub}>
              {formatDate(inv.startDate)} → {formatDate(inv.maturityDate)} · interest {inv.payoutEvery ? PAYOUT_LABEL[inv.payoutEvery].toLowerCase() : ''}
            </Text>
          </View>
        )}
        {!open && <Text style={[T.sub, { color: C.warning }]}>Closed</Text>}
      </View>

      {open && (
        <Pad style={{ marginTop: S.lg, flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>
          {inv.kind === 'soft' ? (
            <>
              <Button small title="Update value" icon="pencil-outline" onPress={() => start('revalue')} />
              <Button small kind="secondary" title="Add money" icon="plus" onPress={() => start('topup')} />
              <Button small kind="secondary" title="Redeem" icon="cash-refund" onPress={() => start('redeem')} />
            </>
          ) : (
            <Button small kind="secondary" title="Break early" icon="lock-open-variant-outline" onPress={() => start('break')} />
          )}
        </Pad>
      )}

      {action !== 'none' && (
        <Section>
          <Pad>
            {action === 'redeem' && (
              <Segmented
                options={[{ key: 'all', label: 'Everything' }, { key: 'part', label: 'Part of it' }]}
                value={full}
                onChange={(f) => {
                  setFull(f);
                  setAmount(f === 'all' ? toInputString(value) : '');
                }}
              />
            )}
            <Field
              label={{ revalue: 'Value today', topup: 'Amount to add', redeem: 'Amount received', break: 'Amount received', none: '' }[action]}
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              autoFocus
            />
            {(action === 'redeem' || action === 'break') && <AccountPicker value={acc} onChange={setAccountId} label="Received in" />}
            {action === 'redeem' && <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>The principal returns to {w?.name}. Profit is split by your distribution plan.</Text>}
            <View style={{ flexDirection: 'row', gap: S.sm }}>
              <Button kind="ghost" title="Cancel" onPress={() => setAction('none')} style={{ flex: 1 }} />
              <Button title="Save" onPress={action === 'break' ? confirmBreak : run} disabled={!v && action !== 'redeem'} style={{ flex: 1 }} />
            </View>
          </Pad>
        </Section>
      )}

      {inv.kind === 'soft' && vals.length > 0 && (
        <Section title="Valuations">
          {vals.map((x) => (
            <KV key={x.id} k={`${formatDate(x.on)} · ${x.reason.replace('_', ' ')}`} v={x.value} />
          ))}
        </Section>
      )}
      <Section title="Activity">
        {items.map((it) => (
          <EntryRow key={it.entry.id} item={it} L={L} />
        ))}
        {inv.kind === 'hard' && open && (
          <Pad style={{ marginTop: S.md }}>
            <Button kind="ghost" title="Payout schedule" icon="calendar-sync" onPress={() => router.push('/schedules')} />
          </Pad>
        )}
      </Section>
    </Screen>
  );
}
