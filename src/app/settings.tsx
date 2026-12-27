import { router, Stack } from 'expo-router';
import Constants from 'expo-constants';
import React, { useState } from 'react';
import { Alert, Text } from 'react-native';
import { db } from '../lib/db';
import { exportBackup, exportCsv, pickBackup, restoreBackup } from '../lib/backup';
import { rescheduleReminders, setupNotifications } from '../lib/notifications';
import { useStore } from '../lib/store';
import { Pad, Row, Screen, Section } from '../ui/kit';
import { C, S, T } from '../ui/theme';

export default function Settings() {
  const [busy, setBusy] = useState(false);
  const wrap = (fn: () => Promise<void>) => async () => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert('Something went wrong', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const restore = wrap(async () => {
    const data = await pickBackup();
    if (!data) return;
    Alert.alert('Replace everything?', `This replaces all data on this phone with the backup from ${data.exportedAt.slice(0, 10)}. Export a backup first if unsure.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Restore',
        style: 'destructive',
        onPress: () => {
          try {
            restoreBackup(db, data);
            useStore.getState().bump();
            Alert.alert('Restored', 'Your data was restored from the backup.');
          } catch (e) {
            Alert.alert('Restore failed', e instanceof Error ? e.message : String(e));
          }
        },
      },
    ]);
  });
  const notify = wrap(async () => {
    const ok = await setupNotifications(true);
    if (ok) await rescheduleReminders(db);
    Alert.alert(ok ? 'Reminders on' : 'Reminders off', ok ? "You'll get a nudge at 10:00 on days something needs confirming." : 'Allow notifications for MoneyBunny in Android settings.');
  });
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Settings' }} />
      <Section title="Reminders" style={{ marginTop: S.sm }}>
        <Row icon="bell-outline" title="Due-date reminders" subtitle="Salary, bills and installments that need you" onPress={notify} chevron />
      </Section>
      <Section title="Widget">
        <Row icon="widgets-outline" title="Home-screen widget" subtitle="Preview and privacy" onPress={() => router.push('/widget-settings')} chevron />
      </Section>
      <Section title="Security">
        <Row icon="lock-outline" title="App lock" subtitle="PIN and fingerprint" onPress={() => router.push('/security')} chevron />
      </Section>
      <Section title="Bank messages">
        <Row icon="message-text-outline" title="SMS reading" subtitle="Senders, import and labeling export" onPress={() => router.push('/sms-settings')} chevron />
      </Section>
      <Section title="Your data">
        <Row icon="database-export-outline" title="Export backup" subtitle="Everything, as a JSON file" onPress={wrap(() => exportBackup(db))} chevron />
        <Row icon="file-delimited-outline" title="Export CSV" subtitle="All activity, for spreadsheets" onPress={wrap(() => exportCsv(db))} chevron />
        <Row icon="database-import-outline" title="Restore backup" subtitle="Replace this phone's data" onPress={restore} danger />
      </Section>
      <Pad style={{ marginTop: S.xxl }}>
        <Text style={[T.caption, { textAlign: 'center' }]}>MoneyBunny {Constants.expoConfig?.version ?? ''} · data stays on this phone</Text>
        <Text style={[T.caption, { textAlign: 'center', color: C.accent, marginTop: 4 }]}>♥</Text>
      </Pad>
    </Screen>
  );
}
