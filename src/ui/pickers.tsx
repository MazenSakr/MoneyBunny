import React, { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { categories } from '../db/schema';
import { act, useData } from '../lib/store';
import { now } from '../services/core';
import { lookups } from '../services/queries';
import { Chip, ChipSelect, Icon, Label, styles as kit } from './kit';
import { C, S, T } from './theme';

export function useLookups() {
  return useData(lookups);
}

export function WalletPicker({ value, onChange, label = 'Wallet', exclude }: { value: number | null; onChange: (id: number) => void; label?: string; exclude?: number | null }) {
  const L = useLookups();
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>{label}</Label>
      <ChipSelect
        wrap
        options={L.activeWallets.filter((w) => w.id !== exclude).map((w) => ({ key: w.id, label: w.name, icon: w.icon, color: w.color }))}
        value={value}
        onChange={(k) => k != null && onChange(k)}
      />
    </View>
  );
}

export function AccountPicker({
  value,
  onChange,
  label = 'Account',
  exclude,
  types,
}: {
  value: number | null;
  onChange: (id: number) => void;
  label?: string;
  exclude?: number | null;
  types?: string[];
}) {
  const L = useLookups();
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>{label}</Label>
      <ChipSelect
        options={L.activeAccounts.filter((a) => a.id !== exclude && (!types || types.includes(a.type))).map((a) => ({ key: a.id, label: a.name, icon: a.icon ?? 'bank' }))}
        value={value}
        onChange={(k) => k != null && onChange(k)}
      />
    </View>
  );
}

/** Categories, with your usual ones for the chosen wallet first, plus inline "new category". */
export function CategoryPicker({ value, onChange, ordered }: { value: number | null; onChange: (id: number | null) => void; ordered?: number[] }) {
  const L = useLookups();
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState('');
  const rank = new Map((ordered ?? []).map((id, i) => [id, i]));
  // Your usual categories for this wallet first, then the seeded order (common ones first).
  const sorted = [...L.expenseCategories].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999) || a.id - b.id);
  const TOP = 10;
  const list = expanded ? sorted : sorted.slice(0, TOP).concat(sorted.slice(TOP).filter((c) => c.id === value));
  const save = () => {
    const n = name.trim();
    if (!n) return setAdding(false);
    const id = act((db) => db.insert(categories).values({ name: n, icon: 'tag-outline', kind: 'expense', createdAt: now() }).returning({ id: categories.id }).get().id);
    if (id) onChange(id);
    setName('');
    setAdding(false);
  };
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>Category</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>
        {list.map((c) => (
          <Chip key={c.id} label={c.name} icon={c.icon} selected={value === c.id} onPress={() => onChange(value === c.id ? null : c.id)} />
        ))}
        {!expanded && sorted.length > list.length && (
          <Pressable onPress={() => setExpanded(true)} style={[kit.chip, { borderColor: C.border, backgroundColor: 'transparent' }]}>
            <Icon name="dots-horizontal" size={16} color={C.muted} />
            <Text style={{ color: C.muted, fontWeight: '700', fontSize: 13 }}>More</Text>
          </Pressable>
        )}
        {adding ? (
          <TextInput
            autoFocus
            value={name}
            onChangeText={setName}
            onSubmitEditing={save}
            onBlur={save}
            placeholder="New category"
            placeholderTextColor={C.faint}
            style={[kit.chip, { color: C.text, width: 170, paddingVertical: 0 }]}
          />
        ) : (
          <Pressable onPress={() => setAdding(true)} style={[kit.chip, { borderColor: C.border, backgroundColor: 'transparent' }]}>
            <Icon name="plus" size={16} color={C.muted} />
            <Text style={{ color: C.muted, fontWeight: '700', fontSize: 13 }}>New</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** Type a name or tap someone you've used before. */
export function ContactInput({ value, onChange, label = 'Who' }: { value: string; onChange: (s: string) => void; label?: string }) {
  const L = useLookups();
  const q = value.trim().toLowerCase();
  const matches = L.contacts.filter((c) => !c.archivedAt && (!q || c.name.toLowerCase().includes(q)) && c.name.toLowerCase() !== q).slice(0, 8);
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>{label}</Label>
      <TextInput value={value} onChangeText={onChange} placeholder="Name" placeholderTextColor={C.faint} selectionColor={C.accent} style={kit.input} />
      {matches.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, marginTop: S.sm }}>
          {matches.map((c) => (
            <Chip key={c.id} label={c.name} icon="account" onPress={() => onChange(c.name)} />
          ))}
        </View>
      )}
    </View>
  );
}

export function ModeToggle({ value, onChange, autoLabel = 'Automatic', confirmLabel = 'Ask me to confirm' }: { value: 'auto' | 'confirm'; onChange: (v: 'auto' | 'confirm') => void; autoLabel?: string; confirmLabel?: string }) {
  return (
    <View style={{ marginBottom: S.lg }}>
      <Label>When it's due</Label>
      <ChipSelect
        options={[
          { key: 'confirm' as const, label: confirmLabel, icon: 'check-circle-outline' },
          { key: 'auto' as const, label: autoLabel, icon: 'flash-outline' },
        ]}
        value={value}
        onChange={(k) => k && onChange(k)}
      />
      <Text style={[T.caption, { marginTop: S.sm }]}>
        {value === 'auto' ? 'Posted on its own on the due date.' : 'Shows up in Needs attention so you can confirm or edit the amount.'}
      </Text>
    </View>
  );
}
