import { router } from 'expo-router';
import React from 'react';
import { Text } from 'react-native';
import { Pad, Row, Screen, Section } from '../../ui/kit';
import { useData } from '../../lib/store';
import { lookups } from '../../services/queries';
import { templates } from '../../services/templates';
import { openLentLoans } from '../../services/sms';
import { formatAmount } from '../../domain/money';
import { TemplateChips } from '../../ui/TemplateChips';
import { C, S, T } from '../../ui/theme';

const go = (path: string) => () => router.replace(path as never);

export default function AddSheet() {
  const { usual, L, lent } = useData((db) => ({ usual: templates(db, { limit: 8 }), L: lookups(db), lent: openLentLoans(db) }));
  return (
    <Screen bottomInset={40}>
      {usual.length > 0 && (
        <Section title="Your usual" style={{ marginTop: S.sm }}>
          <TemplateChips list={usual} L={L} mode="replace" />
        </Section>
      )}
      <Section style={{ marginTop: S.sm }}>
        <Row icon="arrow-up-bold" iconColor={C.accent} title="Expense" subtitle="Spend from a wallet" onPress={go('/new/expense')} />
        <Row icon="arrow-down-bold" iconColor={C.positive} title="Income" subtitle="Split across wallets by your plan" onPress={go('/new/income')} />
        <Row icon="plus-circle-outline" iconColor={C.positive} title="Add cash to a wallet" subtitle="Skips the plan" onPress={go('/new/deposit')} />
        <Row icon="swap-horizontal" iconColor="#58A6FF" title="Transfer" subtitle="Between wallets or accounts" onPress={go('/new/transfer')} />
      </Section>
      <Section title="People">
        <Row icon="hand-coin-outline" iconColor="#E3B341" title="Lend money" subtitle="Taken from all wallets proportionally" onPress={go('/new/loan?mode=lend')} />
        {lent.map((x) => (
          <Row key={x.loan.id} icon="hand-coin" iconColor={C.positive} title={`${x.name} paid me back`} subtitle={`EGP ${formatAmount(x.outstanding)} still owed`} onPress={go(`/loan/${x.loan.id}`)} />
        ))}
        <Row icon="account-arrow-left-outline" iconColor="#E3B341" title="Someone paid for me" subtitle="Expense you owe back" onPress={go('/new/expense?paidBy=1')} />
        <Row icon="cash-plus" iconColor="#E3B341" title="Borrow cash" onPress={go('/new/loan?mode=borrow')} />
      </Section>
      <Section title="Plans">
        <Row icon="calendar-sync" iconColor={C.warning} title="Recurring bill" onPress={go('/new/schedule?kind=bill')} />
        <Row icon="cash-sync" iconColor={C.positive} title="Recurring income" onPress={go('/new/schedule?kind=income')} />
        <Row icon="calendar-month-outline" iconColor={C.warning} title="Installment plan" subtitle="With an optional down payment" onPress={go('/new/installment')} />
        <Row icon="chart-line" iconColor="#39C5CF" title="Invest" subtitle="Soft fund or hard bond" onPress={go('/new/invest')} />
      </Section>
      <Pad style={{ marginTop: S.xl }}>
        <Text style={T.caption}>Everything you log is append-only. Edits and undos keep the full history.</Text>
      </Pad>
    </Screen>
  );
}
