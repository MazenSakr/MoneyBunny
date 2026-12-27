import { router, Stack } from 'expo-router';
import React from 'react';
import { ScheduleKind } from '../db/schema';
import { formatDate } from '../domain/dates';
import { describeRule, parseRule } from '../domain/recurrence';
import { useData } from '../lib/store';
import { allSchedules } from '../services/queries';
import { expectedAmount, nextDue } from '../services/scheduling';
import { SCHEDULE_ICON } from '../ui/format';
import { Button, Empty, Money, Pad, Row, Screen, Section, Tag } from '../ui/kit';
import { C, S } from '../ui/theme';

const TITLES: Record<ScheduleKind, string> = {
  income: 'Income',
  bill: 'Bills',
  installment: 'Installments',
  card_payment: 'Credit card',
  investment_payout: 'Investment returns',
  investment_maturity: 'Maturities',
};
const ORDER: ScheduleKind[] = ['income', 'bill', 'installment', 'card_payment', 'investment_payout', 'investment_maturity'];

export default function Schedules() {
  const rows = useData((db) =>
    allSchedules(db).map((s) => {
      const n = s.archivedAt ? null : nextDue(db, s);
      return { s, next: n, amount: n ? expectedAmount(db, s, n.seq) : s.amount };
    }),
  );
  const active = rows.filter((r) => !r.s.archivedAt);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Schedules' }} />
      {active.length === 0 && <Empty icon="calendar-blank-outline" title="No schedules" subtitle="Add recurring income, bills and installments so they show up on their own." />}
      {ORDER.map((kind) => {
        const list = active.filter((r) => r.s.kind === kind);
        if (!list.length) return null;
        return (
          <Section key={kind} title={TITLES[kind]}>
            {list.map(({ s, next, amount }) => (
              <Row
                key={s.id}
                icon={SCHEDULE_ICON[kind]}
                iconColor={kind === 'income' || kind === 'investment_payout' ? C.positive : C.warning}
                title={s.name}
                subtitle={`${describeRule(parseRule(s.rule))}${next ? ` · next ${formatDate(next.date)}` : ' · finished'}`}
                right={<Money value={amount} hideCurrency />}
                rightSub={s.mode === 'auto' ? <Tag label="AUTO" color={C.accent} /> : undefined}
                onPress={() => router.push(`/schedule/${s.id}`)}
              />
            ))}
          </Section>
        );
      })}
      <Pad style={{ marginTop: S.xl, gap: S.sm }}>
        <Button kind="secondary" icon="cash-sync" title="Recurring income" onPress={() => router.push('/new/schedule?kind=income')} />
        <Button kind="secondary" icon="receipt" title="Recurring bill" onPress={() => router.push('/new/schedule?kind=bill')} />
        <Button kind="secondary" icon="calendar-month-outline" title="Installment plan" onPress={() => router.push('/new/installment')} />
        <Button kind="secondary" icon="credit-card-check-outline" title="Card payment" onPress={() => router.push('/new/schedule?kind=card_payment')} />
      </Pad>
    </Screen>
  );
}
