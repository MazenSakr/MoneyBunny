import { desc, eq } from 'drizzle-orm';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { installmentPlans, occurrences, schedules } from '../../db/schema';
import { formatDate } from '../../domain/dates';
import { describeRule, parseRule } from '../../domain/recurrence';
import { useData } from '../../lib/store';
import { lookups } from '../../services/queries';
import { expectedAmount, upcoming } from '../../services/scheduling';
import { SCHEDULE_ICON, SCHEDULE_LABEL } from '../../ui/format';
import { Bar, Button, IconTile, Money, Pad, Row, Screen, Section, Tag } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

const STATUS = { due: 'Due', confirmed: 'Done', written_off: 'Written off', skipped: 'Skipped' } as const;

export default function ScheduleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData((db) => {
    const s = db.select().from(schedules).where(eq(schedules.id, Number(id))).get();
    if (!s) return null;
    return {
      s,
      L: lookups(db),
      plan: s.installmentPlanId ? db.select().from(installmentPlans).where(eq(installmentPlans.id, s.installmentPlanId)).get() : null,
      past: db.select().from(occurrences).where(eq(occurrences.scheduleId, s.id)).orderBy(desc(occurrences.dueDate)).all(),
      next: upcoming(db, 400).filter((u) => u.schedule.id === s.id).slice(0, 6),
      amount: expectedAmount(db, s, 0),
    };
  }, [id]);
  if (!data) return null;
  const { s, L, past, next, plan } = data;
  const paid = past.filter((o) => o.status === 'confirmed').length;
  return (
    <Screen>
      <Stack.Screen options={{ title: '' }} />
      <View style={{ paddingHorizontal: S.lg, gap: S.sm }}>
        <IconTile icon={SCHEDULE_ICON[s.kind]} color={s.kind === 'income' ? C.positive : C.warning} size={56} />
        <Text style={T.h1}>{s.name}</Text>
        <Text style={T.sub}>
          {SCHEDULE_LABEL[s.kind]} · {describeRule(parseRule(s.rule))}
        </Text>
        <View style={{ flexDirection: 'row', gap: S.sm }}>
          <Tag label={s.mode === 'auto' ? 'AUTOMATIC' : 'ASKS TO CONFIRM'} color={C.accent} />
          {s.archivedAt && <Tag label="STOPPED" color={C.warning} />}
        </View>
        {s.walletId && <Text style={T.sub}>From {L.wallet.get(s.walletId)?.name}{s.accountId ? ` · ${L.account.get(s.accountId)?.name}` : ''}</Text>}
      </View>
      {plan && s.count && (
        <Pad style={{ marginTop: S.lg, gap: S.sm }}>
          <Text style={T.sub}>
            {paid} of {s.count} paid · total {fmt(plan.total)}
            {plan.downPayment ? ` (down payment ${fmt(plan.downPayment)})` : ''}
          </Text>
          <Bar value={paid} max={s.count} height={5} />
        </Pad>
      )}
      {next.length > 0 && (
        <Section title="Next">
          {next.map((u) => (
            <Row key={u.date} tile={false} icon="calendar-blank-outline" title={formatDate(u.date)} right={<Money value={u.amount} hideCurrency color={C.muted} />} />
          ))}
        </Section>
      )}
      {past.length > 0 && (
        <Section title="History">
          {past.map((o) => (
            <Row
              key={o.id}
              tile={false}
              icon={o.status === 'confirmed' ? 'check-circle' : o.status === 'due' ? 'clock-outline' : 'close-circle-outline'}
              iconColor={o.status === 'confirmed' ? C.positive : o.status === 'due' ? C.warning : C.faint}
              title={formatDate(o.dueDate)}
              subtitle={STATUS[o.status]}
              right={<Money value={o.expectedAmount} hideCurrency color={C.muted} />}
              onPress={() => (o.status === 'due' ? router.push(`/confirm/${o.id}`) : o.entryId ? router.push(`/entry/${o.entryId}`) : undefined)}
            />
          ))}
        </Section>
      )}
      {!s.archivedAt && (
        <Pad style={{ marginTop: S.xl }}>
          <Button kind="secondary" icon="pencil-outline" title="Edit" onPress={() => router.push(`/new/schedule?id=${s.id}`)} />
        </Pad>
      )}
    </Screen>
  );
}

const fmt = (p: number) => Math.round(p / 100).toLocaleString('en-US');
