import { eq } from 'drizzle-orm';
import { closeScreen, replaceScreen } from '../../lib/nav';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { Alert, Text, View } from 'react-native';
import { smsMessages } from '../../db/schema';
import { formatDateLong, formatTime, toISODate } from '../../domain/dates';
import { formatAmount, toInputString } from '../../domain/money';
import { SmsKind } from '../../domain/sms';
import { db } from '../../lib/db';
import { act, confirmAction, useData } from '../../lib/store';
import { transferAccount } from '../../services/ops';
import { lookups } from '../../services/queries';
import { accountFor, applyStatement, contactForMerchant, draftOf, holdPair, openLentLoans, dueIncomes, egpAmount, linkToEntry, linkToLogged, matchAlreadyLogged, matchLoggedEntry, ignoreSms, markLogged, matchOccurrence, restoreSms, setLabel, suggestionFor } from '../../services/sms';
import { systemCategoryId } from '../../services/setup';
import { cardStatus } from '../../services/card';
import { qs, SMS_KIND_LABEL } from '../../ui/format';
import { Button, ChipSelect, KV, Label, Pad, Screen, Section, Tag } from '../../ui/kit';
import { C, R, S, T } from '../../ui/theme';

const LABELS: SmsKind[] = ['purchase', 'withdrawal', 'credit', 'transfer_out', 'transfer_in', 'refund', 'statement', 'card_payment', 'card_installment', 'otp', 'info'];

export default function SmsDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const smsId = Number(id);
  const data = useData(
    (d) => {
      const m = d.select().from(smsMessages).where(eq(smsMessages.id, smsId)).get();
      if (!m) return null;
      const draft = draftOf(m);
      const card = lookups(d).activeAccounts.find((a) => a.type === 'credit_card');
      return { m, draft, rule: suggestionFor(d, draft.merchant), match: matchOccurrence(d, m), logged: matchAlreadyLogged(d, m), loggedEntry: matchLoggedEntry(d, m), dueIncomes: draft.direction > 0 ? dueIncomes(d) : [], lentLoans: draft.direction > 0 ? openLentLoans(d, draft.merchant) : [], person: contactForMerchant(d, draft.merchant), hold: m.status === 'new' ? holdPair(d, m) : null, accountId: accountFor(d, draft), L: lookups(d), cardState: card ? cardStatus(d, card.id) : null };
    },
    [smsId],
  );
  if (!data) return null;
  const { m, draft: d, rule, match, L } = data;
  const accountId = rule?.accountId ?? data.accountId;
  const date = toISODate(m.receivedAt);
  const egp = egpAmount(d);
  const amount = egp ? toInputString(egp) : '';
  const foreign = !!d.currency && d.currency !== 'EGP';
  const title = rule?.title ?? d.merchant ?? '';
  const base = { sms: m.id, amount, date, at: m.receivedAt, accountId, title, merchant: d.merchant };
  const card = L.activeAccounts.find((a) => a.type === 'credit_card');
  const bank = L.activeAccounts.find((a) => a.type === 'bank');
  const cash = L.activeAccounts.find((a) => a.type === 'cash');
  // Your own other account this transfer probably went to/came from (learned, else Thndr).
  const own = (rule?.counterAccountId ? L.account.get(rule.counterAccountId) : null) ?? L.activeAccounts.find((a) => a.type === 'brokerage') ?? null;
  const isMove = d.kind === 'transfer_out' || d.kind === 'transfer_in';
  const learnedMove = !!rule?.counterAccountId;
  const handled = m.status !== 'new';
  const repayment = data.lentLoans.find((x) => x.likely);
  const canLend = d.direction < 0 && !['statement', 'card_payment', 'card_installment'].includes(d.kind) && egp != null;

  const go = (path: string) => replaceScreen(path);
  const withdrawToCash = () => {
    if (!egp || !bank || !cash) return;
    const ok = act((t) => {
      const entryId = transferAccount(t, { fromAccountId: accountId ?? bank.id, toAccountId: cash.id, amount: egp, at: m.receivedAt, title: 'ATM withdrawal', smsId: m.id });
      // Remember ATMs that look like shops ("BM EAST CITY HOSPITAL"), so next time it's suggested first.
      markLogged(t, m.id, entryId, d.kind === 'withdrawal' ? { accountId: accountId ?? bank.id } : { accountId: accountId ?? bank.id, merchant: d.merchant, counterAccountId: cash.id });
      return entryId;
    });
    if (ok) closeScreen();
  };
  const atmLike = d.kind === 'purchase' && !d.isCard && !!cash && egp != null;
  const knownAtm = atmLike && rule?.counterAccountId === cash?.id;
  const statement = () => {
    if (!card || !d.due) return;
    if (act((t) => (applyStatement(t, m.id, card.id, d.due!), true))) closeScreen();
  };
  const payCard = () => {
    if (!egp || !card || !bank) return;
    const ok = act((t) => {
      const entryId = transferAccount(t, { fromAccountId: bank.id, toAccountId: card.id, amount: egp, at: m.receivedAt, title: 'Credit card payment', smsId: m.id });
      markLogged(t, m.id, entryId);
      return entryId;
    });
    if (ok) closeScreen();
  };
  const moveOwn = () => {
    if (!egp || !own) return;
    const home = accountId ?? bank?.id;
    if (!home) return;
    const outgoing = d.kind === 'transfer_out';
    const ok = act((t) => {
      const entryId = transferAccount(t, {
        fromAccountId: outgoing ? home : own.id,
        toAccountId: outgoing ? own.id : home,
        amount: egp,
        at: m.receivedAt,
        title: outgoing ? `To ${own.name}` : `From ${own.name}`,
        smsId: m.id,
      });
      markLogged(t, m.id, entryId, { merchant: d.merchant, counterAccountId: own.id });
      return entryId;
    });
    if (ok) closeScreen();
  };
  const doIgnore = () => act((t) => ignoreSms(t, m.id)) !== undefined && closeScreen();
  // Ignoring real money is how the app and the bank drift apart, so ask first.
  const ignore = () => {
    if (egp == null || d.direction === 0) return doIgnore();
    const le = data.loggedEntry;
    if (le && !match && !data.logged) {
      Alert.alert(
        'Already logged this?',
        `You logged "${le.title ?? 'an expense'}" for EGP ${formatAmount(le.amount)}. Link it to this message instead, so the app uses the bank's EGP ${formatAmount(egp)}.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Ignore anyway', style: 'destructive', onPress: doIgnore },
          { text: 'Link it', onPress: () => act((t) => linkToEntry(t, m.id, le.id)) && closeScreen() },
        ],
      );
      return;
    }
    confirmAction(
      `Ignore this EGP ${formatAmount(egp)} ${d.direction < 0 ? 'payment' : 'money in'}?`,
      "It won't be counted anywhere. Only ignore messages that aren't real money, like a declined charge or a hold that was refunded. If you logged it by hand, link it instead (the \"Already logged\" button), so the amounts match the bank.",
      'Ignore',
      doIgnore,
    );
  };
  const ignoreHold = () => {
    const other = data.hold;
    if (!other) return;
    if (act((t) => (ignoreSms(t, m.id), ignoreSms(t, other.id), true))) closeScreen();
  };

  const out = d.direction < 0;
  return (
    <Screen>
      <Stack.Screen options={{ title: SMS_KIND_LABEL[d.kind] }} />
      <Pad style={{ marginTop: S.sm }}>
        <Text style={T.label}>
          {m.address} · {formatDateLong(date)} · {formatTime(m.receivedAt)}
        </Text>
        <View style={{ backgroundColor: C.surface, borderRadius: R.lg, padding: S.lg, marginTop: S.sm }}>
          <Text style={[T.body, { lineHeight: 22 }]} selectable>
            {m.body}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: S.sm, marginTop: S.md, flexWrap: 'wrap' }}>
          <Tag label={`${Math.round(d.confidence * 100)}% SURE`} color={d.confidence >= 0.6 ? C.positive : C.warning} />
          {rule && <Tag label={rule.source === 'learned' ? 'REMEMBERED MERCHANT' : 'SUGGESTED'} color={C.accent} />}
          {handled && <Tag label={m.status.toUpperCase()} color={C.muted} />}
        </View>
      </Pad>

      <Section title="What the app read">
        {foreign && d.amount != null && <Line k={`Charged in ${d.currency}`} v={`${d.currency} ${(d.amount / 100).toFixed(2)}`} />}
        {egp != null && (
          <KV
            k={d.kind === 'statement' ? 'Statement balance' : d.kind === 'card_installment' ? 'Installment fee' : foreign ? 'In EGP (from your available limit)' : 'Amount'}
            v={out ? -egp : egp}
            color={d.direction > 0 ? C.positive : undefined}
          />
        )}
        {foreign && egp == null && <Line k="In EGP" v="Couldn't work it out. Enter it from the card statement." />}
        {d.installment && <Line k="Split" v={`EGP ${formatAmount(d.installment.total)} over ${d.installment.count} months · ${formatAmount(d.installment.monthly)}/month`} />}
        {d.minDue != null && <KV k="Minimum due" v={d.minDue} />}
        {d.balance != null && <KV k={d.isCard ? 'Available limit after' : 'Balance after'} v={d.balance} />}
        <Line k="Merchant" v={d.merchant} />
        <Line k="Card / account" v={d.last4 ? `•••• ${d.last4}${d.isCard ? ' (credit card)' : ''}` : null} />
        <Line k="Books to" v={accountId ? L.account.get(accountId)?.name : null} />
        {rule && <Line k={rule.source === 'learned' ? 'Usually' : 'Suggested'} v={[rule.walletId && L.wallet.get(rule.walletId)?.name, rule.categoryId && L.category.get(rule.categoryId)?.name].filter(Boolean).join(' · ') || null} />}
      </Section>

      {!handled ? (
        <Pad style={{ marginTop: S.xl, gap: S.sm }}>
          {!match && data.logged && (
            <>
              <Button
                icon="link-variant"
                title={`Already logged as ${data.logged.schedule.name} · link it`}
                onPress={() => {
                  if (act((t) => linkToLogged(t, m.id, data.logged!.occurrence.id))) closeScreen();
                }}
              />
              <Text style={[T.caption, { marginBottom: S.xs }]}>
                {egp != null && egp !== data.logged.entry.amount
                  ? `${data.logged.schedule.name} was logged as EGP ${formatAmount(data.logged.entry.amount)}. Linking corrects it to the bank's EGP ${formatAmount(egp)}.`
                  : `This payment was already logged on ${data.logged.occurrence.dueDate}. Linking it won't count it twice.`}
              </Text>
            </>
          )}
          {!match && !data.logged && data.loggedEntry && (
            <>
              <Button
                icon="link-variant"
                title={`Already logged as ${data.loggedEntry.title ?? 'an expense'} · link it`}
                onPress={() => {
                  if (act((t) => linkToEntry(t, m.id, data.loggedEntry!.id))) closeScreen();
                }}
              />
              <Text style={[T.caption, { marginBottom: S.xs }]}>
                {egp != null && egp !== data.loggedEntry.amount
                  ? `You logged EGP ${formatAmount(data.loggedEntry.amount)}. Linking corrects it to the bank's EGP ${formatAmount(egp)}.`
                  : "You already logged this payment. Linking it won't count it twice."}
              </Text>
            </>
          )}
          {match && (
            <>
              <Button
                icon="check-circle-outline"
                title={`${out ? 'Mark paid' : 'Confirm'}: ${match.schedule.name}`}
                onPress={() => go(`/confirm/${match.occurrence.id}${qs({ sms: m.id, amount, date })}`)}
              />
              {match.linked && (
                <Text style={[T.caption, { marginBottom: S.xs }]}>
                  {match.schedule.name} usually comes from this sender. Not this time? Pick another option below.
                </Text>
              )}
            </>
          )}
          {data.dueIncomes
            .filter((x) => x.occurrence.id !== match?.occurrence.id)
            .map((x) => (
              <Button
                key={x.occurrence.id}
                kind="secondary"
                icon="check-circle-outline"
                title={`It's my ${x.schedule.name}`}
                onPress={() => go(`/confirm/${x.occurrence.id}${qs({ sms: m.id, amount, date })}`)}
              />
            ))}
          {data.hold && (
            <>
              <Button icon="timer-sand" title="Temporary hold · ignore both" onPress={ignoreHold} />
              <Text style={[T.caption, { marginBottom: S.xs }]}>
                {d.merchant} charged and refunded EGP {formatAmount(d.amount ?? 0)} within a few hours, which is how card checks look. Nothing was really spent.
              </Text>
            </>
          )}
          {knownAtm && <Button icon="cash" title="Cash withdrawal (→ Cash)" onPress={withdrawToCash} />}
          {d.direction > 0 && data.lentLoans.length > 0 && (
            <>
              {data.lentLoans.slice(0, 4).map((x) => (
                <Button
                  key={x.loan.id}
                  kind={x.likely && !match ? 'primary' : 'secondary'}
                  icon="hand-coin-outline"
                  title={`${x.name} paying me back · ${formatAmount(x.outstanding)} left`}
                  onPress={() => go(`/loan/${x.loan.id}${qs({ sms: m.id, amount, date, at: m.receivedAt, accountId })}`)}
                />
              ))}
              {repayment && <Text style={[T.caption, { marginBottom: S.xs }]}>{repayment.name} has used this bank name with you before.</Text>}
            </>
          )}
          {d.kind === 'statement' && card && d.due != null && <Button icon="credit-card-check-outline" title={`Set card statement to EGP ${formatAmount(d.due)}`} onPress={statement} />}
          {d.kind === 'card_payment' && data.cardState && egp != null && egp < data.cardState.remaining && (
            <Text style={[T.sub, { color: C.negative, marginBottom: S.xs }]}>
              This covers EGP {formatAmount(egp)} of the EGP {formatAmount(data.cardState.remaining)} still owed on the statement. The rest will be charged interest unless you pay it.
            </Text>
          )}
          {isMove && own && egp != null && (
            <Button
              kind={learnedMove ? 'primary' : 'secondary'}
              icon="bank-transfer"
              title={d.kind === 'transfer_out' ? `Moved to my ${own.name}` : `Moved from my ${own.name}`}
              onPress={moveOwn}
            />
          )}
          {d.kind === 'card_payment' && !match && card && bank && egp != null && (
            <Button icon="credit-card-check-outline" title={`Card payment: ${bank.name} → ${card.name}`} onPress={payCard} />
          )}
          {d.kind === 'card_installment' && (
            <>
              <Text style={[T.sub, { marginBottom: S.xs }]}>
                The purchase is already in your wallets, so only the fee is new money spent. Statements will show the monthly installment from now on.
              </Text>
              <Button icon="arrow-up" title={`Log the EGP ${egp != null ? formatAmount(egp) : ''} fee`} onPress={() => go(`/new/expense${qs({ ...base, title: 'Card installment fee', categoryId: systemCategoryIdSafe() })}`)} />
            </>
          )}
          {d.kind === 'withdrawal' && cash && <Button kind={match ? 'secondary' : 'primary'} icon="cash" title="Cash withdrawal (→ Cash)" onPress={withdrawToCash} />}
          {(out || d.kind === 'info') && d.kind !== 'card_installment' && (
            <Button
              kind={match || data.logged || data.loggedEntry || d.kind === 'withdrawal' || learnedMove || knownAtm || data.hold ? 'secondary' : 'primary'}
              icon="arrow-up"
              title="Log as expense"
              onPress={() => go(`/new/expense${qs({ ...base, walletId: rule?.walletId, categoryId: rule?.categoryId })}`)}
            />
          )}
          {atmLike && !knownAtm && <Button kind="secondary" icon="cash" title="It was an ATM: cash withdrawal (→ Cash)" onPress={withdrawToCash} />}
          {canLend && (
            <Button
              kind="secondary"
              icon="hand-coin-outline"
              title={data.person ? `Lent it to ${data.person.name}` : 'Lent it to someone'}
              onPress={() => go(`/new/loan${qs({ mode: 'lend', sms: m.id, amount, date, at: m.receivedAt, accountId, contact: data.person?.name ?? '' })}`)}
            />
          )}
          {(d.direction > 0 || d.kind === 'info') && (
            <>
              <Button kind={match || learnedMove || repayment ? 'secondary' : 'primary'} icon="arrow-down" title={d.kind === 'refund' ? 'Log refund into a wallet' : 'Log as income'} onPress={() => go(d.kind === 'refund' ? `/new/deposit${qs({ ...base, walletId: rule?.walletId, title: title || 'Refund' })}` : `/new/income${qs(base)}`)} />
              {d.kind !== 'refund' && <Button kind="secondary" icon="plus-circle-outline" title="Add to one wallet" onPress={() => go(`/new/deposit${qs({ ...base, walletId: rule?.walletId })}`)} />}
              {d.kind !== 'refund' && !rule?.scheduleId && !match && (
                <Button kind="ghost" icon="repeat" title="Make it a recurring income" onPress={() => go(`/new/recurring-from-sms${qs({ sms: m.id, amount, title, accountId })}`)} />
              )}
            </>
          )}
          <Button kind="ghost" title="Ignore" onPress={ignore} />
        </Pad>
      ) : (
        <Pad style={{ marginTop: S.xl, gap: S.sm }}>
          {m.entryId && <Button kind="secondary" title="Open the entry" onPress={() => router.push(`/entry/${m.entryId}`)} />}
          {m.status === 'ignored' && <Button kind="secondary" title="Move back to inbox" onPress={() => act((t) => restoreSms(t, m.id))} />}
        </Pad>
      )}

      <Section title="Label it">
        <Pad>
          <Label>What kind of message is this?</Label>
          <ChipSelect wrap allowNone options={LABELS.map((k) => ({ key: k, label: SMS_KIND_LABEL[k] }))} value={(m.label as SmsKind) ?? null} onChange={(k) => act((t) => setLabel(t, m.id, k))} />
          <Text style={[T.caption, { marginTop: S.sm }]}>Labels go into the export we'll use to build exact Al Ahly parsers.</Text>
        </Pad>
      </Section>
    </Screen>
  );
}

function systemCategoryIdSafe() {
  try {
    return systemCategoryId(db, 'fees');
  } catch {
    return null;
  }
}

function Line({ k, v }: { k: string; v: string | null | undefined }) {
  if (!v) return null;
  return (
    <View style={{ flexDirection: 'row', paddingHorizontal: S.lg, paddingVertical: 10 }}>
      <Text style={[T.body, { flex: 1, color: C.muted }]}>{k}</Text>
      <Text style={[T.body, { fontWeight: '600', maxWidth: '60%' }]} numberOfLines={1}>
        {v}
      </Text>
    </View>
  );
}
