/**
 * Saved interview session detail view.
 *
 * v3 (2026-04-26) schema:
 *   - draft_text (the opener Mirror would have read in user's voice)
 *   - followups jsonb [{question, asked_at, interviewer_voice_id}]
 *   - mode_history jsonb (which take used Shadow vs Critique, for analytics)
 *
 * Removed in v3 (legacy from v1 5-star scored flow):
 *   - phase_2_attempts (no per-attempt persistence in v3 — UI-state only)
 *   - phase_3_followups (replaced by `followups` with simpler shape)
 *   - composite_stars
 *
 * For the draft, we offer a "🔊 Listen" button that re-synthesizes via Fish
 * (costs credits) since Mirror's TTS output isn't archived to Storage. Re-synth
 * uses the user's current voice clone, which may have evolved since save.
 * Follow-up questions use the GUIDE/interviewer voice id stored on the row
 * (TODO Day 4: actually pass that voiceId to TTS — currently still uses user clone).
 */

import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import {
  fetchInterviewProfile,
  type InterviewProfile,
  type InterviewSession,
} from '@/lib/interview';
import { supabase } from '@/lib/supabase';
import { useStreamingSpeak } from '@/lib/useStreamingSpeak';
import { fetchUserVoiceId } from '@/lib/voice';

export default function SavedSessionScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { sessionId } = useLocalSearchParams<{ sessionId?: string }>();
  const [session, setSession] = useState<InterviewSession | null>(null);
  const [profile, setProfile] = useState<InterviewProfile | null>(null);
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ttsBusy, setTtsBusy] = useState(false);

  // Streaming variant — saved-session replays already-finalized text from
  // interview history, the perfect use case for /api/voice/tts-stream
  // (no Gemini step needed, only Fish synthesis). First-press TTFB drops
  // from ~6.8s to ~1.5s. Subsequent replays of the same take stay instant
  // because the LRU cache holds the concatenated combined.mp3.
  const { speak, replay, hasCachedAudio, audioStatus } = useStreamingSpeak({
    voiceId,
    onError: setError,
  });

  // Direct Supabase fetch — no need for an API endpoint just to read a row
  // we already RLS-gate by user_id. fetchSavedSessions follows the same
  // pattern in lib/interview.ts.
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error: e } = await supabase
          .from('interview_sessions')
          .select('*')
          .eq('id', sessionId)
          .maybeSingle();
        if (cancelled) return;
        if (e) {
          setError(e.message);
        } else {
          setSession(data as InterviewSession | null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
      // Profile + voice id for the play-back path
      fetchInterviewProfile().then((p) => { if (!cancelled) setProfile(p); }).catch(() => {});
      fetchUserVoiceId().then((id) => { if (!cancelled) setVoiceId(id); }).catch(() => {});
    })();
    return () => { cancelled = true; };
  }, [sessionId]);

  // Concise "play this text" handler: cache-aware so a second tap is free.
  const playText = useCallback(async (text: string) => {
    setTtsBusy(true);
    try {
      await replay(text);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTtsBusy(false);
    }
  }, [replay]);

  const draftText = session?.draft_text ?? null;
  // v3: only `followups` survives. phase_2_attempts dropped entirely (UI-state only now).
  const followups = useMemo(() => Array.isArray(session?.followups) ? session?.followups ?? [] : [], [session]);

  if (!sessionId) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <PixelText variant="caption" style={styles.errorText}>Missing sessionId</PixelText>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <PixelText variant="title" style={styles.headerBtn}>← {t('common.back')}</PixelText>
        </Pressable>
        <PixelText variant="title" style={styles.headerTitle}>
          {t('interview.savedDetailTitle')}
        </PixelText>
        <View style={{ width: 60 }} />
      </View>

      {loading && <ActivityIndicator color={M.ink} style={{ marginTop: 32 }} />}

      {error && (
        <View style={styles.errorBox}>
          <PixelText variant="caption" style={styles.errorText}>⚠ {error}</PixelText>
        </View>
      )}

      {session && (
        <ScrollView contentContainerStyle={styles.body}>
          {/* Header info */}
          <View style={styles.metaCard}>
            <PixelText variant="caption" style={styles.metaKicker}>
              {profile?.label ?? t('interview.savedDetailNoProfile')}
            </PixelText>
            <PixelText variant="caption" style={styles.metaLine}>
              {session.completed_at
                ? new Date(session.completed_at).toLocaleString()
                : new Date(session.started_at).toLocaleString()}
            </PixelText>
            <PixelText variant="caption" style={styles.metaLine}>
              {t('interview.savedDetailCredits', { spent: session.total_credits_spent ?? 0 })}
            </PixelText>
          </View>

          {/* Opening draft */}
          {draftText ? (
            <View style={styles.section}>
              <PixelText variant="caption" style={styles.sectionTitle}>
                ✦ {t('interview.savedDetailOpener')}
              </PixelText>
              <View style={styles.scriptCard}>
                <PixelText variant="caption" style={styles.scriptText}>{draftText}</PixelText>
              </View>
              <Pressable
                onPress={() => void playText(draftText)}
                disabled={ttsBusy || audioStatus === 'playing'}
                style={[styles.listenBtn, (ttsBusy || audioStatus === 'playing') && styles.btnDisabled]}
              >
                <PixelText variant="caption" style={styles.listenBtnText}>
                  {audioStatus === 'playing'
                    ? t('interview.listenPlaying')
                    : hasCachedAudio(draftText)
                    ? t('interview.replayBtn')
                    : t('interview.savedDetailPlayDraft')}
                </PixelText>
              </Pressable>
            </View>
          ) : (
            <PixelText variant="caption" style={styles.emptyHint}>
              {t('interview.savedDetailNoDraft')}
            </PixelText>
          )}

          {/* v3 followups — simpler shape: just the questions, no attempts history */}
          {followups.length > 0 && (
            <View style={styles.section}>
              <PixelText variant="caption" style={styles.sectionTitle}>
                {t('interview.savedDetailFollowups', { count: followups.length })}
              </PixelText>
              {followups.map((fu, i) => (
                <View key={i} style={styles.followupBlock}>
                  <View style={styles.questionCard}>
                    <PixelText variant="caption" style={styles.questionKicker}>
                      MIRROR ? · Q{i + 1}
                    </PixelText>
                    <PixelText variant="caption" style={styles.questionText}>{fu.question}</PixelText>
                    <Pressable
                      onPress={() => void playText(fu.question)}
                      disabled={ttsBusy || audioStatus === 'playing'}
                      style={[styles.listenInlineBtn, (ttsBusy || audioStatus === 'playing') && styles.btnDisabled]}
                    >
                      <PixelText variant="caption" style={styles.listenInlineBtnText}>
                        {hasCachedAudio(fu.question)
                          ? t('interview.replayQuestionBtn')
                          : t('interview.listenQuestionBtn')}
                      </PixelText>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}

          {/* Honest note about audio + simplified-flow takes */}
          <PixelText variant="caption" style={styles.footerNote}>
            {t('interview.savedDetailFooterNote')}
          </PixelText>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 10,
    borderBottomWidth: BORDER, borderBottomColor: M.ink,
  },
  headerBtn: { color: M.ink, fontSize: 12, letterSpacing: 1 },
  headerTitle: { color: M.ink, letterSpacing: 2, fontSize: 13 },

  body: { padding: 16, gap: 18, paddingBottom: 40 },

  metaCard: {
    padding: 12,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
    gap: 4,
  },
  metaKicker: { color: M.accent, fontSize: 12, letterSpacing: 1 },
  metaLine: { color: M.inkHalf, fontSize: 11 },

  section: { gap: 8 },
  sectionTitle: { color: M.ink, fontSize: 12, letterSpacing: 2, marginBottom: 4 },

  scriptCard: {
    padding: 10, borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
  },
  scriptText: { color: M.ink, fontSize: 12, lineHeight: 17 },
  attemptKicker: { color: M.inkHalf, fontSize: 10, letterSpacing: 2, marginBottom: 4 },

  questionCard: {
    padding: 10, borderWidth: BORDER, borderColor: M.accent,
    backgroundColor: '#FFF7F2', gap: 6,
  },
  questionKicker: { color: M.accent, letterSpacing: 3, fontSize: 10 },
  questionText: { color: M.ink, fontSize: 13, lineHeight: 18 },
  followupBlock: { gap: 6 },

  listenBtn: {
    paddingVertical: 12, backgroundColor: M.ink,
    alignItems: 'center', marginTop: 4,
  },
  listenBtnText: { color: M.paper, fontSize: 12, letterSpacing: 1 },
  listenInlineBtn: {
    alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 6,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: M.paper,
  },
  listenInlineBtnText: { color: M.accent, fontSize: 11, letterSpacing: 1 },
  btnDisabled: { opacity: 0.4 },

  emptyHint: { color: M.inkHalf, fontSize: 11, padding: 12 },
  errorBox: {
    margin: 16, padding: 10,
    borderWidth: BORDER, borderColor: '#C00', backgroundColor: '#FEE',
  },
  errorText: { color: '#900', fontSize: 11 },

  footerNote: {
    color: M.inkHalf, fontSize: 10, lineHeight: 14, marginTop: 8,
    fontStyle: 'italic',
  },
});
