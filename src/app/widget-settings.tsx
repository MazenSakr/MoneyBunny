import { Stack } from 'expo-router';
import React from 'react';
import { Platform, Text, View } from 'react-native';
import { WidgetPreview } from 'react-native-android-widget';
import { act, useData } from '../lib/store';
import { setWidgetHideAmounts, widgetData } from '../services/widgetData';
import { Pad, Screen, Section, SwitchRow } from '../ui/kit';
import { C, S, T } from '../ui/theme';
import { MoneyBunnyWidget } from '../widget/MoneyBunnyWidget';

export default function WidgetSettings() {
  const data = useData(widgetData);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Home-screen widget' }} />
      <Pad>
        <Text style={T.sub}>
          Long-press your home screen, tap Widgets, find MoneyBunny and drag it out. Make it taller to see your wallets. It refreshes whenever you change something here, and every 30 minutes.
        </Text>
      </Pad>
      {Platform.OS === 'android' && (
        <Section title="Preview">
          <View style={{ alignItems: 'center', gap: S.lg }}>
            <WidgetPreview renderWidget={({ width, height }) => <MoneyBunnyWidget data={data} width={width} height={height} />} width={180} height={150} />
            <WidgetPreview renderWidget={({ width, height }) => <MoneyBunnyWidget data={data} width={width} height={height} />} width={320} height={300} />
          </View>
        </Section>
      )}
      <Section title="Privacy">
        <Pad>
          <SwitchRow
            title="Hide amounts on the widget"
            subtitle="The widget sits outside your app lock. Turn this on to show •••• instead of numbers."
            value={data.hideAmounts}
            onChange={(v) => act((d) => setWidgetHideAmounts(d, v))}
          />
          <Text style={[T.caption, { marginTop: S.sm, color: C.faint }]}>It's only on your home screen, never the lock screen.</Text>
        </Pad>
      </Section>
    </Screen>
  );
}
