/**
 * Global notification handler setup.
 *
 * - setNotificationHandler: how foreground notifications render. We display
 *   banner + sound; for streak-saver, iOS treats interruptionLevel as
 *   already encoded in the payload, no client override needed.
 * - addNotificationResponseReceivedListener: when the user taps a
 *   notification (background OR foreground), route to the deep link
 *   in notification.data.deepLink.
 *
 * Returns a cleanup function so the caller's useEffect can unsubscribe.
 */

import * as Notifications from 'expo-notifications';
import type { Router } from 'expo-router';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    // Legacy fields retained for older expo-notifications versions; the
    // current SDK ignores them but typing requires them in some forks.
    shouldShowAlert: true,
  }),
});

const DEEP_LINK_ROUTES: Record<string, string> = {
  'mirror://journal/record':  '/(tabs)',           // landing tab routes user to recorder
  'mirror://interview/start': '/interview-setup',  // modal that kicks off mock interview
  'mirror://journal/recap':   '/(tabs)',           // weekly recap — for v2 dedicated screen
};

export function attachNotificationResponseListener(router: Router): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
    const deepLink = typeof data.deepLink === 'string' ? data.deepLink : undefined;
    if (!deepLink) return;
    const target = DEEP_LINK_ROUTES[deepLink];
    if (!target) return;
    // Replace > push so the user lands cleanly without a back-stack of
    // notification-driven openings stacking up.
    try {
      router.push(target as never);
    } catch {
      /* router not ready — drop the deep link silently */
    }
  });
  return () => sub.remove();
}
