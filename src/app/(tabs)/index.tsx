import { router } from 'expo-router';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { diffDays, formatDate, today } from '../../domain/dates';
import { useData } from '../../lib/store';
import { activity, homeSummary, lookups } from '../../services/queries';
import { upcoming } from '../../services/scheduling';
import { inboxCount } from '../../services/sms';
import { allCardIssues, cardStatus } from '../../services/card';
import { accountBalances, totalLiquid } from '../../services/core';
import { templates } from '../../services/templates';
import { cushion } from '../../services/cushion';
import { balanceIssues, cardGaps, negativeAccounts } from '../../services/bankCheck';
import { cushionVerdict } from '../../ui/cushionText';
import { TemplateChips } from '../../ui/TemplateChips';
import { formatAmount } from '../../domain/money';
import { EntryRow } from '../../ui/EntryRow';
import { SCHEDULE_ICON } from '../../ui/format';
import { Bar, Divider, Empty, Icon, Money, Pad, Row, Screen, Section } from '../../ui/kit';
import { C, S, T } from '../../ui/theme';

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function Home() {
  const insets = useSafeAreaInsets();
  const data = useData((db) => ({ s: homeSummary(db), L: lookups(db), next: upcoming(db, 14), recent: activity(db, { limit: 6 }), sms: inboxCount(db), cards: allCardIssues(db), usual: templates(db, { limit: 8 }), cush: cushion(db), drift: balanceIssues(db), gaps: cardGaps(db), negative: negativeAccounts(db), ahead: spendingAhead(db) }));
  const { s, L, next, recent, sms, cards, usual, cush, drift, gaps, negative, ahead } = data;
  const verdict = cushionVerdict(cush);
  const d = today();

  return (
    <Screen>
      <View style={{ paddingTop: insets.top + S.md, paddingHorizontal: S.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={T.h1}>{greeting()}</Text>
          <Pressable onPress={() => router.push('/settings')} hitSlop={12}>
            <Icon name="cog-outline" color={C.muted} />
          </Pressable>
        </View>
        <Pressable onPress={() => router.push('/cushion')}>
          <Text style={[T.label, { marginTop: S.xl }]}>Safe to spend</Text>
          <Money value={cush.safeToSpend} size="hero" color={cush.safeToSpend < 0 ? C.negative : C.text} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <Icon name={verdict.icon} size={16} color={verdict.color} />
            <Text style={[T.sub, { color: verdict.color, flex: 1 }]}>{verdict.text}</Text>
          </View>
        </Pressable>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: S.xl, rowGap: S.md, marginTop: S.md }}>
          <Pressable onPress={() => router.push('/wallets')}>
            <Text style={T.caption}>SPENDABLE</Text>
            <Money value={s.spendable} size="sm" color={s.spendable < 0 ? C.negative : C.text} />
          </Pressable>
          <Pressable onPress={() => router.push('/investments')}>
            <Text style={T.caption}>ACCESSIBLE</Text>
            <Money value={s.accessible} size="sm" color={C.text} />
          </Pressable>
          <Pressable onPress={() => router.push('/networth')}>
            <Text style={T.caption}>NET WORTH</Text>
            <Money value={s.netWorth} size="sm" color={C.text} />
          </Pressable>
          <Pressable onPress={() => router.push('/report')}>
            <Text style={T.caption}>SPENT THIS MONTH</Text>
            <Money value={s.spentThisMonth} size="sm" color={C.text} />
          </Pressable>
          {s.dueThisMonth.total > 0 && (
            <Pressable onPress={() => router.push('/schedules')}>
              <Text style={T.caption}>DUE THIS MONTH</Text>
              <Money value={s.dueThisMonth.total} size="sm" color={C.warning} />
            </Pressable>
          )}
          {cush.monthlyBills > 0 && (
            <Pressable onPress={() => router.push('/cushion')}>
              <Text style={T.caption}>RECURRING / MONTH</Text>
              <Money value={cush.monthlyBills} size="sm" color={C.text} />
            </Pressable>
          )}
          {s.lent > 0 && (
            <Pressable onPress={() => router.push('/contacts')}>
              <Text style={T.caption}>LENT OUT</Text>
              <Money value={s.lent} size="sm" color={C.text} />
            </Pressable>
          )}
        </View>
        {ahead && (
          <Pressable onPress={() => ahead.cardId && router.push(`/account/${ahead.cardId}`)} style={{ backgroundColor: C.surface, borderRadius: 14, padding: S.md, marginTop: S.md, gap: 4 }}>
            <Text style={[T.body, { color: C.warning }]}>You&apos;re spending ahead: EGP {formatAmount(ahead.over)} past what you have.</Text>
            <Text style={T.sub}>
              {ahead.owed > 0
                ? `Your credit card is carrying it. ${ahead.dueNow > 0 ? `EGP ${formatAmount(ahead.dueNow)} is due ${ahead.dueDate ? formatDate(ahead.dueDate) : 'on the statement date'}` : 'Nothing is due right now'}${ahead.later > 0 ? `, and EGP ${formatAmount(ahead.later)} comes due after your next statement` : ''}. Your next income pays it back first, so spend as little as you can until then.`
                : 'Your next income pays it back first, so spend as little as you can until then.'}
            </Text>
          </Pressable>
        )}
        {s.totals.pending !== 0 && (
          <Text style={[T.caption, { marginTop: S.md }]}>
            Spendable includes EGP {Math.round(s.totals.pending / 100).toLocaleString('en-US')} expected income you haven&apos;t confirmed yet. Safe to spend doesn&apos;t.
          </Text>
        )}
      </View>

      {usual.length > 0 && (
        <Section title="Your usual">
          <TemplateChips list={usual} L={L} />
        </Section>
      )}

      {(s.due.length > 0 || sms > 0 || cards.length > 0 || drift.length > 0 || gaps.length > 0 || negative.length > 0) && (
        <Section title="Needs attention">
          {cards.map((c) => (
            <Row
              key={`card-${c.cardAccountId}`}
              icon="alert-octagon"
              iconColor={C.negative}
              danger
              title={c.status === 'overdue' ? 'Credit card payment overdue' : 'Credit card not paid in full'}
              subtitle={`EGP ${formatAmount(c.remaining)} of the statement is unpaid. The bank charges interest on it.`}
              chevron
              onPress={() => router.push(`/account/${c.cardAccountId}`)}
            />
          ))}
          {drift.map((x) => (
            <Row
              key={`drift-${x.accountId}`}
              icon="scale-unbalanced"
              iconColor={C.warning}
              title={`${L.account.get(x.accountId)?.name ?? 'Account'} doesn't match your bank`}
              subtitle={
                x.kind === 'card'
                  ? `The app says you owe EGP ${formatAmount(Math.abs(x.drift))} ${x.drift > 0 ? 'less' : 'more'} than your card's messages show`
                  : `The app shows EGP ${formatAmount(Math.abs(x.drift))} ${x.drift > 0 ? 'more' : 'less'} than your bank's messages`
              }
              chevron
              onPress={() => router.push(`/account/${x.accountId}`)}
            />
          ))}
          {negative
            .filter((n) => !drift.some((x) => x.accountId === n.account.id))
            .map((n) => (
              <Row
                key={`neg-${n.account.id}`}
                icon="cash-remove"
                iconColor={C.warning}
                title={`${n.account.name} is below zero`}
                subtitle={`EGP ${formatAmount(n.balance)}. Something was logged from the wrong account, or money came in that wasn't logged.`}
                chevron
                onPress={() => router.push(`/account/${n.account.id}`)}
              />
            ))}
          {gaps.length > 0 && (
            <Row
              icon="credit-card-search-outline"
              iconColor={C.warning}
              title={`Card ${gaps.length === 1 ? 'charge' : 'charges'} without a message`}
              subtitle={`EGP ${formatAmount(Math.abs(gaps.reduce((a, g) => a + g.amount, 0)))} your bank didn't text you about, probably fees`}
              chevron
              onPress={() => router.push(`/account/${gaps[0].cardAccountId}`)}
            />
          )}
          {sms > 0 && (
            <Row
              icon="message-text-outline"
              iconColor={C.accent}
              title={`${sms} bank message${sms > 1 ? 's' : ''} to review`}
              subtitle="Confirm or label what your bank sent"
              chevron
              onPress={() => router.push('/inbox')}
            />
          )}
          {s.due.map(({ occurrence: o, schedule: sc }) => {
            const late = diffDays(o.dueDate, d);
            return (
              <Row
                key={o.id}
                icon={SCHEDULE_ICON[sc.kind]}
                iconColor={sc.kind === 'income' || sc.kind === 'investment_payout' ? C.positive : C.warning}
                title={sc.name}
                subtitle={late === 0 ? 'Due today' : late > 0 ? `Due ${formatDate(o.dueDate)} · ${late} day${late > 1 ? 's' : ''} ago` : `Due ${formatDate(o.dueDate)}`}
                right={<Money value={o.expectedAmount} hideCurrency />}
                rightSub="Tap to confirm"
                onPress={() => router.push(`/confirm/${o.id}`)}
              />
            );
          })}
        </Section>
      )}

      <Section title="Wallets" action="See all" onAction={() => router.push('/wallets')}>
        {s.wallets.map(({ wallet: w, spendable, buckets, spentThisMonth }) => (
          <Row
            key={w.id}
            icon={w.icon}
            iconColor={w.color}
            title={w.name}
            subtitle={
              <View style={{ marginTop: 6, gap: 4 }}>
                <Bar value={spentThisMonth} max={Math.max(spentThisMonth, spendable + spentThisMonth)} color={w.color} />
                <Text style={T.caption}>
                  {spentThisMonth > 0 ? `Spent ${Math.round(spentThisMonth / 100).toLocaleString('en-US')} this month` : 'Nothing spent this month'}
                  {buckets.pending ? ` · ${Math.round(buckets.pending / 100).toLocaleString('en-US')} pending` : ''}
                </Text>
              </View>
            }
            right={<Money value={spendable} color={spendable < 0 ? C.negative : C.text} hideCurrency />}
            onPress={() => router.push(`/wallet/${w.id}`)}
          />
        ))}
      </Section>

      {next.length > 0 && (
        <Section title="Coming up" action="Schedules" onAction={() => router.push('/schedules')}>
          {next.slice(0, 5).map((u) => (
            <Row
              key={`${u.schedule.id}-${u.date}`}
              icon={SCHEDULE_ICON[u.schedule.kind]}
              tile={false}
              title={u.schedule.name}
              subtitle={`${formatDate(u.date)}${u.schedule.mode === 'auto' ? ' · automatic' : ''}`}
              right={<Money value={u.amount} hideCurrency color={C.muted} />}
              onPress={() => router.push(`/schedule/${u.schedule.id}`)}
            />
          ))}
        </Section>
      )}

      <Section title="Recent" action="All activity" onAction={() => router.push('/activity')}>
        {recent.length === 0 ? (
          <Empty icon="sprout-outline" title="Nothing here yet" subtitle="Tap + to log your first expense or income." />
        ) : (
          recent.map((item) => <EntryRow key={item.entry.id} item={item} L={L} />)
        )}
      </Section>
      <Pad style={{ marginTop: S.xl }}>
        <Divider />
      </Pad>
    </Screen>
  );
}

/** When every wallet together is below zero: how far, and when the card that covers it is due. */
function spendingAhead(db: Parameters<typeof totalLiquid>[0]) {
  const liquid = totalLiquid(db);
  if (liquid >= 0) return null;
  const bal = accountBalances(db);
  const card = lookups(db).activeAccounts.find((a) => a.type === 'credit_card');
  const owed = card ? Math.max(0, -(bal.get(card.id) ?? 0)) : 0;
  const st = card ? cardStatus(db, card.id) : null;
  const dueNow = st && st.status !== 'paid' ? Math.min(owed, st.remaining) : 0;
  return { over: -liquid, cardId: card?.id ?? null, owed, dueNow, dueDate: st?.dueDate ?? null, later: Math.max(0, owed - dueNow) };
}
