import { Tabs } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BORDER, M } from '@/constants/theme';

export default function TabLayout() {
  const { t } = useTranslation();
  // Pulling the bottom inset directly so the tab bar sits a proper distance
  // above the iPhone home indicator instead of using a hardcoded 14px (which
  // was visually too close on devices with the indicator). The label stack
  // itself stays tight (paddingTop 4 + ~22px label area) so we recover
  // visual space for the actual screen content.
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: M.ink,
        tabBarInactiveTintColor: '#00000040',
        tabBarStyle: {
          backgroundColor: M.paper,
          borderTopWidth: BORDER,
          borderTopColor: M.ink,
          height: 48 + Math.max(insets.bottom - 14, 4),
          paddingTop: 0,
          paddingBottom: Math.max(insets.bottom - 14, 4),
        },
        // Collapsing the (null) icon slot kills the ~24px empty band above
        // the labels. Previously "情境/我的" were floating at the bottom of
        // the tab bar with a big gap above because react-navigation still
        // reserved icon space even though tabBarIcon returns null.
        tabBarIconStyle: { height: 0, width: 0, margin: 0, padding: 0 },
        tabBarLabelStyle: {
          fontFamily: 'monospace',
          fontSize: 17,
          lineHeight: 26,
          letterSpacing: 3,
          fontWeight: '700',
          includeFontPadding: false,
        },
        tabBarItemStyle: {
          paddingTop: 8,
          paddingBottom: 4,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.scenario').toUpperCase(),
          tabBarIcon: () => null,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile').toUpperCase(),
          tabBarIcon: () => null,
        }}
      />
    </Tabs>
  );
}
