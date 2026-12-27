import React, { useMemo, useState } from 'react';
import { SectionList, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatDateLong } from '../../domain/dates';
import { useData } from '../../lib/store';
import { activity, ActivityFilter, lookups } from '../../services/queries';
import { EntryRow } from '../../ui/EntryRow';
import { ChipSelect, Empty, Icon, styles as kit } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

type Kind = 'all' | 'spending' | 'income' | 'moves' | 'loans' | 'invest';
const KINDS: Record<Kind, ActivityFilter['types']> = {
  all: undefined,
  spending: ['expense', 'refund'],
  income: ['income', 'payout', 'deposit', 'income_writeoff'],
  moves: ['transfer_wallet', 'transfer_account', 'rollover', 'adjustment', 'opening_balance'],
  loans: ['lend', 'lend_repay', 'lend_writeoff', 'owe', 'owe_repay', 'owe_forgiven'],
  invest: ['invest', 'redeem', 'payout', 'maturity'],
};

export default function Activity() {
  const insets = useSafeAreaInsets();
  const [kind, setKind] = useState<Kind>('all');
  const [walletId, setWalletId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const { items, L } = useData((db) => ({ items: activity(db, { types: KINDS[kind], walletId: walletId ?? undefined, search: search.trim() || undefined, limit: 500 }), L: lookups(db) }), [kind, walletId, search]);
  const sections = useMemo(() => {
    const map = new Map<string, typeof items>();
    for (const it of items) {
      const k = it.entry.occurredOn;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(it);
    }
    return [...map.entries()].map(([title, data]) => ({ title, data }));
  }, [items]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ paddingTop: insets.top + S.md, paddingHorizontal: S.lg, gap: S.md, paddingBottom: S.sm }}>
        <Text style={T.h1}>Activity</Text>
        <View style={[kit.input, { flexDirection: 'row', alignItems: 'center', gap: S.sm }]}>
          <Icon name="magnify" size={20} color={C.muted} />
          <TextInput value={search} onChangeText={setSearch} placeholder="Search titles and notes" placeholderTextColor={C.faint} style={{ flex: 1, color: C.text, fontSize: 15 }} />
        </View>
        <ChipSelect
          options={[
            { key: 'all' as Kind, label: 'All' },
            { key: 'spending' as Kind, label: 'Spending' },
            { key: 'income' as Kind, label: 'Income' },
            { key: 'moves' as Kind, label: 'Transfers' },
            { key: 'loans' as Kind, label: 'Loans' },
            { key: 'invest' as Kind, label: 'Investments' },
          ]}
          value={kind}
          onChange={(k) => setKind(k ?? 'all')}
        />
        <ChipSelect allowNone options={L.activeWallets.map((w) => ({ key: w.id, label: w.name, icon: w.icon, color: w.color }))} value={walletId} onChange={setWalletId} />
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(it) => String(it.entry.id)}
        renderItem={({ item }) => <EntryRow item={item} L={L} showDate={false} />}
        renderSectionHeader={({ section }) => (
          <Text style={[T.label, { backgroundColor: C.bg, paddingHorizontal: S.lg, paddingTop: S.lg, paddingBottom: S.xs }]}>{formatDateLong(section.title)}</Text>
        )}
        stickySectionHeadersEnabled
        ListEmptyComponent={<Empty icon="text-box-search-outline" title="No activity" subtitle="Nothing matches these filters." />}
        contentContainerStyle={{ paddingBottom: 120 }}
      />
    </View>
  );
}
