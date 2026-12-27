import { router, Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { formatMonth, monthKey, today } from '../../domain/dates';
import { useData } from '../../lib/store';
import { activity, lookups, walletDetail } from '../../services/queries';
import { EntryRow } from '../../ui/EntryRow';
import { Bar, Button, Empty, IconTile, KV, Money, Pad, Row, Screen, Section } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

export default function WalletScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const walletId = Number(id);
  const { d, L, items } = useData((db) => ({ d: walletDetail(db, walletId), L: lookups(db), items: activity(db, { walletId, limit: 60 }) }), [walletId]);
  const w = L.wallet.get(walletId);
  if (!w) return null;
  const b = d.buckets;
  const maxCat = d.byCategory[0]?.[1] ?? 0;
  return (
    <Screen>
      <Stack.Screen options={{ title: '', headerRight: () => <Text onPress={() => router.push(`/wallet/edit?id=${walletId}`)} style={[T.body, { fontWeight: '700' }]}>Edit</Text> }} />
      <View style={{ paddingHorizontal: S.lg, gap: S.sm }}>
        <IconTile icon={w.icon} color={w.color} size={56} />
        <Text style={T.h1}>{w.name}</Text>
        <Text style={T.label}>Spendable</Text>
        <Money value={d.spendable} size="hero" color={d.spendable < 0 ? C.negative : C.text} />
        <Text style={T.sub}>
          {formatMonth(monthKey(today()))}: in {fmt(d.inThisMonth)} · spent {fmt(d.spentThisMonth)}
        </Text>
      </View>
      <Pad style={{ flexDirection: 'row', gap: S.sm, marginTop: S.lg }}>
        <Button small title="Spend" icon="arrow-up" onPress={() => router.push(`/new/expense?walletId=${walletId}`)} />
        <Button small kind="secondary" title="Add cash" icon="plus" onPress={() => router.push(`/new/deposit?walletId=${walletId}`)} />
        <Button small kind="secondary" title="Move" icon="swap-horizontal" onPress={() => router.push(`/new/transfer?from=${walletId}`)} />
      </Pad>

      <Section title="Breakdown">
        <KV k="Liquid" v={b.liquid} />
        {b.pending !== 0 && <KV k="Expected income" v={b.pending} hint="Virtual until you confirm it" />}
        {b.fronted !== 0 && <KV k="Fronted to other wallets" v={b.fronted} hint="Comes back when they get income" />}
        {b.owed_internal !== 0 && <KV k="Owes other wallets" v={b.owed_internal} color={C.negative} hint="Repaid from this wallet's next income" />}
        {b.owed !== 0 && <KV k="You owe people" v={b.owed} color={C.negative} />}
        {b.lent !== 0 && <KV k="Lent out" v={b.lent} hint="Not spendable" />}
        {b.soft_invested !== 0 && <KV k="Soft invested" v={b.soft_invested} />}
        {b.hard_invested !== 0 && <KV k="Hard invested" v={b.hard_invested} hint="Locked" />}
        {d.claims.map((c) => (
          <Row
            key={`${c.bucket}-${c.walletId}`}
            tile={false}
            icon={c.bucket === 'fronted' ? 'arrow-top-right' : 'arrow-bottom-left'}
            title={c.bucket === 'fronted' ? `Backing ${L.wallet.get(c.walletId)?.name}` : `Backed by ${L.wallet.get(c.walletId)?.name}`}
            right={<Money value={Math.abs(c.amount)} size="sm" hideCurrency color={C.muted} />}
          />
        ))}
        <KV k="Total" v={d.total} />
      </Section>

      {(d.commitments.installmentsLeft > 0 || d.commitments.billsThisMonth > 0) && (
        <Section title="Committed">
          {d.commitments.billsThisMonth > 0 && <KV k="Bills left this month" v={d.commitments.billsThisMonth} />}
          {d.commitments.installmentsLeft > 0 && <KV k="Installments remaining" v={d.commitments.installmentsLeft} />}
        </Section>
      )}

      {d.byCategory.length > 0 && (
        <Section title="This month by category">
          {d.byCategory.map(([catId, v]) => {
            const c = catId ? L.category.get(catId) : null;
            return (
              <Row
                key={String(catId)}
                icon={c?.icon ?? 'help-circle-outline'}
                iconColor={w.color}
                title={c?.name ?? 'Uncategorized'}
                subtitle={<View style={{ marginTop: 6 }}><Bar value={v} max={maxCat} color={w.color} /></View>}
                right={<Money value={v} hideCurrency />}
              />
            );
          })}
        </Section>
      )}

      <Section title="Activity">
        {items.length === 0 ? <Empty icon="wallet-outline" title="No activity yet" /> : items.map((it) => <EntryRow key={it.entry.id} item={it} L={L} />)}
      </Section>
    </Screen>
  );
}

const fmt = (p: number) => Math.round(p / 100).toLocaleString('en-US');
