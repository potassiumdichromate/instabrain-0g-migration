import * as Notifications from 'expo-notifications';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';

export interface NotificationPrimingSheetProps {
  visible: boolean;
  onClose: (granted: boolean) => void;
}

// Two-step permission UX:
// 1. Accept → request full permission (alert + sound + badge).
// 2. Decline → silently request provisional so future notifications can land
//    in Notification Center without ever showing the OS modal. The user can
//    upgrade to full push later from the lock-screen "Keep" action.
async function requestFullPermission(): Promise<boolean> {
  const { status } = await Notifications.requestPermissionsAsync({
    ios: {
      allowAlert: true,
      allowBadge: true,
      allowSound: true,
      allowProvisional: false,
    },
  });
  return status === 'granted';
}

async function requestProvisional(): Promise<void> {
  await Notifications.requestPermissionsAsync({
    ios: {
      allowAlert: true,
      allowBadge: true,
      allowSound: true,
      allowProvisional: true,
    },
  });
}

export function NotificationPrimingSheet({ visible, onClose }: NotificationPrimingSheetProps) {
  const { t } = useTranslation();

  const onAccept = async () => {
    const granted = await requestFullPermission();
    onClose(granted);
  };

  const onDecline = async () => {
    // Silent provisional fallback — user never sees the OS prompt.
    await requestProvisional().catch(() => {});
    onClose(false);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => onClose(false)}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.iconWrap}>
            <PixelText variant="title" style={styles.icon}>🔔</PixelText>
          </View>

          <PixelText variant="title" style={styles.title}>
            {t('notifications.priming.title')}
          </PixelText>

          <PixelText variant="caption" style={styles.body}>
            {t('notifications.priming.body')}
          </PixelText>

          <Pressable onPress={onAccept} style={styles.acceptBtn}>
            <PixelText variant="title" style={styles.acceptText}>
              {t('notifications.priming.accept')}
            </PixelText>
          </Pressable>

          <Pressable onPress={onDecline} hitSlop={12} style={styles.declineBtn}>
            <PixelText variant="caption" style={styles.declineText}>
              {t('notifications.priming.decline')}
            </PixelText>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#00000066',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  sheet: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: M.bg,
    borderWidth: BORDER,
    borderColor: M.ink,
    padding: 24,
    gap: 16,
    alignItems: 'center',
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { color: M.paper, fontSize: 28 },
  title: {
    color: M.ink,
    letterSpacing: 2,
    fontSize: 20,
    lineHeight: 26,
    textAlign: 'center',
  },
  body: {
    color: M.inkHalf,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  acceptBtn: {
    width: '100%',
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  acceptText: { color: M.paper, letterSpacing: 3 },
  declineBtn: { paddingVertical: 6 },
  declineText: {
    color: M.inkHalf,
    letterSpacing: 1,
    textDecorationLine: 'underline',
  },
});
