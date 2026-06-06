import '@/src/global.css';

import { DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { Redirect, Stack, usePathname, useRouter } from 'expo-router';
import type { Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import React, { useEffect, useState } from 'react';
import { LogBox, View } from 'react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { M } from '@/constants/theme';
import { bootstrapI18n, setLocale, type SupportedLocale } from '@/lib/i18n';
import { registerPushToken } from '@/lib/notifications/registerPushToken';
import { reconcileSchedule } from '@/lib/notifications/schedule';
import { attachNotificationResponseListener } from '@/lib/notifications/setup';
import { loadPreferences } from '@/lib/storage/preferences';
import { useOnboarding } from '@/lib/useOnboarding';
import { useSession } from '@/lib/useSession';
import { supabase } from '@/lib/supabase';

// expo-router presents each modal as a NEW iOS view controller. After
// every modal push, expo-splash-screen's internal observer calls
// `hideAsync` on the new VC and throws "No native splash screen registered
// for given view controller" because no splash was ever registered there.
// Harmless, but surfaces in dev LogBox as `Uncaught (in promise, id: 0)`.
// Suppress the dev-only warning. (Production silently swallows it.)
LogBox.ignoreLogs([/No native splash screen registered for given view controller/]);

// Keep the native splash visible until React mounts. Without an explicit
// preventAutoHide + hide pair, SDK 54 leaves the splash up forever and
// the user sees a frozen cream screen with no way to debug it.
SplashScreen.preventAutoHideAsync().catch(() => { /* already prevented */ });

const MirrorTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: M.bg,
    card: M.bg,
    text: M.ink,
    border: M.ink,
    primary: M.accent,
  },
};

export default function RootLayout() {
  const [i18nReady, setI18nReady] = useState(false);
  // Gates initial render until proactive OTA check resolves — keeps the
  // native splash on screen until we know whether an update is being applied,
  // so fresh installs don't flash the embedded (pre-OTA) UI before the new
  // bundle reloads. In dev we skip the check entirely.
  const [otaChecked, setOtaChecked] = useState<boolean>(__DEV__);
  const { status, session } = useSession();
  const { status: onboardingStatus } = useOnboarding();
  const pathname = usePathname();
  const router = useRouter();

  // Wire the global notification-tap handler. Listener delivers an event
  // even when the app was cold-launched by tapping a notification —
  // expo-router queues the navigation until the stack is ready.
  useEffect(() => {
    return attachNotificationResponseListener(router);
  }, [router]);

  useEffect(() => {
    bootstrapI18n().finally(() => setI18nReady(true));
    const t = setTimeout(() => setI18nReady(true), 5000);
    return () => clearTimeout(t);
  }, []);

  // Proactive OTA update check — runs once on cold start.
  // Default expo-updates behavior: download in background, apply on NEXT
  // cold start (user sees old version twice). Override: block render until
  // either (a) reloadAsync() swaps us into the new bundle, or (b) we confirm
  // there's no update / network failed within 4s (so we don't hang forever).
  // Skipped in dev (no EAS update server available).
  useEffect(() => {
    if (__DEV__) return;
    let resolved = false;
    const finish = () => { if (!resolved) { resolved = true; setOtaChecked(true); } };
    // Hard timeout so an unreachable update server can't trap users on the
    // splash. 4s is enough for the manifest fetch + first bundle byte on
    // typical mobile networks; the download itself can finish in background
    // (next cold start picks up the OTA per default behavior).
    const timer = setTimeout(finish, 4000);
    (async () => {
      try {
        const check = await Updates.checkForUpdateAsync();
        if (check.isAvailable) {
          await Updates.fetchUpdateAsync();
          // reloadAsync() replaces this JS context — `finish` never runs in
          // the same lifetime, which is fine. If it throws (rare), we fall
          // through to setOtaChecked so the app still renders.
          await Updates.reloadAsync();
        }
      } catch {
        // Network/server failure — keep going with embedded bundle.
      } finally {
        clearTimeout(timer);
        finish();
      }
    })();
    return () => clearTimeout(timer);
  }, []);

  // Sync push token + reconcile local notification schedule after auth.
  // - registerPushToken upserts expo_push_token + timezone + notification_prefs
  //   into public.users so the server-side streak-saver cron can target this
  //   device. Throttled to ~5min internally.
  // - reconcileSchedule cancels orphan triggers from previous installs and
  //   rebuilds the daily/weekly local notifications from current AsyncStorage
  //   prefs. Safe to call on every cold start.
  useEffect(() => {
    if (status !== 'authed') return;
    const userId = session?.user.id;
    if (!userId) return;
    void registerPushToken(userId).catch(() => {});
    void loadPreferences().then((p) => reconcileSchedule(p.notifications)).catch(() => {});
  }, [status, session?.user.id]);

  // Restore locale from Supabase user metadata on fresh installs.
  // AsyncStorage is wiped on app reinstall; if the user has no locally
  // stored locale preference but has one saved in auth metadata (written
  // by the welcome screen's language picker), apply it now so they don't
  // have to re-pick their language every time they reinstall.
  useEffect(() => {
    if (status !== 'authed') return;
    AsyncStorage.getItem('mirror.locale').then((stored) => {
      if (stored) return;
      supabase.auth.getUser().then(({ data: { user } }) => {
        const meta = user?.user_metadata?.preferred_locale as string | undefined;
        const VALID: SupportedLocale[] = ['en', 'zh-TW', 'ja'];
        if (meta && VALID.includes(meta as SupportedLocale)) {
          void setLocale(meta as SupportedLocale);
        }
      }).catch(() => {});
    }).catch(() => {});
  }, [status]);

  // Hide the native splash once i18n loaded AND the OTA check has resolved.
  // Keeping the splash up across the OTA fetch avoids the "embedded UI flashes
  // for ~2s, then jumps to the new bundle" experience on fresh App Store
  // installs (build #18's bundle is several commits behind production).
  useEffect(() => {
    if (i18nReady && otaChecked) {
      SplashScreen.hideAsync().catch(() => { /* already hidden */ });
    }
  }, [i18nReady, otaChecked]);

  if (!i18nReady || !otaChecked) {
    return <View style={{ flex: 1, backgroundColor: M.bg }} />;
  }

  // Treat loading session as anon for routing — the layout will rerender
  // and redirect once useSession resolves. Avoids forever-splash when
  // Supabase getSession() hangs on stale JWT.
  // Public-anon routes are reachable without a session (auth recovery flow).
  const PUBLIC_ANON_PATHS = ['/sign-in', '/forgot-password', '/reset-password'];
  if ((status === 'anon' || status === 'loading') && !PUBLIC_ANON_PATHS.includes(pathname)) {
    return <Redirect href={'/sign-in' as Href} />;
  }
  // Authed but onboarding still loading — give it 1 second of splash, then
  // assume incomplete (will redirect to onboarding) so we never hang here.
  if (status === 'authed' && onboardingStatus === 'unknown') {
    return <View style={{ flex: 1, backgroundColor: M.bg }} />;
  }
  // Authed but onboarding incomplete → push to welcome (allow user to stay
  // inside onboarding stack by gating only when outside it).
  if (
    status === 'authed'
    && onboardingStatus === 'incomplete'
    && !pathname.startsWith('/onboarding')
  ) {
    return <Redirect href={'/onboarding/welcome' as Href} />;
  }
  // Flip side: once authed (and onboarded), push them off the sign-in screen.
  if (status === 'authed' && onboardingStatus === 'complete' && pathname === '/sign-in') {
    return <Redirect href="/(tabs)" />;
  }

  return (
    <ThemeProvider value={MirrorTheme}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: M.bg } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="studio" options={{ presentation: 'modal' }} />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="forgot-password" />
        <Stack.Screen name="reset-password" />
        <Stack.Screen name="cold-start" options={{ presentation: 'modal' }} />
        <Stack.Screen name="interview-setup" options={{ presentation: 'modal' }} />
        <Stack.Screen name="character-edit" options={{ presentation: 'modal' }} />
        <Stack.Screen name="notifications-settings" options={{ presentation: 'modal' }} />
        <Stack.Screen name="saved-session" options={{ presentation: 'card' }} />
        {/* /interview-session was the standalone modal version of the mock
         *  interview flow. Replaced by <InterviewSessionPanel> rendered
         *  inline inside (tabs)/index.tsx so the Mirror avatar + bubble +
         *  bottom mic stay anchored across all 4 phases. */}
        <Stack.Screen name="persona/result" options={{ presentation: 'modal' }} />
        <Stack.Screen name="onboarding/welcome" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/goal" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/your-name" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/mic-prime" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/aha" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/basic-info" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/about-you" options={{ headerShown: false }} />
      </Stack>
      <StatusBar style="dark" />
    </ThemeProvider>
  );
}
