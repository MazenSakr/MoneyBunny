import { eq } from 'drizzle-orm';
import { closeScreen } from '../../lib/nav';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { accounts } from '../../db/schema';
import { formatAmount, parseAmount, toInputString } from '../../domain/money';
import { act, confirmAction, useData } from '../../lib/store';
import { accountBalances, AppError, now } from '../../services/core';
import { reconcileAccount } from '../../services/ops';
import { balanceCheck, cardGaps, installmentsHeld, resolveCardGap } from '../../services/bankCheck';
import { systemCategoryId } from '../../services/setup';
import { cardStatus, setStatement as saveCardStatement } from '../../services/card';
import { formatDate, formatTime, toISODate } from '../../domain/dates';
import { activity, lookups } from '../../services/queries';
import { EntryRow } from '../../ui/EntryRow';
import { ACCOUNT_TYPE_LABEL, qs } from '../../ui/format';
import { Button, Empty, Field, IconTile, Money, Pad, Screen, Section } from '../../ui/kit';
import { WalletPicker } from '../../ui/pickers';
import { C, S, T } from '../../ui/theme';

export default function AccountScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const accountId = Number(id);
  const { L, balance, items, card, check, gaps, feeCat, held } = useData(
    (db) => ({ L: lookups(db), balance: accountBalances(db).get(accountId) ?? 0, items: activity(db, { accountId, limit: 80 }), card: cardStatus(db, accountId), check: balanceCheck(db, accountId), gaps: cardGaps(db, accountId), feeCat: systemCategoryId(db, 'fees'), held: installmentsHeld(db, accountId) }),
    [accountId],
  );
  const a = L.account.get(accountId);
  const [reconciling, setReconciling] = useState(false);
  const [actual, setActual] = useState('');
  const [walletId, setWalletId] = useState<number | null>(null);
  const [statement, setStatement] = useState(a?.statementAmount ? toInputString(a.statementAmount) : '');
  const [limit, setLimit] = useState(a?.creditLimit ? toInputString(a.creditLimit) : '');
  if (!a) return null;
  const isCard = a.type === 'credit_card';

  const reconcile = () => {
    const v = parseAmount(actual);
    if (v == null || !walletId) return;
    const real = isCard ? -Math.abs(v) : v;
    const ok = act((d) => reconcileAccount(d, { accountId, actualBalance: real, walletId, at: Date.now() }) ?? true);
    if (ok) {
      setReconciling(false);
      setActual('');
    }
  };
  const saveLimit = () => {
    const v = parseAmount(limit);
    if ((v ?? null) !== (a?.creditLimit ?? null)) act((d) => d.update(accounts).set({ creditLimit: v && v > 0 ? v : null }).where(eq(accounts.id, accountId)).run());
  };
  const saveStatement = () => {
    const v = parseAmount(statement) ?? 0;
    if (v !== (a?.statementAmount ?? 0)) act((d) => saveCardStatement(d, accountId, v));
  };
  const archive = () =>
    confirmAction('Archive this account?', 'Its balance must be zero. History is kept.', 'Archive', () => {
      const ok = act((d) => {
        if ((accountBalances(d).get(accountId) ?? 0) !== 0) throw new AppError('Move the balance out first.');
        d.update(accounts).set({ archivedAt: now() }).where(eq(accounts.id, accountId)).run();
        return true;
      });
      if (ok) closeScreen();
    });

  return (
    <Screen>
      <Stack.Screen options={{ title: '' }} />
      <View style={{ paddingHorizontal: S.lg, gap: S.sm }}>
        <IconTile icon={a.icon ?? 'bank'} color={C.muted} size={56} />
        <Text style={T.h1}>{a.name}</Text>
        <Text style={T.label}>{isCard ? 'Owed on card' : 'Balance'}</Text>
        <Money value={isCard ? -balance : balance} size="hero" color={balance < 0 && !isCard ? C.negative : C.text} />
        <Text style={T.sub}>{ACCOUNT_TYPE_LABEL[a.type]}</Text>
      </View>

      {isCard && card && (
        <Pad style={{ marginTop: S.lg }}>
          {card.serious ? (
            <View style={{ backgroundColor: C.negativeSoft, borderRadius: 14, padding: S.lg, gap: S.sm }}>
              <Text style={[T.h3, { color: C.negative }]}>{card.status === 'overdue' ? `Payment overdue by ${card.daysLate} day${card.daysLate === 1 ? '' : 's'}` : 'Not paid in full'}</Text>
              <Text style={T.body}>
                EGP {formatAmount(card.remaining)} of the EGP {formatAmount(card.statement)} statement is still unpaid. The bank charges interest on the unpaid balance, so pay the rest as soon as you can.
              </Text>
              <Button title={`Pay the remaining EGP ${formatAmount(card.remaining)}`} onPress={() => router.push(`/new/transfer?mode=accounts&to=${accountId}&amount=${card.remaining / 100}` as never)} />
            </View>
          ) : (
            <Text style={[T.sub, { color: card.status === 'paid' ? C.positive : C.text }]}>
              {card.status === 'paid'
                ? 'Statement paid in full ✓'
                : `EGP ${formatAmount(card.remaining)} due${card.dueDate ? ` by ${formatDate(card.dueDate)}` : ''}. Pay it in full to avoid interest.`}
            </Text>
          )}
        </Pad>
      )}

      {isCard && (
        <Section title="Statement">
          <Pad>
            <Field label="Credit limit" value={limit} onChangeText={setLimit} keyboardType="decimal-pad" onBlur={saveLimit} placeholder="e.g. 48000" />
            <Text style={[T.caption, { marginTop: -S.sm, marginBottom: S.lg }]}>
              {held > 0
                ? `EGP ${formatAmount(held)} of it is held for installment purchases still to be billed. `
                : ''}
              With the limit, the app checks what you owe against the available limit in every card message.
            </Text>
            <Field label="Latest statement amount" value={statement} onChangeText={setStatement} keyboardType="decimal-pad" onBlur={saveStatement} placeholder="0" />
            <Text style={[T.caption, { marginTop: -S.sm }]}>Your card payment on the 25th uses this amount. Your bank's statement message fills it in from Bank messages. Paying less than this means interest.</Text>
          </Pad>
        </Section>
      )}

      {check && (
        <Section title="Bank check">
          <Pad>
            <Text style={T.sub}>
              {check.kind === 'card'
                ? `Your available limit was EGP ${formatAmount(check.bankSaid)} on ${formatDate(toISODate(check.bankSaidAt))} at ${formatTime(check.bankSaidAt)}. With a EGP ${formatAmount(check.limit ?? 0)} limit${check.held ? ` and EGP ${formatAmount(check.held)} held for installments` : ''}, you owe EGP ${formatAmount(Math.abs(check.expected))}, counting purchases that haven't posted yet.`
                : `Your bank said EGP ${formatAmount(check.bankSaid)} on ${formatDate(toISODate(check.bankSaidAt))} at ${formatTime(check.bankSaidAt)}.`}
              {check.waiting > 0 ? ` ${check.waiting} message${check.waiting === 1 ? ' is' : 's are'} still in your inbox, taken into account.` : ''}
            </Text>
            {Math.abs(check.drift) < 100 ? (
              <Text style={[T.body, { color: C.positive, marginTop: S.sm }]}>The app matches your bank ✓</Text>
            ) : (
              <>
                <Text style={[T.body, { color: C.warning, marginTop: S.sm }]}>
                  {check.kind === 'card'
                    ? `The app says you owe EGP ${formatAmount(Math.abs(check.drift))} ${check.drift > 0 ? 'less' : 'more'} than that. A card charge or fee wasn't logged, or something was logged to the card by mistake.`
                    : `The app shows EGP ${formatAmount(Math.abs(check.drift))} ${check.drift > 0 ? 'more' : 'less'} than your bank. Something was logged from the wrong account, logged twice or not logged at all.`}
                </Text>
                <Button
                  kind="secondary"
                  icon="scale-balance"
                  title={`Match the bank: ${check.kind === 'card' ? 'owe ' : ''}EGP ${formatAmount(Math.abs(check.expected))}`}
                  onPress={() => {
                    setActual(toInputString(check.kind === 'card' ? Math.abs(check.expected) : check.expected));
                    setReconciling(true);
                  }}
                />
              </>
            )}
          </Pad>
        </Section>
      )}

      {gaps.length > 0 && (
        <Section title="Charges without a message">
          <Pad>
            <Text style={[T.sub, { marginBottom: S.sm }]}>Your available limit changed by more than your messages explain. Foreign-currency fees usually show up like this, a few days after the charge.</Text>
          </Pad>
          {gaps.map((g) => (
            <Pad key={g.smsId} style={{ marginBottom: S.md, gap: S.sm }}>
              <Text style={T.body}>
                {g.amount < 0 ? 'Charged' : 'Credited'} EGP {formatAmount(Math.abs(g.amount))} between {formatDate(toISODate(g.from))} and {formatDate(toISODate(g.to))}
              </Text>
              <View style={{ flexDirection: 'row', gap: S.sm }}>
                <Button
                  small
                  icon={g.amount < 0 ? 'arrow-up' : 'arrow-down'}
                  title={g.amount < 0 ? 'Log as a fee' : 'Log as a refund'}
                  onPress={() =>
                    router.push(
                      g.amount < 0
                        ? `/new/expense${qs({ amount: toInputString(-g.amount), accountId, date: toISODate(g.to), at: g.to, title: 'Card fees', categoryId: feeCat, gap: g.smsId })}`
                        : `/new/deposit${qs({ amount: toInputString(g.amount), accountId, date: toISODate(g.to), at: g.to, title: 'Card credit', gap: g.smsId })}`,
                    )
                  }
                />
                <Button small kind="ghost" title="Dismiss" onPress={() => act((d) => resolveCardGap(d, g.smsId, 'dismissed'))} />
              </View>
            </Pad>
          ))}
        </Section>
      )}

      <Section title="Reconcile">
        <Pad>
          {reconciling ? (
            <>
              <Field label={isCard ? 'What the bank says you owe' : 'Real balance right now'} value={actual} onChangeText={setActual} keyboardType="decimal-pad" autoFocus placeholder={formatAmount(Math.abs(balance))} />
              <WalletPicker value={walletId} onChange={setWalletId} label="Book the difference to" />
              <Button title="Reconcile" onPress={reconcile} disabled={!walletId || parseAmount(actual) == null} />
            </>
          ) : (
            <Button kind="secondary" icon="scale-balance" title="Match the real balance" onPress={() => setReconciling(true)} />
          )}
        </Pad>
      </Section>

      <Section title="Activity">
        {items.length === 0 ? <Empty icon="bank-outline" title="No activity yet" /> : items.map((it) => <EntryRow key={it.entry.id} item={it} L={L} />)}
      </Section>
      <Pad style={{ marginTop: S.xl }}>
        <Button kind="danger" title="Archive account" onPress={archive} />
      </Pad>
    </Screen>
  );
}
