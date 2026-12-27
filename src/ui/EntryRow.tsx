import { router } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import type { ActivityItem, Lookups } from '../services/queries';
import { formatDate, formatTime } from '../domain/dates';
import { entryIcon, entryLabel, entrySign, TYPE_LABEL } from './format';
import { Money, Row, Tag } from './kit';
import { C, T } from './theme';

export function EntryRow({ item, L, showDate = true }: { item: ActivityItem; L: Lookups; showDate?: boolean }) {
  const e = item.entry;
  const sign = entrySign(e.type);
  const wallet = e.walletId ? L.wallet.get(e.walletId) : null;
  const delta = item.delta;
  // Within a wallet/account view show the effect there; otherwise the gross amount with direction.
  const value = delta != null && delta !== 0 ? delta : sign === 0 ? e.amount : sign * e.amount;
  const neutral = !(delta != null && delta !== 0) && sign === 0;
  const color = item.reversed || neutral ? C.faint : value > 0 ? C.positive : value < 0 ? C.text : C.muted;
  const sub = [
    showDate ? `${formatDate(e.occurredOn)} · ${formatTime(e.occurredAt)}` : formatTime(e.occurredAt),
    e.type === 'expense' && wallet ? wallet.name : !entryLabel(e, L).toLowerCase().startsWith(TYPE_LABEL[e.type].toLowerCase()) ? TYPE_LABEL[e.type] : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Row
      icon={entryIcon(e, L)}
      iconColor={wallet?.color ?? (sign > 0 ? C.positive : C.muted)}
      title={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={[T.body, { fontWeight: '600', flexShrink: 1 }, item.reversed && { textDecorationLine: 'line-through', color: C.faint }]} numberOfLines={1}>
            {entryLabel(e, L)}
          </Text>
          {item.reversed && <Tag label="UNDONE" />}
          {e.replacesEntryId && !item.reversed && <Tag label="EDITED" />}
        </View>
      }
      subtitle={sub}
      right={<Money value={value} sign={value > 0 && !neutral} color={color} strike={item.reversed} hideCurrency />}
      onPress={() => router.push(`/entry/${e.id}`)}
    />
  );
}
