import { Redirect, router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { db } from '../../lib/db';
import { isOnboarded } from '../../services/setup';
import { Icon } from '../../ui/kit';
import { C } from '../../ui/theme';

export default function TabsLayout() {
  // Android draws the app edge-to-edge: lift the tab bar above the system gesture/nav bar.
  const insets = useSafeAreaInsets();
  if (!isOnboarded(db)) return <Redirect href="/onboarding" />;
  const icon = (name: string) =>
    function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
      return <Icon name={focused ? name : `${name}-outline`} color={String(color)} size={24} />;
    };
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: C.bg, borderTopColor: C.border, height: 64 + insets.bottom, paddingTop: 6, paddingBottom: insets.bottom + 4 },
        tabBarActiveTintColor: C.text,
        tabBarInactiveTintColor: C.faint,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
        sceneStyle: { backgroundColor: C.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="wallets" options={{ title: 'Wallets', tabBarIcon: icon('wallet') }} />
      <Tabs.Screen
        name="add"
        options={{
          title: '',
          tabBarIcon: () => (
            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', marginTop: 14 }}>
              <Icon name="plus" size={28} color="#fff" />
            </View>
          ),
        }}
        listeners={{
          tabPress: (e) => {
            e.preventDefault();
            router.push('/new');
          },
        }}
      />
      <Tabs.Screen name="activity" options={{ title: 'Activity', tabBarIcon: icon('clock') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color }) => <Icon name="dots-horizontal-circle-outline" color={String(color)} size={24} /> }} />
    </Tabs>
  );
}
