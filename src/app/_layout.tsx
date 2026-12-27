import { DarkTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Share, Text, View } from 'react-native';
import { db, initDb } from '../lib/db';
import { rescheduleReminders, setupNotifications } from '../lib/notifications';
import { syncSms } from '../lib/smsSync';
import { seedDemoSms } from '../lib/demo';
import { useStore } from '../lib/store';
import { GRACE_MS, lockEnabled } from '../lib/lock';
import { LockScreen } from '../ui/LockScreen';
import { scheduleWidgetUpdate, updateWidgetNow } from '../lib/widget';
import { installCrashRecorder, takeLastCrash } from '../lib/crash';
import { catchUp } from '../services/scheduling';
import { isOnboarded, migrate, seed } from '../services/setup';
import { C, T } from '../ui/theme';

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, primary: C.accent, background: C.bg, card: C.bg, text: C.text, border: C.border, notification: C.accent },
};

function refresh() {
  if (!isOnboarded(db)) return;
  catchUp(db);
  useStore.getState().bump();
  rescheduleReminders(db);
  syncSms(db)
    .then((r) => r.added > 0 && useStore.getState().bump())
    .catch((e) => console.warn('SMS sync failed', e));
}

export default function RootLayout() {
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [locked, setLocked] = useState(false);
  // When the app went to the background (to re-lock after the grace period).
  const backgroundAt = useRef<number | null>(null);
  // The fingerprint prompt can briefly background the app; don't treat that as leaving.
  const authenticating = useRef(false);
  // Remembered for crash reports ("which screen were you on?").
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(C.bg).catch(() => {});
    initDb()
      .then(() => {
        migrate(db);
        installCrashRecorder(db, () => pathRef.current);
        seed(db);
        seedDemoSms(db);
        refresh();
        return lockEnabled().catch(() => false);
      })
      .then((on) => {
        setLocked(!!on);
        setReady(true);
        scheduleWidgetUpdate(0);
        const crash = takeLastCrash(db);
        if (crash?.fatal)
          Alert.alert('MoneyBunny closed unexpectedly', `Last time, on ${crash.path}: ${crash.message}\n\nYour data is safe. Sharing the details helps fix it.`, [
            { text: 'Dismiss', style: 'cancel' },
            { text: 'Share details', onPress: () => Share.share({ message: JSON.stringify(crash, null, 1) }).catch(() => {}) },
          ]);
        setupNotifications(false).catch(() => {});
      })
      .catch((e) => {
        console.error(e);
        setError(e instanceof Error ? e.message : String(e));
      });
    // Catch up schedules (due incomes, auto bills, rollovers) whenever the app comes back.
    // Keep the home-screen widget in sync with every change (batched).
    const unsubscribe = useStore.subscribe(() => scheduleWidgetUpdate());
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') updateWidgetNow().catch(() => {});
      if (s === 'background' && !authenticating.current) backgroundAt.current = Date.now();
      if (s === 'active') {
        const away = backgroundAt.current;
        backgroundAt.current = null;
        if (away && Date.now() - away > GRACE_MS)
          lockEnabled()
            .then((on) => on && setLocked(true))
            .catch(() => {});
        try {
          refresh();
        } catch (e) {
          console.error(e);
        }
      }
    });
    return () => {
      sub.remove();
      unsubscribe();
    };
  }, []);

  if (error)
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: 'center', padding: 24 }}>
        <Text style={T.h2}>MoneyBunny couldn't start</Text>
        <Text style={[T.sub, { marginTop: 8 }]}>{error}</Text>
      </View>
    );
  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  return (
    <ThemeProvider value={theme}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: C.bg },
          headerTintColor: C.text,
          headerShadowVisible: false,
          headerTitleStyle: { fontWeight: '800' },
          contentStyle: { backgroundColor: C.bg },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="new/index" options={{ title: 'Add', presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="confirm/[id]" options={{ title: 'Confirm', presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="inbox/index" options={{ title: 'Bank messages' }} />
      </Stack>
      {locked && (
        <LockScreen
          onUnlock={() => setLocked(false)}
          onAuthStart={() => (authenticating.current = true)}
          onAuthEnd={() => {
            authenticating.current = false;
            backgroundAt.current = null;
          }}
        />
      )}
    </ThemeProvider>
  );
}
