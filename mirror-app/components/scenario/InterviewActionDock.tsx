/**
 * InterviewActionDock — sequential 3-step action surface under the Mirror
 * avatar. Replaces the old "7 buttons at once" layout with:
 *   Step 1 (lang): pick feedback language
 *   Step 2 (listen): hear advice or optimized take
 *   Step 3 (next): ask follow-up Q or retake
 *
 * The dock returns null for phases handled by the stage action slot:
 *   • analyzing  → InferenceProgress inside stage
 *   • *_input_review  → editable TextInput inside stage
 *   • *_input_typing  → TextInput inside stage
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { InferenceProgress } from '@/components/ui/InferenceProgress';
import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import type { DockLocale, InterviewDockAction, InterviewDockState } from '@/lib/interviewDock';

type InterviewDockPhase = InterviewDockState['phase'];

const LOCALE_LABEL: Record<DockLocale, string> = {
  'zh-TW': '中文',
  'en': 'EN',
  'ja': '日本語',
};

const PLAYBACK_PHASE_SET = new Set<InterviewDockPhase>([
  'opener_take_unplayed', 'opener_take_played',
  'followup_take_unplayed', 'followup_take_played',
  // Tester 0512 ("Q1 button 順序錯"): followup_question used to reset
  // playStep to 'lang' on entry, forcing the user through 中文→EN→日 →
  // 聽建議/聽優化 BEFORE they could see 打字/講/AI 優化. The lang/listen
  // preview is OPT-IN now — see the dedicated useEffect below that lands
  // followup_question on playStep='next' (method picker) directly.
  'all_followups_done',
]);

type PlayStep = 'lang' | 'listen' | 'next';

interface Props {
  state: InterviewDockState;
  onAction: (a: InterviewDockAction) => void;
  embedded?: boolean;
  voiceInputPhase?: 'idle' | 'recording' | 'uploading' | 'error';
}

export function InterviewActionDock({
  state,
  onAction,
  embedded = false,
  voiceInputPhase = 'idle',
}: Props) {
  const { t } = useTranslation();
  const [selectedLocale, setSelectedLocale] = useState<DockLocale>(state.playbackLocale);
  const selectedLocaleRef = useRef<DockLocale>(state.playbackLocale);
  // Tester 0512: when the dock element FRESH-MOUNTS into followup_question
  // (the in-scroll wrapper unmounts during the brief 'analyzing' phase and
  // remounts when Q1 lands), useState's default 'lang' wins and the user
  // gets stuck on the language picker. The phase-change useEffect doesn't
  // help because prevPhaseRef is also initialised to the current phase on
  // mount, so prev === current and neither branch fires.
  // Lazy initialiser anchors the dock straight on 'next' (method picker)
  // whenever Q1 has just landed.
  const [playStep, setPlayStep] = useState<PlayStep>(() =>
    state.phase === 'followup_question' ? 'next' : 'lang',
  );
  const prevPhaseRef = useRef<InterviewDockPhase>(state.phase);

  const dockStyle = [styles.dock, embedded && styles.dockEmbedded];
  const isRecording = voiceInputPhase === 'recording';
  const recorderBusy = voiceInputPhase === 'uploading' || state.ttsGenerating;

  // Pop-in pulse to draw the eye to the language chips when they first
  // appear. Replays whenever we re-enter the 'lang' step (e.g. after a
  // retake) so the user always knows where to tap.
  const langPulse = useSharedValue(1);
  useEffect(() => {
    if (playStep === 'lang') {
      langPulse.value = 0.92;
      langPulse.value = withSequence(
        withTiming(1.06, { duration: 220 }),
        withRepeat(
          withSequence(
            withTiming(1, { duration: 320 }),
            withTiming(1.05, { duration: 320 }),
          ),
          4,
          true,
        ),
        withTiming(1, { duration: 200 }),
      );
    } else {
      cancelAnimation(langPulse);
      langPulse.value = 1;
    }
  }, [playStep, langPulse]);
  const langPulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: langPulse.value }],
  }));
  const langHintBounce = useSharedValue(0);
  useEffect(() => {
    if (playStep === 'lang') {
      langHintBounce.value = withRepeat(
        withSequence(
          withTiming(-3, { duration: 380 }),
          withTiming(0, { duration: 380 }),
        ),
        -1,
        true,
      );
    } else {
      cancelAnimation(langHintBounce);
      langHintBounce.value = 0;
    }
  }, [playStep, langHintBounce]);
  const langHintStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: langHintBounce.value }],
  }));

  const commitSelectedLocale = useCallback((locale: DockLocale) => {
    selectedLocaleRef.current = locale;
    setSelectedLocale(locale);
  }, []);

  // Mirror panel's playback locale (after audio stops, chooser syncs)
  useEffect(() => {
    if (!state.ttsGenerating && !state.audioPlaying) {
      commitSelectedLocale(state.playbackLocale);
    }
  }, [commitSelectedLocale, state.playbackLocale, state.ttsGenerating, state.audioPlaying]);

  // Reset to lang step when entering a playback phase from a non-playback phase
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = state.phase;
    if (PLAYBACK_PHASE_SET.has(state.phase) && !PLAYBACK_PHASE_SET.has(prev)) {
      setPlayStep('lang');
    }
    // followup_question lands the user DIRECTLY on the method picker
    // (✍/🎤/✨ AI). Preview-the-answer flow becomes opt-in via the
    // "👂 先聽示範" link in that view.
    if (state.phase === 'followup_question' && prev !== 'followup_question') {
      setPlayStep('next');
    }
  }, [state.phase]);

  if (state.phase === 'idle') return null;

  // ─── Phase: pick draft method (3 chips) ───────────────────────────────────
  if (state.phase === 'opener_pick_method') {
    return (
      <View style={dockStyle}>
        <PixelText variant="caption" style={styles.kicker}>
          {t('interview.dockPickMethodKicker')}
        </PixelText>
        <View style={styles.chipRow}>
          <Pressable style={styles.chip} onPress={() => onAction({ kind: 'pick_draft_method', method: 'user' })}>
            <PixelText variant="caption" style={styles.chipText}>{t('interview.dockMethodType')}</PixelText>
          </Pressable>
          <Pressable style={styles.chip} onPress={() => onAction({ kind: 'pick_draft_method', method: 'voice_record' })}>
            <PixelText variant="caption" style={styles.chipText}>{t('interview.dockMethodSpeak')}</PixelText>
          </Pressable>
          <Pressable style={[styles.chip, styles.chipAlt]} onPress={() => onAction({ kind: 'pick_draft_method', method: 'mirror_generate' })}>
            <PixelText variant="caption" style={[styles.chipText, styles.chipAltText]}>{t('interview.dockMethodAI')}</PixelText>
          </Pressable>
        </View>
      </View>
    );
  }

  // ─── Phases handled by stage action slot — dock hides ─────────────────────
  if (state.phase === 'analyzing') return null;
  if (state.phase === 'opener_input_typing' || state.phase === 'followup_input_typing') return null;
  if (state.phase === 'opener_input_review' || state.phase === 'followup_input_review') return null;

  // ─── Phase: input speaking (record buttons) ───────────────────────────────
  if (state.phase === 'opener_input_speaking') {
    return (
      <View style={dockStyle}>
        <PixelText variant="caption" style={styles.hint}>
          🎤 {isRecording ? t('interview.dockRecordingNow') : t('interview.dockHintSpeak')}
        </PixelText>
        <Pressable
          onPress={() => onAction({ kind: isRecording ? 'stop_recording' : 'start_recording' })}
          disabled={recorderBusy}
          style={[isRecording ? styles.stopBtn : styles.startBtn, recorderBusy && styles.btnDisabled]}
        >
          <PixelText variant="caption" style={isRecording ? styles.stopBtnText : styles.primaryText}>
            {isRecording ? t('interview.dockStopRecording') : `🎤 ${t('interview.dockStartRecording')}`}
          </PixelText>
        </Pressable>
      </View>
    );
  }

  if (state.phase === 'followup_input_speaking') {
    return (
      <View style={dockStyle}>
        <PixelText variant="caption" style={styles.counterKicker}>
          Q{state.activeFollowupIdx + 1} · 🎤 {isRecording ? t('interview.dockRecordingNow') : t('interview.dockHintSpeak')}
        </PixelText>
        {state.ttsGenerating && (
          <InferenceProgress
            estimatedSeconds={20}
            stages={[t('interview.dockTtsStage1'), t('interview.dockTtsStage2'), t('interview.dockTtsStage3')]}
          />
        )}
        <Pressable
          onPress={() => onAction({ kind: isRecording ? 'stop_recording' : 'start_recording' })}
          disabled={recorderBusy}
          style={[isRecording ? styles.stopBtn : styles.startBtn, recorderBusy && styles.btnDisabled]}
        >
          <PixelText variant="caption" style={isRecording ? styles.stopBtnText : styles.primaryText}>
            {isRecording ? t('interview.dockStopRecording') : `🎤 ${t('interview.dockStartRecording')}`}
          </PixelText>
        </Pressable>
      </View>
    );
  }

  // ─── Phase: saving / saved ────────────────────────────────────────────────
  if (state.phase === 'saving') {
    return (
      <View style={dockStyle}>
        <View style={styles.savingRow}>
          <ActivityIndicator color={M.accent} />
          <PixelText variant="caption" style={styles.savingText}>{t('interview.dockSaving')}</PixelText>
        </View>
      </View>
    );
  }
  if (state.phase === 'saved_no_report' || state.phase === 'saved_with_report') {
    return (
      <View style={dockStyle}>
        <View style={styles.raisedSingleWrap}>
          <View style={[styles.raisedSingleShadow, styles.raisedShadowActive]} />
          <Pressable
            onPress={() => onAction({ kind: 'scroll_to_report' })}
            style={({ pressed }) => [
              styles.raisedSingleChip,
              styles.raisedSingleChipAccent,
              pressed && styles.raisedChipPressed,
            ]}
          >
            <PixelText variant="caption" style={styles.raisedSingleChipAccentText}>
              {state.phase === 'saved_with_report'
                ? `✦ ${t('interview.dockViewReport')}`
                : `✓ ${t('interview.dockSavedNoReport')}`}
            </PixelText>
          </Pressable>
        </View>
      </View>
    );
  }

  // ─── Playback phases: sequential lang → listen → next ─────────────────────
  const isFollowupCtx = state.activeFollowupIdx >= 0;
  const adviceLabel = isFollowupCtx ? t('interview.dockFollowupAdviceBtn') : t('interview.playbackAdviceBtn');
  const optimizedLabel = isFollowupCtx ? t('interview.dockFollowupOptimizedBtn') : t('interview.playbackOptimizedBtn');

  // Step 1: language pick
  if (playStep === 'lang') {
    return (
      <View style={dockStyle}>
        <Animated.View style={[styles.langHintRow, langHintStyle]}>
          <PixelText variant="caption" style={styles.langHintArrow}>↓</PixelText>
          <PixelText variant="caption" style={styles.langHintText}>
            {t('interview.dockLangPickKicker')}
          </PixelText>
        </Animated.View>
        <Animated.View style={[styles.chipRow, langPulseStyle]}>
          {(['zh-TW', 'en', 'ja'] as DockLocale[]).map((value) => {
            const active = selectedLocale === value;
            return (
              <View key={value} style={styles.raisedWrap}>
                <View style={[styles.raisedShadow, active && styles.raisedShadowActive]} />
                <Pressable
                  onPress={() => {
                    commitSelectedLocale(value);
                    onAction({ kind: 'set_playback_locale', locale: value });
                    setPlayStep('listen');
                  }}
                  style={({ pressed }) => [
                    styles.raisedChip,
                    active && styles.raisedChipActive,
                    pressed && styles.raisedChipPressed,
                  ]}
                >
                  <PixelText
                    variant="caption"
                    style={[styles.raisedChipText, active && styles.raisedChipTextActive]}
                  >
                    {LOCALE_LABEL[value]}
                  </PixelText>
                </Pressable>
              </View>
            );
          })}
        </Animated.View>
      </View>
    );
  }

  // Step 2: listen (advice / optimized)
  if (playStep === 'listen') {
    return (
      <View style={dockStyle}>
        <View style={styles.langHintRow}>
          <PixelText variant="caption" style={styles.langHintArrow}>↓</PixelText>
          <PixelText variant="caption" style={styles.langHintText}>
            {t('interview.dockListenKicker')}
          </PixelText>
        </View>
        {state.ttsGenerating && (
          <InferenceProgress
            estimatedSeconds={20}
            stages={[t('interview.dockTtsStage1'), t('interview.dockTtsStage2'), t('interview.dockTtsStage3')]}
          />
        )}
        {state.audioPlaying ? (
          <View style={styles.raisedSingleWrap}>
            <View style={[styles.raisedSingleShadow, styles.raisedShadowActive]} />
            <Pressable
              onPress={() => {
                if (state.phase === 'followup_question') onAction({ kind: 'play_question' });
                else onAction({ kind: 'play_take' });
              }}
              style={({ pressed }) => [
                styles.raisedSingleChip,
                styles.raisedSingleChipDark,
                pressed && styles.raisedChipPressed,
              ]}
            >
              <PixelText variant="caption" style={styles.raisedSingleChipDarkText}>
                {t('interview.listenPlayingShort')}
              </PixelText>
            </Pressable>
          </View>
        ) : (
          <View style={styles.chipRow}>
            <View style={styles.raisedWrap}>
              <View style={styles.raisedShadow} />
              <Pressable
                onPress={() => {
                  onAction({ kind: 'play_advice', locale: selectedLocaleRef.current });
                  setPlayStep('next');
                }}
                disabled={state.ttsGenerating}
                style={({ pressed }) => [
                  styles.raisedChip,
                  pressed && styles.raisedChipPressed,
                  state.ttsGenerating && styles.btnDisabled,
                ]}
              >
                <PixelText variant="caption" style={styles.raisedChipText}>{adviceLabel}</PixelText>
              </Pressable>
            </View>
            <View style={styles.raisedWrap}>
              <View style={[styles.raisedShadow, styles.raisedShadowActive]} />
              <Pressable
                onPress={() => {
                  onAction({ kind: 'play_optimized', locale: selectedLocaleRef.current });
                  setPlayStep('next');
                }}
                disabled={state.ttsGenerating}
                style={({ pressed }) => [
                  styles.raisedChip,
                  styles.raisedChipActive,
                  pressed && styles.raisedChipPressed,
                  state.ttsGenerating && styles.btnDisabled,
                ]}
              >
                <PixelText variant="caption" style={[styles.raisedChipText, styles.raisedChipTextActive]}>{optimizedLabel}</PixelText>
              </Pressable>
            </View>
          </View>
        )}
        {/* For followup_question: also offer listen-question replay */}
        {state.phase === 'followup_question' && !state.audioPlaying && (
          <Pressable
            onPress={() => onAction({ kind: 'play_question' })}
            disabled={state.ttsGenerating}
            style={[styles.secondaryLink, state.ttsGenerating && styles.btnDisabled]}
          >
            <PixelText variant="caption" style={styles.secondaryLinkText}>
              {state.hasCachedAudio ? `↺ ${t('interview.replayQuestionBtn')}` : `▶ ${t('interview.listenQuestionBtn')}`}
            </PixelText>
          </Pressable>
        )}
      </View>
    );
  }

  // Step 3: next action
  const isOpener = state.activeFollowupIdx === -1;
  const retakeLabel = isOpener
    ? (t('interview.dockRetakeOpener'))
    : `${t('interview.retakeBtn')} Q${state.activeFollowupIdx + 1}`;
  const nextQLabel = `${t('interview.dockAskFollowup')} Q${state.activeFollowupIdx + 2}`;

  // followup_question: choose how to answer
  // Tester 0512 fix: 3 chips (✍ / 🎤 / ✨ AI) matching the opener picker —
  // previously only 2 chips were shown for followups, the AI option was
  // missing entirely. The lang/listen preview flow is opt-in via the
  // "👂 先聽示範" link below the chip row.
  if (state.phase === 'followup_question') {
    const answerDisabled = isRecording || state.audioPlaying || recorderBusy;
    return (
      <View style={dockStyle}>
        <PixelText variant="caption" style={styles.counterKicker}>
          Q{state.activeFollowupIdx + 1} · {t('interview.dockPickMethodKicker')}
        </PixelText>
        <View style={styles.chipRow}>
          <Pressable
            style={[styles.chip, answerDisabled && styles.btnDisabled]}
            onPress={() => onAction({ kind: 'pick_draft_method', method: 'user' })}
            disabled={answerDisabled}
          >
            <PixelText variant="caption" style={styles.chipText}>{t('interview.dockMethodType')}</PixelText>
          </Pressable>
          <Pressable
            style={[styles.chip, answerDisabled && styles.btnDisabled]}
            onPress={() => onAction({ kind: 'pick_draft_method', method: 'voice_record' })}
            disabled={answerDisabled}
          >
            <PixelText variant="caption" style={styles.chipText}>{t('interview.dockMethodSpeak')}</PixelText>
          </Pressable>
          <Pressable
            style={[styles.chip, styles.chipAlt, answerDisabled && styles.btnDisabled]}
            onPress={() => onAction({ kind: 'pick_draft_method', method: 'mirror_generate' })}
            disabled={answerDisabled}
          >
            <PixelText variant="caption" style={[styles.chipText, styles.chipAltText]}>{t('interview.dockMethodAI')}</PixelText>
          </Pressable>
        </View>
        <View style={styles.followupSecondaryRow}>
          <Pressable
            onPress={() => onAction({ kind: 'play_question' })}
            disabled={state.ttsGenerating || state.audioPlaying}
            style={(state.ttsGenerating || state.audioPlaying) ? styles.btnDisabled : undefined}
          >
            <PixelText variant="caption" style={styles.backLinkText}>
              {state.hasCachedAudio ? `↺ ${t('interview.replayQuestionBtn')}` : `▶ ${t('interview.listenQuestionBtn')}`}
            </PixelText>
          </Pressable>
          <Pressable onPress={() => setPlayStep('lang')}>
            <PixelText variant="caption" style={styles.backLinkText}>
              👂 {t('interview.dockPreviewSample')}
            </PixelText>
          </Pressable>
        </View>
      </View>
    );
  }

  // Take phases: followup/retake options
  return (
    <View style={dockStyle}>
      <View style={styles.langHintRow}>
        <PixelText variant="caption" style={styles.langHintArrow}>↓</PixelText>
        <PixelText variant="caption" style={styles.langHintText}>
          {t('interview.dockNextStepKicker')}
        </PixelText>
      </View>
      {state.phase === 'all_followups_done' ? (
        <View style={styles.chipRow}>
          <View style={styles.raisedWrap}>
            <View style={[styles.raisedShadow, styles.raisedShadowActive]} />
            <Pressable
              onPress={() => onAction({ kind: 'save_and_report' })}
              style={({ pressed }) => [
                styles.raisedChip,
                styles.raisedChipActive,
                pressed && styles.raisedChipPressed,
              ]}
            >
              <PixelText variant="caption" style={[styles.raisedChipText, styles.raisedChipTextActive]}>
                💾 {t('interview.dockFinalizeAndReport')}
              </PixelText>
            </Pressable>
          </View>
          <View style={styles.raisedWrap}>
            <View style={styles.raisedShadow} />
            <Pressable
              onPress={() => { onAction({ kind: 'retake' }); setPlayStep('lang'); }}
              style={({ pressed }) => [
                styles.raisedChip,
                pressed && styles.raisedChipPressed,
              ]}
            >
              <PixelText variant="caption" style={styles.raisedChipText}>↺ {retakeLabel}</PixelText>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.chipRow}>
          {state.followupCount < 10 && (
            <View style={styles.raisedWrap}>
              <View style={[styles.raisedShadow, styles.raisedShadowActive]} />
              <Pressable
                onPress={() => { onAction({ kind: 'request_followup' }); setPlayStep('lang'); }}
                style={({ pressed }) => [
                  styles.raisedChip,
                  styles.raisedChipActive,
                  pressed && styles.raisedChipPressed,
                ]}
              >
                <PixelText variant="caption" style={[styles.raisedChipText, styles.raisedChipTextActive]}>
                  ▶ {nextQLabel}
                </PixelText>
              </Pressable>
            </View>
          )}
          <View style={styles.raisedWrap}>
            <View style={styles.raisedShadow} />
            <Pressable
              onPress={() => { onAction({ kind: 'retake' }); setPlayStep('lang'); }}
              style={({ pressed }) => [
                styles.raisedChip,
                pressed && styles.raisedChipPressed,
              ]}
            >
              <PixelText variant="caption" style={styles.raisedChipText}>↺ {retakeLabel}</PixelText>
            </Pressable>
          </View>
        </View>
      )}
      {/* Save option — always available after a take */}
      {(state.phase === 'opener_take_played' || state.phase === 'followup_take_played') && (
        <Pressable
          style={[styles.secondary, { marginTop: 4 }]}
          onPress={() => onAction({ kind: 'save_and_report' })}
        >
          <PixelText variant="caption" style={styles.secondaryText}>
            💾 {t('interview.dockFinalizeAndReport')}
          </PixelText>
        </Pressable>
      )}
      <Pressable onPress={() => setPlayStep('listen')} style={styles.backLink}>
        <PixelText variant="caption" style={styles.backLinkText}>
          ← {t('interview.dockListenAgain')}
        </PixelText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    marginTop: 10, marginHorizontal: 16, padding: 10,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
    gap: 8,
  },
  dockEmbedded: {
    marginTop: 0,
    backgroundColor: '#FFFDF7F2',
  },
  kicker: { color: M.inkHalf, letterSpacing: 2, fontSize: 10 },
  counterKicker: { color: M.inkHalf, letterSpacing: 1, fontSize: 10, marginBottom: 2 },
  hint: { color: M.inkHalf, fontSize: 11, lineHeight: 16, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 6, alignItems: 'stretch' },
  primary: {
    flex: 1, paddingVertical: 12, paddingHorizontal: 10,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: BORDER, borderColor: M.ink,
  },
  primaryDark: { backgroundColor: M.ink },
  primaryAccent: { backgroundColor: '#FFF7F2', borderColor: M.accent },
  primaryText: { color: M.paper, letterSpacing: 1, fontSize: 12 },
  primaryAccentText: { color: M.accent, letterSpacing: 1, fontSize: 12 },
  // Recording-specific buttons — unambiguous colors, no style-array tricks
  stopBtn: {
    flex: 1, paddingVertical: 14, paddingHorizontal: 10,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: BORDER, borderColor: M.accent,
    backgroundColor: M.accent,
  },
  stopBtnText: { color: M.paper, letterSpacing: 2, fontSize: 12, fontWeight: '700' },
  startBtn: {
    flex: 1, paddingVertical: 12, paddingHorizontal: 10,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: BORDER, borderColor: M.ink,
    backgroundColor: M.ink,
  },
  secondary: {
    paddingVertical: 10, paddingHorizontal: 8,
    borderWidth: BORDER, borderColor: M.inkHalf, backgroundColor: M.bg,
    alignItems: 'center', justifyContent: 'center',
  },
  secondaryText: { color: M.ink, letterSpacing: 1, fontSize: 11 },
  chipRow: { flexDirection: 'row', gap: 10 },
  chip: {
    flex: 1, paddingVertical: 12, paddingHorizontal: 8,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
    alignItems: 'center', justifyContent: 'center',
  },
  chipSel: { backgroundColor: M.ink },
  chipAlt: { backgroundColor: M.ink },
  chipText: { color: M.ink, fontSize: 11, letterSpacing: 1 },
  chipTextSel: { color: M.paper },
  chipAltText: { color: M.paper },

  // ─── Raised pixel-art buttons for the language picker ────────────────────
  // A solid M.ink rectangle sits 4px down-right of the actual chip, faking
  // a hard drop shadow. On press we translate the chip 4px so it lands on
  // the shadow — classic NES-style "button pressed" feedback.
  langHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 4,
  },
  langHintArrow: { color: M.accent, fontSize: 14, lineHeight: 16 },
  langHintText: { color: M.ink, fontSize: 11, letterSpacing: 2, fontWeight: '700' },
  raisedWrap: {
    flex: 1,
    position: 'relative',
    marginRight: 4,
    marginBottom: 4,
  },
  raisedShadow: {
    position: 'absolute',
    left: 4, top: 4, right: -4, bottom: -4,
    backgroundColor: M.ink,
  },
  raisedShadowActive: { backgroundColor: M.accent },
  raisedChip: {
    width: '100%',
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  raisedChipActive: { backgroundColor: M.ink, borderColor: M.ink },
  raisedChipPressed: {
    transform: [{ translateX: 2 }, { translateY: 2 }],
    backgroundColor: M.bg,
  },
  raisedChipText: { color: M.ink, fontSize: 13, letterSpacing: 1, fontWeight: '700' },
  raisedChipTextActive: { color: M.paper },

  // Single-button variants (saved / playing-stop) — same raised treatment,
  // full-width instead of row-split. Replaces the legacy primary/primaryAccent
  // pair which inherited stray `flex:1` and rendered as an empty stretched
  // box during the brief "saving" transition.
  raisedSingleWrap: {
    position: 'relative',
    marginRight: 4,
    marginBottom: 4,
  },
  raisedSingleShadow: {
    position: 'absolute',
    left: 4, top: 4, right: -4, bottom: -4,
    backgroundColor: M.ink,
  },
  raisedSingleChip: {
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  raisedSingleChipAccent: { borderColor: M.accent, backgroundColor: '#FFF7F2' },
  raisedSingleChipAccentText: { color: M.accent, fontSize: 13, letterSpacing: 1, fontWeight: '700' },
  raisedSingleChipDark: { backgroundColor: M.accent, borderColor: M.accent },
  raisedSingleChipDarkText: { color: M.paper, fontSize: 13, letterSpacing: 2, fontWeight: '700' },

  // Saving phase — explicit row layout so the box is never empty during the
  // brief moment between save tap and saved_* phase.
  savingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  savingText: { color: M.accent, fontSize: 12, letterSpacing: 2, fontWeight: '700' },

  chooserBtnRow: { flexDirection: 'row', gap: 6 },
  chooserBtn: {
    flex: 1, paddingVertical: 12, paddingHorizontal: 8,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
    alignItems: 'center', justifyContent: 'center',
  },
  chooserBtnAlt: { backgroundColor: M.ink },
  chooserBtnText: { color: M.ink, fontSize: 11, letterSpacing: 1 },
  chooserBtnTextAlt: { color: M.paper },

  secondaryLink: {
    alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 10,
    borderWidth: BORDER, borderColor: M.inkHalf, backgroundColor: M.bg,
  },
  secondaryLinkText: { color: M.inkHalf, fontSize: 10, letterSpacing: 1 },
  backLink: { alignSelf: 'flex-start', paddingVertical: 4 },
  backLinkText: { color: M.inkHalf, fontSize: 10, letterSpacing: 1, textDecorationLine: 'underline' },
  followupSecondaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
    gap: 12,
    flexWrap: 'wrap',
  },
  btnDisabled: { opacity: 0.4 },
});
