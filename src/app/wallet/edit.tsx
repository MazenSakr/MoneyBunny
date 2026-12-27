import { eq } from 'drizzle-orm';
import { closeScreen } from '../../lib/nav';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { wallets } from '../../db/schema';
import { db } from '../../lib/db';
import { act, confirmAction } from '../../lib/store';
import { AppError, logAudit, now, totalOf, walletBuckets } from '../../services/core';
import { activePlan } from '../../services/plan';
import { Button, ChipSelect, Field, Form, Icon, Label } from '../../ui/kit';
import { useLookups } from '../../ui/pickers';
import { C, S, T, WALLET_COLORS, WALLET_ICONS } from '../../ui/theme';

export default function WalletEdit() {
  const p = useLocalSearchParams<{ id?: string }>();
  const existing = p.id ? db.select().from(wallets).where(eq(wallets.id, Number(p.id))).get() : undefined;
  const L = useLookups();
  const [name, setName] = useState(existing?.name ?? '');
  const [icon, setIcon] = useState(existing?.icon ?? 'wallet');
  const [color, setColor] = useState(existing?.color ?? WALLET_COLORS[0]);
  const [rollover, setRollover] = useState<number | null>(existing?.rolloverToWalletId ?? null);
  const [role, setRole] = useState<'everyday' | 'essential' | 'reserve'>(existing?.role ?? 'everyday');

  const save = () => {
    const ok = act((d) => {
      if (!name.trim()) throw new AppError('Give the wallet a name.');
      const values = { name: name.trim(), icon, color, rolloverToWalletId: rollover, role };
      if (existing) {
        d.update(wallets).set(values).where(eq(wallets.id, existing.id)).run();
        logAudit(d, 'wallets', existing.id, existing, values);
        return existing.id;
      }
      const id = d.insert(wallets).values({ ...values, sort: L.wallets.length, createdAt: now() }).returning({ id: wallets.id }).get().id;
      logAudit(d, 'wallets', id, null, values);
      return id;
    });
    if (ok) closeScreen();
  };

  const archive = () =>
    confirmAction('Archive this wallet?', 'It must be empty and not part of the distribution plan. History is kept.', 'Archive', () => {
      const ok = act((d) => {
        const total = totalOf(walletBuckets(d).get(existing!.id)!);
        if (total !== 0) throw new AppError('Move everything out of this wallet first.');
        if (activePlan(d).lines.some((l) => l.walletId === existing!.id)) throw new AppError('Remove it from the distribution plan first.');
        d.update(wallets).set({ archivedAt: now() }).where(eq(wallets.id, existing!.id)).run();
        return true;
      });
      if (ok) router.dismissTo('/wallets');
    });

  return (
    <Form onSave={save} saveLabel={existing ? 'Save' : 'Create wallet'} extra={existing ? <Button kind="danger" title="Archive wallet" onPress={archive} /> : undefined}>
      <Stack.Screen options={{ title: existing ? 'Edit wallet' : 'New wallet' }} />
      <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Travel" autoFocus={!existing} />
      <Label>Color</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, marginBottom: S.lg }}>
        {WALLET_COLORS.map((c) => (
          <Pressable key={c} onPress={() => setColor(c)} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderWidth: 3, borderColor: color === c ? C.text : 'transparent' }} />
        ))}
      </View>
      <Label>Icon</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, marginBottom: S.lg }}>
        {WALLET_ICONS.map((i) => (
          <Pressable key={i} onPress={() => setIcon(i)} style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: icon === i ? color : C.surface }}>
            <Icon name={i} color={icon === i ? C.bg : C.muted} />
          </Pressable>
        ))}
      </View>
      <Label>Role</Label>
      <ChipSelect
        options={[
          { key: 'everyday' as const, label: 'Everyday' },
          { key: 'essential' as const, label: 'Essentials' },
          { key: 'reserve' as const, label: 'Reserve' },
        ]}
        value={role}
        onChange={(k) => k && setRole(k)}
      />
      <Text style={[T.caption, { marginTop: S.sm, marginBottom: S.lg }]}>
        {role === 'reserve'
          ? 'Savings-like money. Safe to spend only uses it as a last resort.'
          : role === 'essential'
            ? "Everyday money whose usual spending you'd still need if income were late (e.g. groceries, rent)."
            : 'Regular spending money.'}
      </Text>
      <Label>Monthly rollover</Label>
      <ChipSelect
        allowNone
        options={L.activeWallets.filter((w) => w.id !== existing?.id).map((w) => ({ key: w.id, label: w.name, icon: w.icon, color: w.color }))}
        value={rollover}
        onChange={setRollover}
      />
      <Text style={[T.caption, { marginTop: S.sm }]}>
        {rollover ? `On the 1st of every month, whatever liquid cash is left here moves to ${L.wallet.get(rollover)?.name}.` : 'Off. Leftover money stays in this wallet.'}
      </Text>
    </Form>
  );
}
