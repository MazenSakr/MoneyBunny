import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { parts } from '../domain/dates';
import { formatAmount } from '../domain/money';
import type { DB } from '../services/core';
import { upcoming } from '../services/scheduling';

const CHANNEL = 'reminders';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export async function setupNotifications(ask: boolean): Promise<boolean> {
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Reminders',
      importance: AndroidImportance.DEFAULT,
      lightColor: '#FF2D87',
    });
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!ask) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

const VERB: Record<string, string> = {
  income: 'is due. Confirm when it lands.',
  investment_payout: 'should be paid today.',
  investment_maturity: 'matures today.',
  bill: 'is due today.',
  installment: 'installment is due today.',
  card_payment: 'is due today.',
};

let replanning: Promise<void> | null = null;

/**
 * Re-plans local reminders for confirm-mode items in the next 30 days.
 * Each reminder has a fixed id (schedule + date), so planning twice replaces rather
 * than duplicates, and only reminders that are no longer wanted are cancelled.
 * Runs one at a time (app start and resume can overlap).
 */
export function rescheduleReminders(db: DB): Promise<void> {
  if (replanning) return replanning;
  replanning = replan(db).finally(() => {
    replanning = null;
  });
  return replanning;
}

async function replan(db: DB) {
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    const items = upcoming(db, 30)
      .filter((u) => u.schedule.mode === 'confirm')
      .slice(0, 40);
    const wanted = new Map(items.map((u) => [`mb-${u.schedule.id}-${u.date}`, u]));
    const existing = await Notifications.getAllScheduledNotificationsAsync();
    for (const n of existing) {
      if (!wanted.has(n.identifier)) await Notifications.cancelScheduledNotificationAsync(n.identifier);
    }
    for (const [identifier, u] of wanted) {
      const { y, m, d } = parts(u.date);
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: `${u.schedule.name}${u.amount ? ` · EGP ${formatAmount(u.amount)}` : ''}`,
          body: `${u.schedule.name} ${VERB[u.schedule.kind] ?? 'is due.'}`,
          data: { url: '/' },
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(y, m - 1, d, 10, 0, 0), channelId: CHANNEL },
      });
    }
  } catch (e) {
    console.warn('Could not schedule reminders', e);
  }
}
