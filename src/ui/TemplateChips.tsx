import { router } from 'expo-router';
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { formatAmount } from '../domain/money';
import type { Lookups } from '../services/queries';
import type { Template } from '../services/templates';
import { qs } from './format';
import { Icon } from './kit';
import { C, R, S, T, tint } from './theme';

/** Opens the right form pre-filled from a template; you just check and save. */
export function openTemplate(t: Template, mode: 'push' | 'replace' = 'push') {
  const params = { amount: (t.amount / 100).toFixed(2).replace(/\.00$/, ''), title: t.title, walletId: t.walletId, categoryId: t.categoryId, accountId: t.accountId };
  const path = `${t.kind === 'income' ? '/new/income' : '/new/expense'}${qs(params)}` as never;
  if (mode === 'replace') router.replace(path);
  else router.push(path);
}

/** Horizontal row of your usual expenses/incomes. */
export function TemplateChips({ list, L, mode = 'push' }: { list: Template[]; L: Lookups; mode?: 'push' | 'replace' }) {
  if (!list.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S.sm, paddingHorizontal: S.lg }}>
      {list.map((t) => {
        const w = t.walletId ? L.wallet.get(t.walletId) : null;
        const cat = t.categoryId ? L.category.get(t.categoryId) : null;
        const color = t.kind === 'income' ? C.positive : w?.color ?? C.muted;
        return (
          <Pressable
            key={t.key}
            onPress={() => openTemplate(t, mode)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingVertical: 10, paddingHorizontal: 14, borderRadius: R.lg, backgroundColor: pressed ? C.surface2 : C.surface, maxWidth: 220 })}
          >
            <View style={{ width: 30, height: 30, borderRadius: 9, backgroundColor: tint(color.startsWith('#') ? color : '#8B949E', 0.18), alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={t.kind === 'income' ? 'arrow-down' : cat?.icon ?? w?.icon ?? 'lightning-bolt'} size={17} color={color} />
            </View>
            <View style={{ flexShrink: 1 }}>
              <Text style={[T.body, { fontWeight: '700', fontSize: 14 }]} numberOfLines={1}>
                {t.title}
              </Text>
              <Text style={T.caption} numberOfLines={1}>
                {t.fixed ? '' : '~'}
                {formatAmount(t.amount)}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
