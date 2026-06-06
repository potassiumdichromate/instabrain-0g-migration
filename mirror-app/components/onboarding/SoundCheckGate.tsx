/**
 * One-time gate that nudges users to enable sound + (optionally) put on
 * headphones BEFORE the Mirror calibration's TTS guide kicks in. Gated by
 * AsyncStorage `mirror.soundCheckShown.${userId}` so existing users don't
 * see it on every launch. iOS audio session already overrides the silent
 * ringer switch via lib/audio.ts (`playsInSilentModeIOS: true`), so the
 * remaining failure mode is the volume slider being at 0 — which is what
 * this nudge addresses.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { supabase } from '@/lib/supabase';

const STORAGE_KEY_PREFIX = 'mirror.soundCheckShown.';

interface Props {
  /** When true, the gate considers showing itself. Wire this to the same
   *  condition that triggers calibration topic picker. */
  enabled: boolean;
  onDismiss: () => void;
}

export function SoundCheckGate({ enabled, onDismiss }: Props) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<'checking' | 'show' | 'hide'>('checking');

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || cancelled) return;
      const seen = await AsyncStorage.getItem(STORAGE_KEY_PREFIX + user.id);
      if (cancelled) return;
      if (seen === '1') {
        setPhase('hide');
        onDismiss();
      } else {
        setPhase('show');
      }
    })().catch(() => {
      if (cancelled) return;
      // Fail-open: don't block calibration on a storage error.
      setPhase('hide');
      onDismiss();
    });
    return () => { cancelled = true; };
  }, [enabled, onDismiss]);

  const handleOk = async () => {
    setPhase('hide');
    onDismiss();
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) await AsyncStorage.setItem(STORAGE_KEY_PREFIX + user.id, '1');
    } catch { /* non-fatal */ }
  };

  if (!enabled || phase !== 'show') return null;

  return (
    <View style={styles.scrim}>
      <View style={styles.card}>
        <PixelText variant="caption" style={styles.kicker}>
          {t('soundCheck.kicker')}
        </PixelText>
        <PixelText variant="title" style={styles.title}>
          {t('soundCheck.title')}
        </PixelText>
        <PixelText variant="caption" style={styles.body}>
          {t('soundCheck.body')}
        </PixelText>

        <View style={styles.lines}>
          <PixelText variant="caption" style={styles.line}>
            {t('soundCheck.line1')}
          </PixelText>
          <PixelText variant="caption" style={styles.line}>
            {t('soundCheck.line2')}
          </PixelText>
        </View>

        <Pressable onPress={handleOk} style={styles.cta}>
          <PixelText variant="title" style={styles.ctaText}>
            {t('soundCheck.cta')}
          </PixelText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000A',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    zIndex: 20,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: M.paper,
    borderWidth: BORDER,
    borderColor: M.ink,
    padding: 18,
    gap: 10,
  },
  kicker: { color: M.accent, letterSpacing: 3, fontSize: 10 },
  title: { color: M.ink, letterSpacing: 2 },
  body: { color: M.ink, lineHeight: 18, fontSize: 11 },
  lines: { gap: 6, marginTop: 6 },
  line: { color: M.ink, fontSize: 12, lineHeight: 18 },
  cta: {
    marginTop: 6,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 12,
    alignItems: 'center',
  },
  ctaText: { color: M.paper, letterSpacing: 4 },
});
