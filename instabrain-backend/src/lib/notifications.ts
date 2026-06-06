/**
 * Push notification helper — sends notifications via Expo Push API.
 *
 * Recipients are looked up by user_id to fetch their stored expo_push_token.
 * Token is stored in users.expo_push_token (migration 20260412_add_push_token).
 *
 * Uses the Expo Push API: https://docs.expo.dev/push-notifications/sending-notifications/
 * No server-side SDK needed — plain HTTPS to https://exp.host/--/api/v2/push/send
 */

import { createClient } from '@supabase/supabase-js';

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export interface PushPayload {
  title: string | null;
  body: string;
  sound: 'default' | null;
  data?: Record<string, unknown>;
}

/**
 * Look up a user's push token and send a notification.
 * Silently no-ops if the user has no token or the send fails — never throws.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  try {
    const supabase = getServiceClient();
    const { data: user } = await supabase
      .from('users')
      .select('expo_push_token')
      .eq('id', userId)
      .single();

    const token = user?.expo_push_token;
    if (!token || !token.startsWith('ExponentPushToken[')) return;

    await sendExpoPush(token, payload);
  } catch (err) {
    console.error('[notifications] sendPushToUser failed:', err);
  }
}

/**
 * Send to multiple users. Each recipient that has a valid token gets the notification.
 */
export async function sendPushToUsers(userIds: string[], payload: PushPayload): Promise<void> {
  await Promise.allSettled(userIds.map((id) => sendPushToUser(id, payload)));
}

async function sendExpoPush(token: string, payload: PushPayload): Promise<void> {
  const message: Record<string, unknown> = {
    to: token,
    body: payload.body,
    sound: payload.sound,
  };
  if (payload.title) message.title = payload.title;
  if (payload.data) message.data = payload.data;

  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([message]),
  });

  if (!res.ok) {
    console.error('[notifications] Expo push failed:', res.status, await res.text().catch(() => ''));
  }
}

// ── Notification content ─────────────────────────────────────────────────────
// Reference: VOICE_MATCH_OPTIMIZATION_SPEC.md §PART E

/** A finished 8 rounds — notify B (silent, don't startle) */
export const NOTIF_B_NEW_VOICE: PushPayload = {
  title: '有人和你的 AI 說了話',
  body: '他錄了 3 段，想聽看看嗎？',
  sound: null,
};

/** 48h reminder to B if not yet opened — has sound */
export const NOTIF_B_REMINDER: PushPayload = {
  title: '他的聲音還在等你 🎙',
  body: '有人留下了 8 段話，想等你來聽。',
  sound: 'default',
};

/** B decided to respond — notify A */
export const NOTIF_A_B_RESPONDED: PushPayload = {
  title: '有人聽了你的聲音',
  body: '他 / 她想讓你也聽聽他 / 她的聲音。',
  sound: 'default',
};

/** B finished sealing 8 rounds — notify A */
export const NOTIF_A_B_SEALED: PushPayload = {
  title: '他 / 她的聲音準備好了',
  body: '現在換你去聽了。',
  sound: 'default',
};

/** Both matched — notify both */
export const NOTIF_MATCHED: PushPayload = {
  title: '🎉 你們配對成功了',
  body: '8 段聲音，找到了彼此。開始真實對話吧。',
  sound: 'default',
};

/** 7-day timeout — notify initiator (silent) */
export const NOTIF_TIMEOUT: PushPayload = {
  title: '這次的聲音旅程結束了',
  body: '繼續探索，找到更多有趣的聲音。',
  sound: null,
};

/** Either side declined — notify counterpart (silent) */
export const NOTIF_CLOSED: PushPayload = {
  title: '這次的聲音旅程結束了',
  body: '緣分有時候需要多找幾次。繼續吧。',
  sound: null,
};
