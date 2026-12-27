import { router, Stack, useLocalSearchParams } from 'expo-router';
import { closeScreen } from '../../lib/nav';
import React from 'react';
import { Text, View } from 'react-native';
import type { Bucket, Posting } from '../../db/schema';
import { formatDateLong, formatTime, toISODate } from '../../domain/dates';
import { formatAmount } from '../../domain/money';
import { act, confirmAction, useData } from '../../lib/store';
import { addRefund, canReverse, reverseEntry } from '../../services/ops';
import { entryDetail, Lookups, lookups } from '../../services/queries';
import { entryIcon, entryLabel, entrySign, TYPE_LABEL } from '../../ui/format';
import { Button, Divider, IconTile, Money, Pad, Row, Screen, Section, Tag } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

const BUCKET_LABEL: Record<Bucket, string> = {
  liquid: 'Liquid',
  pending: 'Expected',
  lent: 'Lent',
  fronted: 'Fronted to',
  owed_internal: 'Owes',
  owed: 'Owed',
  soft_invested: 'Soft invested',
  hard_invested: 'Hard invested',
};

const EDITABLE: Record<string, string> = { expense: '/new/expense', income: '/new/income', deposit: '/new/deposit' };

function postingLabel(p: Posting, L: Lookups) {
  if (p.accountId) return L.account.get(p.accountId)?.name ?? 'Account';
  const w = L.wallet.get(p.walletId!)?.name ?? 'Wallet';
  const b = BUCKET_LABEL[p.bucket!];
  if (p.counterWalletId) return `${w} · ${b} ${L.wallet.get(p.counterWalletId)?.name}`;
  return `${w} · ${b}`;
}

export default function EntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData((db) => ({ d: entryDetail(db, Number(id)), L: lookups(db), can: canReverse(db, Number(id)) }), [id]);
  const { d, L, can } = data;
  if (!d) return null;
  const e = d.entry;
  const sign = entrySign(e.type);
  const wallet = e.walletId ? L.wallet.get(e.walletId) : null;
  const reversed = !!d.reversal;

  const undo = () =>
    confirmAction('Undo this?', 'A reversal entry is added so your history stays complete. Balances go back to how they were.', 'Undo', () => {
      if (act((db) => reverseEntry(db, e.id))) closeScreen();
    });
  const refund = () =>
    confirmAction('Refund the full amount?', `EGP ${formatAmount(e.amount)} goes back to ${wallet?.name}.`, 'Refund', () => {
      act((db) => addRefund(db, { walletId: e.walletId!, categoryId: e.categoryId, accountId: e.accountId!, amount: e.amount, at: Date.now(), title: `Refund · ${entryLabel(e, L)}` }));
    }, false);

  const walletPostings = d.postings.filter((p) => p.walletId);
  const accountPostings = d.postings.filter((p) => p.accountId);

  return (
    <Screen>
      <Stack.Screen options={{ title: TYPE_LABEL[e.type] }} />
      <View style={{ alignItems: 'center', paddingTop: S.lg, gap: S.sm, paddingHorizontal: S.lg }}>
        <IconTile icon={entryIcon(e, L)} color={wallet?.color ?? C.muted} size={64} />
        <Text style={[T.h2, { textAlign: 'center' }]}>{entryLabel(e, L)}</Text>
        <Money value={sign * e.amount} sign={sign > 0} size="xl" color={reversed ? C.faint : sign > 0 ? C.positive : C.text} strike={reversed} />
        <Text style={T.sub}>
          {formatDateLong(e.occurredOn)} · {formatTime(e.occurredAt)}
        </Text>
        <View style={{ flexDirection: 'row', gap: S.sm }}>
          {reversed && <Tag label={d.replacement ? 'EDITED' : 'UNDONE'} color={C.warning} />}
          {d.replaces && <Tag label="EDIT OF AN EARLIER ENTRY" color={C.muted} />}
          {d.schedule && <Tag label={d.schedule.name.toUpperCase()} color={C.accent} />}
        </View>
      </View>

      <Section>
        {wallet && <Row icon={wallet.icon} iconColor={wallet.color} title={wallet.name} subtitle="Wallet" onPress={() => router.push(`/wallet/${wallet.id}`)} />}
        {e.categoryId && <Row icon={L.category.get(e.categoryId)?.icon} title={L.category.get(e.categoryId)?.name ?? ''} subtitle="Category" />}
        {e.accountId && <Row icon={L.account.get(e.accountId)?.icon ?? 'bank'} title={L.account.get(e.accountId)?.name ?? ''} subtitle={e.toAccountId ? 'From account' : 'Account'} />}
        {e.toAccountId && <Row icon={L.account.get(e.toAccountId)?.icon ?? 'bank'} title={L.account.get(e.toAccountId)?.name ?? ''} subtitle="To account" />}
        {e.contactId && <Row icon="account" title={L.contact.get(e.contactId)?.name ?? ''} subtitle="Person" onPress={() => router.push(`/contact/${e.contactId}`)} />}
        {e.investmentId && <Row icon="chart-line" title="Investment" subtitle="Open investment" chevron onPress={() => router.push(`/investment/${e.investmentId}`)} />}
        {e.note && <Pad style={{ paddingVertical: S.md }}><Text style={T.body}>{e.note}</Text></Pad>}
      </Section>

      <Section title="What moved">
        {walletPostings.map((p) => (
          <Line key={p.id} label={postingLabel(p, L)} value={p.amount} />
        ))}
        {accountPostings.length > 0 && <Divider inset={S.lg} />}
        {accountPostings.map((p) => (
          <Line key={p.id} label={postingLabel(p, L)} value={p.amount} />
        ))}
        {d.rebalance.length > 0 && (
          <>
            <Pad style={{ marginTop: S.md }}>
              <Text style={T.label}>Fronting between wallets</Text>
            </Pad>
            {d.rebalance.filter((p) => p.bucket === 'liquid').map((p) => (
              <Line key={p.id} label={`${L.wallet.get(p.walletId!)?.name} · liquid`} value={p.amount} />
            ))}
          </>
        )}
      </Section>

      <Section title="History">
        <Line label={`Logged ${formatDateLong(toISODate(e.recordedAt))} · ${formatTime(e.recordedAt)}`} />
        {d.log.map((ev) => (
          <Line key={ev.id} label={`${ev.kind.replace(/_/g, ' ')} · ${formatDateLong(toISODate(ev.at))}`} />
        ))}
        {d.replacement && <Row icon="arrow-right" tile={false} title="See the edited version" onPress={() => router.replace(`/entry/${d.replacement!.id}`)} />}
        {d.replaces && <Row icon="arrow-left" tile={false} title="See the original" onPress={() => router.replace(`/entry/${d.replaces!.id}`)} />}
      </Section>

      {!reversed && (
        <Pad style={{ marginTop: S.xl, gap: S.sm }}>
          {EDITABLE[e.type] && can.ok && <Button kind="secondary" icon="pencil-outline" title="Edit" onPress={() => router.push(`${EDITABLE[e.type]}?edit=${e.id}` as never)} />}
          {e.type === 'expense' && e.accountId && <Button kind="secondary" icon="undo-variant" title="Refund" onPress={refund} />}
          {can.ok ? <Button kind="danger" icon="undo" title="Undo" onPress={undo} /> : <Text style={[T.caption, { textAlign: 'center' }]}>{can.reason}</Text>}
        </Pad>
      )}
    </Screen>
  );
}

function Line({ label, value }: { label: string; value?: number }) {
  return (
    <View style={{ flexDirection: 'row', paddingHorizontal: S.lg, paddingVertical: 8, gap: S.md }}>
      <Text style={[T.sub, { flex: 1, textTransform: label.startsWith('Logged') ? 'none' : undefined }]}>{label.charAt(0).toUpperCase() + label.slice(1)}</Text>
      {value != null && <Money value={value} size="sm" sign color={value > 0 ? C.positive : value < 0 ? C.text : C.muted} hideCurrency />}
    </View>
  );
}
