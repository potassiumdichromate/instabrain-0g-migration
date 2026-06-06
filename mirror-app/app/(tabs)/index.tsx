import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Easing, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CalibrationStrip, CalibrationTopicPicker } from '@/components/scenario/CalibrationBanner';
import { InterviewActionDock } from '@/components/scenario/InterviewActionDock';
import {
  InterviewSessionPanel,
  type InterviewSessionPanelHandle,
} from '@/components/scenario/InterviewSessionPanel';
import {
  ReportSessionPanel,
  type ReportSessionPanelHandle,
} from '@/components/scenario/ReportSessionPanel';
import type { InterviewDockAction, InterviewDockState } from '@/lib/interviewDock';
import { startReportSession, type ReportLang } from '@/lib/report';
import { OnboardingTour } from '@/components/scenario/OnboardingTour';
import { SoundCheckGate } from '@/components/onboarding/SoundCheckGate';
import { OptimizedCard } from '@/components/scenario/OptimizedCard';
import { ScenarioDial } from '@/components/scenario/ScenarioDial';
import { VoiceInput, type VoiceInputHandle, type VoiceInputPhase, type VoiceInputTiming } from '@/components/scenario/VoiceInput';
import { InteractiveStage } from '@/components/stage/InteractiveStage';
import { MiniAvatarPreview } from '@/components/stage/MiniAvatarPreview';
import { loadActiveCharacter } from '@/lib/character/api';
import type { MirrorCharacter } from '@/lib/character/types';
import type { MirrorStats } from '@/components/stage/StatHUD';
import { CreditBadge } from '@/components/ui/CreditBadge';
import { InferenceProgress } from '@/components/ui/InferenceProgress';
import { PixelText } from '@/components/ui/PixelText';
import { calibrationTopicsForUser } from '@/constants/calibration';
import { DEV_FORCED_LV, DEV_UNLOCK_ALL } from '@/constants/dev';
import { getScenario, SCENARIOS, type ScenarioId } from '@/constants/scenarios';
import { BORDER, M } from '@/constants/theme';
import { lvFromSeconds } from '@/constants/unlocks';
import { chatReply, chatReplyWithText, friendChatReply, friendChatReplyWithText } from '@/lib/chat';
import { pickConversationStarter } from '@/lib/conversationStarters';
import { fetchInterviewProfile, startInterviewSession, type InterviewProfile, type SupportedReplyLocale } from '@/lib/interview';
import { extractMemoryFromCaption } from '@/lib/memory';
import { optimizeScenario, type ScenarioOptimizeResult } from '@/lib/scenario';
import { useSceneState, type SceneState } from '@/lib/stage/sceneState';
import { statsForScenario } from '@/lib/stats';
import { addTake, totalSeconds } from '@/lib/storage/takes';
import { useCalibration } from '@/lib/useCalibration';
import { useStreamingSpeak } from '@/lib/useStreamingSpeak';
import {
  enrichVoiceCaption,
  fetchCreditBalance,
  fetchFriendsList,
  fetchUserVoiceId,
  fetchVoiceSignature,
  refreshVoiceSignature,
  type AiFriend,
  type VoiceCaption,
  type VoiceSignature,
} from '@/lib/voice';
import { supabase } from '@/lib/supabase';

const STATE_ORDER: SceneState[] = ['idle', 'listening', 'thinking', 'speaking'];

// Tester-reported Issue ⑧ (0512): when the user switches the UI to EN / 日本語
// the interview-profile chip still shows the zh-TW label ("🎒 高中升學") because
// it was persisted to interview_profiles.label as a literal Chinese string.
// For DEFAULT-named profiles (user didn't customise the label) we can detect
// that and substitute the localised i18n equivalent. Custom labels (e.g.
// "台大 植微") aren't auto-translatable and stay as-is.
const SUBTYPE_I18N_KEY: Record<string, string> = {
  'hs-admission':   'interview.subtype_hs_label',
  'undergrad-grad': 'interview.subtype_undergrad_label',
  'tech-job':       'interview.subtype_tech_job_label',
  'cross-lingual':  'interview.subtype_xlang_label',
  'legacy':         'interview.subtype_legacy_label',
};
const ZH_DEFAULT_LABELS: Record<string, string> = {
  'hs-admission':   '🎒 高中升學',
  'undergrad-grad': '🎓 大學/研究所',
  'tech-job':       '科技業面試',
  'cross-lingual':  '🌐 跨語言交換',
  'legacy':         '舊版資料',
};
function localizeProfileLabel(
  profile: { label: string; subtype?: string | null },
  t: (key: string) => string,
): string {
  const subtype = profile.subtype ?? '';
  const i18nKey = SUBTYPE_I18N_KEY[subtype];
  const zhDefault = ZH_DEFAULT_LABELS[subtype];
  // Only substitute when (a) we know an i18n key for this subtype AND
  // (b) the stored label is the zh-TW factory default (i.e. user didn't
  // type their own). User-customised labels stay untouched.
  if (i18nKey && zhDefault && profile.label === zhDefault) {
    return t(i18nKey);
  }
  return profile.label;
}

export default function ScenarioScreen() {
  const { t, i18n } = useTranslation();
  const locale: SupportedReplyLocale = i18n.language.startsWith('ja')
    ? 'ja'
    : i18n.language.startsWith('en')
    ? 'en'
    : 'zh-TW';
  // Used to be a `locale` hack that downgraded JA → EN because
  // helper APIs only supported 'en' | 'zh-TW'. All three callers
  // (useCalibration, pickConversationStarter, calibrationTopicsForUser)
  // now accept 'ja' natively — JA users get real Japanese topics and
  // calibration prompts instead of being forced to read English.
  const router = useRouter();
  const [scenarioId, setScenarioId] = useState<ScenarioId>('general');
  // v4.10 (2026-04-29): level mechanic removed — was always reading LV99 in
  // dev + meaningless to users. Scenario unlock gating still expects a number,
  // so we feed a constant 99 to keep everything unlocked. Replace this with
  // the active MirrorCharacter name once that system lands.
  const userLv = 99;
  // v4.10: active MirrorCharacter — loaded from mirror_characters on mount.
  // null until the request resolves; the avatar renderer falls back to
  // DEFAULT_CHARACTER so the screen never shows an empty stage.
  const [activeCharacter, setActiveCharacter] = useState<MirrorCharacter | null>(null);
  const [activeCharacterName, setActiveCharacterName] = useState<string | null>(null);
  const [signature, setSignature] = useState<VoiceSignature | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [takes, setTakes] = useState<{ takeNo: number; data: ScenarioOptimizeResult; scenarioId: ScenarioId }[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [voiceIdLoaded, setVoiceIdLoaded] = useState(false);
  const [chatReplyText, setChatReplyText] = useState<string | null>(null);
  const [avatarStarterText, setAvatarStarterText] = useState<string | null>(null);
  // Running history of chat turns — user ASR + Mirror reply. Newest last.
  // Displayed as a compact scrollable thread below the stage in 閒聊 mode.
  // mirror = display text (no Fish bracket tags) — what users see in the bubble.
  // mirrorTagged = the same reply but with [laugh]/[pause]/etc tags as sent
  // to Fish TTS. We keep both because replay() must hit the cache using the
  // EXACT string speak() was called with. Without mirrorTagged, replay was
  // re-synthesizing every press because the stripped display key never
  // matched the tagged cache key — chat replay button ended up costing
  // credits on every tap. Logged 2026-04-24 user report.
  const [chatHistory, setChatHistory] = useState<{ user: string; mirror: string; mirrorTagged: string }[]>([]);
  const [interviewProfile, setInterviewProfile] = useState<InterviewProfile | null>(null);
  const [interviewProfileLoaded, setInterviewProfileLoaded] = useState(false);
  const [startingSession, setStartingSession] = useState(false);
  const [voiceInputPhase, setVoiceInputPhase] = useState<VoiceInputPhase>('idle');
  const [interviewTypedText, setInterviewTypedText] = useState('');

  // Report session state — similar to interview but page-by-page.
  const [reportSessionId, setReportSessionId] = useState<string | null>(null);
  const [reportSourceLang, setReportSourceLang] = useState<ReportLang>('zh-TW');
  const [reportTargetLang, setReportTargetLang] = useState<ReportLang>('en');
  const [startingReport, setStartingReport] = useState(false);
  const reportPanelRef = useRef<ReportSessionPanelHandle>(null);

  // When non-null, the scenario screen renders <InterviewSessionPanel> inline
  // (below the Mirror avatar) instead of navigating to a modal. This makes
  // the mock interview feel like a continuous conversation with Mirror
  // rather than a separate screen.
  const [interviewSessionId, setInterviewSessionId] = useState<string | null>(null);
  const interviewCaptioning =
    scenarioId === 'interview'
    && !!interviewSessionId
    && voiceInputPhase === 'uploading';
  const interviewPanelRef = useRef<InterviewSessionPanelHandle>(null);
  const voiceInputRef = useRef<VoiceInputHandle>(null);
  // v4 (2026-04-27) — Action Dock state lives at the index level so the dock
  // can render under the Mirror avatar (top of scroll) while the panel
  // (bottom of scroll) emits state changes via onDockStateChange. The dock
  // dispatches user intent back through interviewPanelRef.triggerAction.
  const [dockState, setDockState] = useState<InterviewDockState | null>(null);
  // Cached for the OnboardingTour AsyncStorage key (tour-done flag is per-user)
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser()
      .then(({ data }) => { if (!cancelled) setCurrentUserId(data.user?.id ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  // Entrance animation for the panel — fade + slide up + slight scale so the
  // user's eye gets pulled to the new content area below the avatar. Without
  // this the panel just blinks into existence and feels jarring.
  const panelEnterAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (interviewSessionId) {
      panelEnterAnim.setValue(0);
      Animated.timing(panelEnterAnim, {
        toValue: 1,
        duration: 380,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
  }, [interviewSessionId, panelEnterAnim]);

  // Tester-reported Issue ⑤ (0512): the red error bar from a prior failure
  // (e.g. a TEXT_TOO_SHORT 400 that fired during the previous mock) felt
  // "stuck" because no UI transition clears it — pressing 重來一版 /
  // 結束並看報告 / 開新 mock all leave the prior errorMsg sitting in place.
  // Tying clearance to interviewSessionId changes covers all three: end of
  // session = null sessionId = clear; start of new session = new sessionId
  // = clear.
  useEffect(() => {
    setErrorMsg(null);
  }, [interviewSessionId]);
  // Pre-fill the review TextInput when entering voice/AI review phases
  useEffect(() => {
    if (
      (dockState?.phase === 'opener_input_review' || dockState?.phase === 'followup_input_review')
      && dockState.pendingReviewText
    ) {
      setInterviewTypedText(dockState.pendingReviewText);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dockState?.phase]);

  const [userInterests, setUserInterests] = useState<string[] | null>(null);
  const [calibrationSkipped, setCalibrationSkipped] = useState(false);
  // Gates the calibration topic picker behind a one-time "make sure your
  // sound is on" overlay (SoundCheckGate). Default false — the gate flips
  // it true either when the user taps OK, or auto-dismisses if the per-user
  // AsyncStorage flag says they've already seen it.
  const [soundCheckPassed, setSoundCheckPassed] = useState(false);

  // Friends feature — open to all users (beta).
  const [friendsList, setFriendsList] = useState<AiFriend[]>([]);
  const [selectedFriendSlug, setSelectedFriendSlug] = useState('ray');

  const scene = useSceneState('idle');
  const scrollRef = useRef<ScrollView>(null);
  const voiceLatencyRef = useRef<{
    path: string;
    captionMs?: number;
    llmMs?: number;
    latencyMode?: string;
    captionDoneAt?: number;
  } | null>(null);

  // useStreamingSpeak — drop-in replacement for useSpeak (same surface:
  // speak/replay/hasCachedAudio/stop/bubbleText/audioStatus). speak() now
  // consumes /api/voice/tts-stream SSE, so chunk 1 plays @ ~1.5s instead of
  // ~6.8s (validated mirror-app-tts-lab/exp-C — 78.6% TTFB ↓). replay() is
  // unchanged: cache hit ⇒ instant single-file playback, zero credits.
  // Both interview AND chat go through this hook so all sessions get the
  // latency win.
  // In Friends mode, TTS uses the selected friend's voice clone.
  const selectedFriend = friendsList.find((f) => f.slug === selectedFriendSlug) ?? null;
  const activeSpeakVoiceId = (scenarioId === 'friends' && selectedFriend?.voice_id)
    ? selectedFriend.voice_id
    : voiceId;
  // In Friends mode, the stage shows the selected friend's pixel character.
  const stageCharacter = (scenarioId === 'friends' && selectedFriend?.character_schema)
    ? selectedFriend.character_schema as unknown as MirrorCharacter
    : activeCharacter;

  const {
    speak,
    replay,
    playLocalFile,
    hasCachedAudio,
    getCachedUri,
    stop: stopSpeak,
    bubbleText: userBubbleText,
    audioStatus: userAudioStatus,
  } = useStreamingSpeak({
    voiceId: activeSpeakVoiceId,
    onError: setErrorMsg,
    // Tester 0512: hold the avatar in 'thinking' (no mouth animation, no
    // speech bubble) until the first audio chunk actually starts playing.
    // Previously toSpeaking() fired at request-send time, so the avatar
    // would open its mouth for the 1–2 s synthesis window with silence.
    onSpeakStart: () => scene.toThinking(),
    onSpeakEnd: () => scene.toIdle(),
    onFirstAudio: (ttfbMs) => {
      scene.toSpeaking();
      const turn = voiceLatencyRef.current;
      console.log('[voice-latency] first-audio', {
        ...turn,
        ttsTtfbMs: ttfbMs,
        sinceCaptionDoneMs: turn?.captionDoneAt ? Date.now() - turn.captionDoneAt : undefined,
      });
    },
  });

  // v3 (Day 5) — Second TTS hook bound to the GUIDE voice (Fish preset). Used
  // by InterviewSessionPanel for follow-up question playback so the "interviewer"
  // sounds different from the user's own clone (which is what speak/replay above
  // uses). Mirrors backend src/app/api/voice/tts/route.ts FISH_GUIDE_VOICE_ID
  // fallback — keep in sync if env var changes.
  // 2026-05-12: original Serin clone b340fd7c… was retained on Fish Audio
  // but training produced empty/broken weights (samples=[], TTS returned a
  // fallback male voice). Re-cloned from experiments/serin-voice-samples
  // and verified the v2 clone produces Serin's voice.
  const INTERVIEWER_VOICE_ID = '509afb7b0ee5469a8282f21a622ce08b'; // Serin v2 (re-clone)
  const {
    speak: speakAsGuide,
    replay: replayAsInterviewer,
    stop: stopGuideSpeak,
    bubbleText: guideBubbleText,
    audioStatus: guideAudioStatus,
  } = useStreamingSpeak({
    voiceId: INTERVIEWER_VOICE_ID,
    onError: setErrorMsg,
    onSpeakStart: () => scene.toThinking(),
    onSpeakEnd: () => scene.toIdle(),
    onFirstAudio: () => scene.toSpeaking(),
  });

  const bubbleText = guideBubbleText ?? userBubbleText;
  const audioStatus =
    guideAudioStatus === 'playing' || userAudioStatus === 'playing'
      ? 'playing'
      : guideAudioStatus === 'loading' || userAudioStatus === 'loading'
      ? 'loading'
      : guideAudioStatus !== 'idle'
      ? guideAudioStatus
      : userAudioStatus;
  const stopAllSpeak = useCallback(async () => {
    await Promise.all([stopSpeak(), stopGuideSpeak()]);
  }, [stopSpeak, stopGuideSpeak]);

  const handleScenarioChange = useCallback((next: ScenarioId) => {
    if (next === scenarioId) return;
    if (interviewCaptioning) {
      setErrorMsg(t('interview.waitForProcessing'));
      return;
    }
    void stopAllSpeak();
    scene.toIdle();
    setAvatarStarterText(null);
    setScenarioId(next);
  }, [scenarioId, interviewCaptioning, t, stopAllSpeak, scene]);

  // Stop any in-flight Mirror speech when the user dials AWAY from interview
  // mid-session — otherwise the panel hides but the audio (and avatar's
  // 'speaking' state) keep running on top of the new scenario, which is
  // confusing. interviewSessionId itself stays set so dialing back resumes.
  useEffect(() => {
    if (scenarioId !== 'interview' && interviewSessionId) {
      void stopAllSpeak();
    }
  }, [scenarioId, interviewSessionId, stopAllSpeak]);

  // Stop report audio when dialing away
  useEffect(() => {
    if (scenarioId !== 'report' && reportSessionId) {
      void stopAllSpeak();
    }
  }, [scenarioId, reportSessionId, stopAllSpeak]);

  const handleStartReport = useCallback(async () => {
    if (startingReport || reportSessionId) return;
    setStartingReport(true);
    try {
      const { data } = await startReportSession({
        source_lang: reportSourceLang,
        target_lang: reportTargetLang,
      });
      setReportSessionId(data.sessionId);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: 320, animated: true });
      }));
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setStartingReport(false);
    }
  }, [startingReport, reportSessionId, reportSourceLang, reportTargetLang]);

  // Centralized "start mock interview" handler — used by the bottom-of-screen
  // CTA that replaces VoiceInput while in interview without an active session.
  const handleStartInterview = useCallback(async () => {
    if (!interviewProfile || startingSession || interviewSessionId) return;
    setStartingSession(true);
    try {
      // v3: pass practice_lang from profile so the session inherits the
      // user's setup-time choice (cross-lingual practice). Falls back to UI
      // locale if profile.practice_lang is null.
      const sessionPracticeLang = interviewProfile.practice_lang ?? locale;
      const { data } = await startInterviewSession({
        interviewProfileId: interviewProfile.id,
        practiceLang: sessionPracticeLang,
      });
      setInterviewSessionId(data.sessionId);
      void speak(t('interview.sessionGreeting'));
      requestAnimationFrame(() => requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: 320, animated: true });
      }));
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setStartingSession(false);
    }
  }, [interviewProfile, startingSession, interviewSessionId, locale, t, speak]);

  const calibration = useCalibration({
    speak,
    onError: setErrorMsg,
    onScene: (s) => scene.setState(s),
    locale: locale,
    onFinalized: (sampleCount, newVoiceId) => {
      setVoiceId(newVoiceId);
      scene.setState('idle');
      // Surface silent voice-clone failure — Fish Audio returned non-OK so
      // finalize "succeeded" (signature was written) but no voice_id was
      // produced. The user sees the result screen but needs to know they
      // should retry cloning from their profile.
      if (!newVoiceId) {
        setErrorMsg(t('calibration.cloneFailed'));
      }
      router.push({
        pathname: '/persona/result' as never,
        params: { sampleCount: String(sampleCount) } as never,
      });
    },
  });

  // Once-per-user welcome line, spoken in the user's freshly-cloned voice
  // immediately after calibration completes (when they return to /(tabs)
  // from /persona/result). Marker stored in AsyncStorage so it never
  // repeats — but cleared on Profile reset because users.voice_id is too.
  //
  // Tester 0512 (error_voice_overlap.png): OnboardingTour's auto-fire and
  // this greeting effect both kicked off on the same tab-mount, both
  // awaiting AsyncStorage in parallel — whichever finished first played
  // its audio, then the second fired on top, producing two simultaneous
  // TTS streams (calibration congrats + tour step 1 "嗨我是 Mirror").
  // Coordination via:
  //   1) Wait for audioStatus === 'idle' before starting the greeting —
  //      if the tour already started a clip, the greeting holds off
  //      until the clip ends.
  //   2) Set a `welcomeSpeaking` flag synchronously the moment we commit
  //      to speak; tour reads it via `suppressed` and won't fire while
  //      true. Cleared in finally so tour can fire after greeting ends.
  //   3) Ref-guard so the effect only initiates the greeting once per
  //      mount even though audioStatus is now a dependency.
  const greetingInitiatedRef = useRef(false);
  // INITIAL STATE: `true` (suppress tour by default).
  //
  // The previous default of `false` lost a race: when the greeting effect
  // runs setWelcomeSpeaking(true), React batches that update for the *next*
  // render — but OnboardingTour's own useEffect runs in the SAME commit
  // and reads the stale `suppressed=false`, so step-1 audio fired in
  // parallel with the welcome greeting ("聲音已經校準完成…" overlapping
  // "嗨我是 Mirror…"). Starting at `true` keeps the tour suppressed from
  // mount; we only clear the flag once we know the greeting decision.
  const [welcomeSpeaking, setWelcomeSpeaking] = useState(true);
  useEffect(() => {
    if (!voiceIdLoaded) return; // wait for voice-clone status to load
    // No voice clone yet → no greeting will fire. Unblock the tour.
    if (!voiceId) { setWelcomeSpeaking(false); return; }
    if (greetingInitiatedRef.current) return;
    if (audioStatus !== 'idle') return; // any other speech still playing — wait
    greetingInitiatedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || cancelled) return;
        const key = `mirror.welcomeSpoken.${user.id}`;
        const already = await AsyncStorage.getItem(key);
        if (cancelled) return;
        if (already === '1') return; // greeting already spoken in a prior session
        // Mark FIRST so we never double-fire even if speak() races/fails.
        await AsyncStorage.setItem(key, '1');
        const text = t('welcome.afterCalibration');
        await speakAsGuide(text); // resolves on audio END
      } catch { /* speak() errors already surface via onError */ }
      finally {
        if (!cancelled) setWelcomeSpeaking(false);
      }
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [voiceIdLoaded, voiceId, audioStatus, t, speakAsGuide]);

  const calibrationActive =
    scenarioId === 'general'
    && voiceIdLoaded
    && !voiceId
    && !calibrationSkipped
    && calibration.phase !== 'done';

  const refreshCredits = () => {
    fetchCreditBalance()
      .then((b) => setCredits(b.balance))
      .catch((e) => setErrorMsg(`credits: ${e?.message ?? e}`));
  };

  const visibleScenarios = SCENARIOS;

  // v4.10: level system removed; userLv hardcoded to 99 above so all
  // scenarios stay unlocked. The lvFromSeconds → setUserLv effects that
  // used to live here are gone (they fed a UI that no longer exists).

  // v4.10: reload active character on every screen focus so switching from
  // Profile → Home tab immediately reflects the newly activated character.
  useFocusEffect(useCallback(() => {
    loadActiveCharacter()
      .then((row) => {
        if (row) {
          setActiveCharacter(row.schema);
          setActiveCharacterName(row.name);
        }
      })
      .catch((e) => console.warn('[character] load active failed:', (e as Error).message));
  }, []));

  useEffect(() => {
    refreshCredits();
  }, []);

  // Re-check voice clone status on every screen focus (not just mount):
  // user might tab → Profile → reset → tab back, which keeps this screen
  // mounted but stale. useFocusEffect fires on each focus event.
  // Refs so useFocusEffect's useCallback never re-fires on every render.
  // Previously `[calibration]` was in the deps array, but `calibration` is
  // a fresh object literal each render → useCallback recomputed → focus
  // effect re-registered → infinite re-fetch loop → splash white-screen.
  const calibrationResetRef = useRef(calibration.reset);
  useEffect(() => { calibrationResetRef.current = calibration.reset; }, [calibration.reset]);

  useFocusEffect(
    useCallback(() => {
      // Voice clone status — drives calibration mode + TTS routing.
      fetchUserVoiceId()
        .then((id) => {
          setVoiceId((prev) => {
            if (prev && !id) {
              setCalibrationSkipped(false);
              calibrationResetRef.current();
            }
            return id;
          });
          setVoiceIdLoaded(true);
        })
        .catch(() => setVoiceIdLoaded(true));
      // Voice signature — drives the per-scenario StatHUD (CONF/WARM/...).
      fetchVoiceSignature()
        .then((s) => setSignature(s))
        .catch(() => {});
    }, []),
  );

  // Pull user.interests once; powers calibration topic seeds.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || cancelled) return;
      const { data } = await supabase
        .from('users')
        .select('interests')
        .eq('id', user.id)
        .maybeSingle();
      if (!cancelled) setUserInterests((data?.interests as string[]) ?? []);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Friends tab — load friends list the first time the user dials to Friends.
  useEffect(() => {
    if (scenarioId !== 'friends' || friendsList.length > 0) return;
    fetchFriendsList()
      .then((list) => {
        setFriendsList(list);
        // Default to first friend if available.
        if (list.length > 0) setSelectedFriendSlug(list[0].slug);
      })
      .catch(() => {});
  }, [scenarioId, friendsList.length]);

  // Prefetch interview profile on mount + every tab focus so the chip is
  // instant when the user dials over to 面試. Subsequent scenario switches
  // never trigger a fetch — the chip stays visible (last known value) while
  // any background refresh from /interview-setup return is silently merged.
  // Without this, the previous behaviour wiped `loaded=false` on every
  // dial-in and left a 3-5s blank while fetchInterviewProfile() round-tripped.
  useEffect(() => {
    fetchInterviewProfile()
      .then((p) => { setInterviewProfile(p); setInterviewProfileLoaded(true); })
      .catch(() => setInterviewProfileLoaded(true));
  }, []);
  useFocusEffect(
    useCallback(() => {
      // Silent refresh — never flips `loaded` back to false.
      fetchInterviewProfile()
        .then((p) => setInterviewProfile(p))
        .catch(() => {});
    }, []),
  );

  const scenario = getScenario(scenarioId);

  // HUD bars per session: chat = pure baseline; other scenarios layer the
  // sliderDelta on top so the user can SEE that interview pushes their
  // CONF/CLAR up while muting HUMOR, etc. Recomputes whenever signature or
  // scenario changes — both are stable refs so memo won't thrash.
  const stats = useMemo(
    () => statsForScenario(signature, scenario),
    [signature, scenario],
  );

  const handleRecordStart = () => {
    // Don't clear takes — preserve history. Just snap back to top so the
    // user sees the stage cleanly while recording. The next take will land
    // at the top of the stack when it completes.
    setChatReplyText(null);
    setAvatarStarterText(null);
    void stopAllSpeak();
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    scene.toListening();
  };
  const handleRecordEnd = () => scene.setState('thinking');

  const handleCaptionComplete = async (caption: VoiceCaption, durationSec: number, timing?: VoiceInputTiming) => {
    voiceLatencyRef.current = {
      path: scenario.mode,
      captionMs: timing?.captionMs,
      latencyMode: timing?.latencyMode,
      captionDoneAt: Date.now(),
    };
    await addTake({
      durationSec,
      localUri: '',
      scenarioId,
      captionId: caption.id,
      transcript: caption.plain_transcript,
      dominantTags: caption.style_signature?.dominant_tags,
      pace: caption.style_signature?.pace,
      energyArc: caption.style_signature?.energy_arc,
    });
    // v4.10: setUserLv removed with the level system.
    // Stay in 'thinking' until the upstream call (chat/optimize) completes
    // and speak() flips us to 'speaking'. useSpeak handles speaking→idle.

    // Background: extract episodic memory for Layer 2.
    extractMemoryFromCaption(caption.id)
      .then((r) => {
        if (r.creditsRemaining !== null) setCredits(r.creditsRemaining);
      })
      .catch((e) => setErrorMsg(`memory: ${e?.message ?? e}`));

    // Background: enrich fast-transcript captions with full style analysis.
    // Fast-transcript rows land with empty events/canonical_tags; enrichment
    // re-runs the full Gemini caption pipeline so the voice signature page
    // shows real behaviour tags instead of blank. Fire-and-forget — any
    // failure is silent and does not affect the current chat reply.
    const shouldEnrich =
      durationSec >= 8 &&
      caption.prompt_version?.startsWith('fast-transcript') &&
      (scenario.mode === 'chat' || scenarioId === 'general' || scenarioId === 'interview');
    if (shouldEnrich) {
      enrichVoiceCaption(caption.id)
        .then((r) => {
          if (r.data?.enriched && !r.data?.cached) {
            // Enrichment produced real style data — nudge signature refresh
            // so canonical_tag_distribution updates without waiting for the
            // next natural 5-caption threshold.
            refreshVoiceSignature(false)
              .then((sig) => setSignature(sig as unknown as VoiceSignature))
              .catch(() => {});
          }
        })
        .catch(() => {});
    }

    // Background: fire-and-forget signature refresh. Backend evidence-gates
    // (only recomputes Big Five when ≥5 new captions accumulated since last
    // refresh), so most calls return cached + cost zero. Lets the user's
    // chat sessions act as a voice diary that gradually sharpens StatHUD
    // and persona without any manual "recompute" step. Silent on failure —
    // signature drift is best-effort, never block the chat reply path.
    if (scenario.mode === 'chat' && !calibrationActive) {
      refreshVoiceSignature(false)
        .then((sig) => {
          setSignature(sig as unknown as VoiceSignature);
        })
        .catch(() => { /* silent — signature stays at last-known value */ });
    }

    // Calibration intercepts the chat path while voice clone doesn't exist yet.
    if (calibrationActive && calibration.phase !== 'pick-topic') {
      void calibration.submitUserReply(caption);
      return;
    }

    // Report panel owns transcription when active.
    if (reportSessionId && reportPanelRef.current && scenarioId === 'report') {
      reportPanelRef.current.handleCaption(caption);
      return;
    }

    // When a mock-interview session is in flight, the panel owns scoring +
    // optimize + audio feedback for this caption. Don't run the generic
    // chat/coach pipelines below or we'd double-process and display a
    // "TAKE 1" card that competes with the interview panel.
    if (interviewSessionId && interviewPanelRef.current) {
      interviewPanelRef.current.handleCaption(caption);
      refreshCredits();
      return;
    }

    // For chat scenario: ask Mirror to reply (with memory recall) → speak it
    // through avatar's bubble (sentence-by-sentence).
    if (scenario.mode === 'chat') {
      // Pass history + UI locale. Locale is a hard language override on
      // backend — without it, Chinese voice samples can override English
      // intent and Mirror starts replying in Chinese mid-thread.
      const llmStartedAt = Date.now();
      const replyFn = scenarioId === 'friends' ? friendChatReply : chatReply;
      replyFn(caption.id, chatHistory, locale, scenarioId === 'friends' ? selectedFriendSlug : undefined)
        .then(async (r) => {
          const llmMs = Date.now() - llmStartedAt;
          voiceLatencyRef.current = {
            ...(voiceLatencyRef.current ?? { path: 'chat' }),
            path: scenarioId === 'friends' ? 'friend-chat' : 'chat',
            llmMs,
          };
          console.log('[voice-latency] chat-reply', voiceLatencyRef.current);
          if (r.creditsRemaining !== null) setCredits(r.creditsRemaining);
          // reply_display is the tag-free version for chat bubble; reply
          // (with [laugh]/[pause]/etc bracket tags) goes to Fish S2-Pro.
          const displayText = r.data.reply_display || r.data.reply;
          setChatReplyText(displayText);
          setChatHistory((prev) => {
            const next = [
              ...prev,
              {
                user: caption.plain_transcript,
                mirror: displayText,
                // mirrorTagged is exactly what speak() will be called with
                // below — keeping it lets the replay button hit useSpeak's
                // ttsCacheRef instead of resynthesizing on every press.
                mirrorTagged: r.data.reply,
              },
            ];
            return next.length > 12 ? next.slice(-12) : next;
          });
          if (r.data._debug && r.data._debug !== 'ok') {
            setErrorMsg(`chat fallback: ${r.data._debug}`);
          }
          await speak(r.data.reply);
        })
        .catch((e) => {
          setErrorMsg(`chat: ${e?.message ?? e}`);
          scene.setState('idle');
        });
    }

    // For coach-style scenarios, run L1+L2 optimization and prepend to take stack.
    if (scenario.mode === 'coach' || scenario.mode === 'script') {
      const llmStartedAt = Date.now();
      optimizeScenario(caption.id, scenario.sliderDelta)
        .then(async (r) => {
          const llmMs = Date.now() - llmStartedAt;
          voiceLatencyRef.current = {
            ...(voiceLatencyRef.current ?? { path: 'optimize' }),
            path: `optimize:${scenario.mode}`,
            llmMs,
          };
          console.log('[voice-latency] scenario-optimize', voiceLatencyRef.current);
          setTakes((prev) => [
            { takeNo: prev.length + 1, data: r.data, scenarioId },
            ...prev,
          ]);
          if (r.creditsRemaining !== null) setCredits(r.creditsRemaining);
          requestAnimationFrame(() => {
            scrollRef.current?.scrollTo({ y: 0, animated: true });
          });
          // Mirror auto-speaks the TAGGED version so Fish S2-Pro honours
          // the [emphasis]/[loud]/[measured] prosody brackets the optimize
          // pipeline carefully injected. Passing plain `optimized` would
          // strip all inflection — the reply would sound flat despite the
          // backend doing the work to shape it.
          await speak(r.data.optimized_tagged || r.data.optimized);
        })
        .catch((e) => {
          setErrorMsg(`optimize: ${e?.message ?? e}`);
          scene.setState('idle');
        });
    }

    // Authoritative refresh from source of truth (extra safety net).
    refreshCredits();
  };

  // Avatar tap behavior:
  //   • Production / normal use → Mirror picks a random open-ended starter
  //     for the active scenario and speaks it in the user's voice. Gives
  //     idle users a concrete prompt to talk back to instead of a blank mic.
  //   • If TTS is mid-flight or playing → tap is a no-op (don't overlap).
  //   • If a mock-interview session is active → defer to the panel; the
  //     starter would compete with whatever the panel is doing.
  //   • DEV_UNLOCK_ALL → keep the original cycle-state behavior so I can
  //     scrub the avatar through listening/thinking/speaking for QA.
  const handleAvatarTap = () => {
    if (DEV_UNLOCK_ALL) {
      const i = STATE_ORDER.indexOf(scene.state);
      const next = STATE_ORDER[(i + 1) % STATE_ORDER.length];
      scene.setState(next);
      return;
    }
    // 2026-05-01: removed `audioStatus === 'playing'` from the guard so the
    // tap can interrupt the onboarding tour TTS (which previously made the
    // step "tap my avatar" instruction self-defeating — its own playback
    // suppressed the demo). Calibration / interview gates kept since those
    // flows have their own dedicated audio that shouldn't be cancellable
    // mid-turn.
    if (interviewSessionId || interviewCaptioning) return;
    const starter = pickConversationStarter(scenarioId, locale);
    if (!starter) return;
    if (scenarioId === 'general') {
      setAvatarStarterText(starter);
      setChatReplyText(null);
    }
    // Stop whatever's playing FIRST so the new clip doesn't overlap. Wrap
    // the speak() in the .then so the audio session has cleanly torn down
    // (~50ms) before the next createAsync — otherwise iOS can drop the
    // start of the new clip.
    //
    // Uncalibrated users (no voiceId yet) fall back to the guide voice so
    // the tap still does something useful before they've cloned their voice.
    const playStarter = async () => {
      await stopAllSpeak();
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      // Stay in 'thinking' while TTS synthesises; the speak() hook's
      // onFirstAudio handler flips to 'speaking' the moment audio plays.
      scene.toThinking();
      if (calibrationActive || !voiceId) {
        await speakAsGuide(starter);
      } else {
        await speak(starter);
      }
    };
    void playStarter().catch((e) => {
      scene.toIdle();
      setErrorMsg(`avatar: ${(e as Error)?.message ?? e}`);
    });
  };

  const submitInterviewTypedText = useCallback(() => {
    const trimmed = interviewTypedText.trim();
    if (!trimmed) return;
    interviewPanelRef.current?.handleDraftSubmit(trimmed);
    setInterviewTypedText('');
    Keyboard.dismiss();
  }, [interviewTypedText]);

  const handleInterviewDockAction = useCallback((action: InterviewDockAction) => {
    if (action.kind === 'pick_draft_method' && action.method === 'voice_record') {
      interviewPanelRef.current?.triggerAction(action);
      void voiceInputRef.current?.startRecording();
      return;
    }

    if (action.kind === 'start_recording') {
      void voiceInputRef.current?.startRecording();
      return;
    }

    if (action.kind === 'stop_recording') {
      void voiceInputRef.current?.stopRecording();
      return;
    }

    interviewPanelRef.current?.triggerAction(action);

    if (action.kind === 'retake') {
      requestAnimationFrame(() => {
        if (interviewPanelRef.current?.currentInputMode() === 'mic') {
          void voiceInputRef.current?.startRecording();
        }
      });
    }
  }, []);

  const interviewStageAction = (() => {
    if (scenarioId !== 'interview') return null;

    if (!interviewSessionId) {
      if (!interviewProfile) return null;
      // Image #7 point ④ — redesigned CTA: prominent mic icon, action-led
      // headline, supporting sub, and a 3-chip meta row (duration / rounds /
      // feedback) that previews what the user is signing up for.
      return (
        <Pressable
          onPress={handleStartInterview}
          disabled={startingSession}
          style={[styles.stageStartBtn, startingSession && { opacity: 0.5 }]}
        >
          <View style={styles.stageStartHeader}>
            <PixelText variant="title" style={styles.stageStartMicIcon}>🎙️</PixelText>
            <View style={{ flex: 1 }}>
              <PixelText variant="caption" style={styles.stageStartTitle}>
                {t('interview.sessionStartCta')}
              </PixelText>
              <PixelText variant="caption" style={styles.stageStartSub}>
                {t('interview.sessionStartCtaSub')}
              </PixelText>
            </View>
          </View>
          <View style={styles.stageStartMetaRow}>
            <View style={styles.stageStartMetaItem}>
              <PixelText variant="caption" style={styles.stageStartMetaText}>
                ⏱ {t('interview.sessionStartCtaMetaDuration')}
              </PixelText>
            </View>
            <View style={styles.stageStartMetaItem}>
              <PixelText variant="caption" style={styles.stageStartMetaText}>
                📊 {t('interview.sessionStartCtaMetaRounds')}
              </PixelText>
            </View>
            <View style={styles.stageStartMetaItem}>
              <PixelText variant="caption" style={styles.stageStartMetaText}>
                💬 {t('interview.sessionStartCtaMetaFeedback')}
              </PixelText>
            </View>
          </View>
        </Pressable>
      );
    }

    if (interviewCaptioning) {
      return (
        <View style={styles.processingDock}>
          <PixelText variant="caption" style={styles.processingKicker}>
            {t('interview.processingKicker')}
          </PixelText>
          <InferenceProgress
            estimatedSeconds={14}
            stages={[
              t('interview.dockCaptionStage1'),
              t('interview.dockCaptionStage2'),
              t('interview.dockCaptionStage3'),
            ]}
          />
        </View>
      );
    }

    if (!dockState) return null;

    // analyzing: InferenceProgress inside stage so the avatar stays visible
    if (dockState.phase === 'analyzing') {
      return (
        <View style={styles.processingDock}>
          <InferenceProgress
            estimatedSeconds={25}
            stages={[
              t('interview.dockThinkStage1'),
              t('interview.dockThinkStage2'),
              t('interview.dockThinkStage3'),
            ]}
          />
        </View>
      );
    }

    if (dockState.phase === 'opener_input_typing' || dockState.phase === 'followup_input_typing') {
      return (
        <View style={styles.stageTextDock}>
          <TextInput
            value={interviewTypedText}
            onChangeText={setInterviewTypedText}
            placeholder={t('interview.inputPlaceholder_typing')}
            placeholderTextColor="#00000055"
            multiline
            editable={voiceInputPhase === 'idle'}
            style={styles.stageTextInput}
            onSubmitEditing={submitInterviewTypedText}
            blurOnSubmit
            onFocus={() => {
              setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 200);
            }}
          />
          <Pressable
            onPress={submitInterviewTypedText}
            disabled={!interviewTypedText.trim()}
            style={[styles.stageTextSend, !interviewTypedText.trim() && styles.stageTextSendDisabled]}
          >
            <PixelText variant="caption" style={styles.stageTextSendText}>
              {t('interview.stageTypeSubmit')}
            </PixelText>
          </Pressable>
        </View>
      );
    }

    return null;
  })();

  const LANG_OPTIONS: ReportLang[] = ['zh-TW', 'en', 'ja'];
  const LANG_LABEL: Record<ReportLang, string> = { 'zh-TW': '中文', 'en': 'EN', 'ja': '日文' };

  const reportStageAction = (() => {
    if (scenarioId !== 'report') return null;
    if (reportSessionId) return null;
    return (
      <View style={styles.reportStartDock}>
        <View style={styles.reportLangRow}>
          <PixelText variant="caption" style={styles.reportLangLabel}>
            {t('report.sourceLang')}
          </PixelText>
          <View style={styles.reportLangPicker}>
            {LANG_OPTIONS.map((l) => (
              <Pressable
                key={l}
                onPress={() => setReportSourceLang(l)}
                style={[styles.reportLangChip, reportSourceLang === l && styles.reportLangChipActive]}
              >
                <PixelText variant="caption" style={[styles.reportLangChipText, reportSourceLang === l && styles.reportLangChipTextActive]}>
                  {LANG_LABEL[l]}
                </PixelText>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={styles.reportLangRow}>
          <PixelText variant="caption" style={styles.reportLangLabel}>
            {t('report.targetLang')}
          </PixelText>
          <View style={styles.reportLangPicker}>
            {LANG_OPTIONS.map((l) => (
              <Pressable
                key={l}
                onPress={() => setReportTargetLang(l)}
                style={[styles.reportLangChip, reportTargetLang === l && styles.reportLangChipActive]}
              >
                <PixelText variant="caption" style={[styles.reportLangChipText, reportTargetLang === l && styles.reportLangChipTextActive]}>
                  {LANG_LABEL[l]}
                </PixelText>
              </Pressable>
            ))}
          </View>
        </View>
        <Pressable
          onPress={handleStartReport}
          disabled={startingReport}
          style={[styles.stageStartBtn, styles.stageStartBtnCompact, startingReport && { opacity: 0.5 }]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="mic" size={16} color={M.paper} />
            <PixelText variant="caption" style={styles.stageStartTitle}>
              {t('report.startCta')}
            </PixelText>
          </View>
        </Pressable>
      </View>
    );
  })();

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* KeyboardAvoidingView lifts the entire scene above the soft keyboard
       *  when the user focuses a TextInput. Without this the bottom mic /
       *  CTA gets fully covered by the iOS keyboard and the user can't see
       *  what they're typing. iOS uses 'padding' (smoother), Android uses
       *  'height' (more reliable on that platform). */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
      {/* Image #7 point ① — top nav redesign. Replaces the cramped
       *  CREDIT-label + LV-text + ⚙ gear cluster with: brand · credit
       *  progress · avatar entry-point. The user's character preview
       *  doubles as the settings tap target (auto-discoverable: tap your
       *  own face to manage your account / character / settings). */}
      <View style={styles.topbar}>
        <PixelText variant="title" style={styles.brand}>
          MIRROR
        </PixelText>
        <View style={styles.topRight}>
          <CreditBadge balance={credits} />
          <Pressable
            onPress={() => router.push('/(tabs)/profile' as never)}
            style={styles.avatarBtn}
            accessibilityLabel="Open profile"
            hitSlop={{ top: 18, bottom: 18, left: 18, right: 18 }}
          >
            <MiniAvatarPreview
              character={activeCharacter ?? undefined}
              size={42}
              active
            />
          </Pressable>
        </View>
      </View>

      {/* Scenario dial — pinned directly below topbar */}
      <ScenarioDial value={scenarioId} onChange={handleScenarioChange} userLv={userLv} scenarios={visibleScenarios} />

      {errorMsg && (
        <Pressable onPress={() => setErrorMsg(null)} style={styles.errorBar}>
          <PixelText variant="caption" style={styles.errorText}>
            ⚠ {errorMsg}  (tap to dismiss)
          </PixelText>
        </Pressable>
      )}

      {/* Calibration in-stage status (thin row) — visible for every phase
       *  except topic-pick (which uses an overlay below) and 'done'. */}
      {calibrationActive
        && calibration.phase !== 'pick-topic'
        && calibration.phase !== 'done' && (
        <CalibrationStrip
          phase={calibration.phase}
          roundIdx={calibration.roundIdx}
          totalRounds={calibration.totalRounds}
          topic={calibration.topic}
          bubbleText={bubbleText}
          audioPlaying={audioStatus === 'playing'}
          errorDetail={calibration.phase === 'error' ? errorMsg ?? undefined : undefined}
          questionText={calibration.currentQuestion || null}
        />
      )}

      {/* Lightweight re-entry: skipped calibration shows a small chip to resume. */}
      {scenarioId === 'general' && voiceIdLoaded && !voiceId && calibrationSkipped && (
        <Pressable
          onPress={() => { setCalibrationSkipped(false); calibration.reset(); }}
          style={styles.voiceBanner}
        >
          <View style={{ flex: 1 }}>
            <PixelText variant="caption" style={styles.voiceBannerTitle}>
              ✦ 還沒建立聲音模型
            </PixelText>
            <PixelText variant="caption" style={styles.voiceBannerSub}>
              重新開始 5 輪對話校準 →
            </PixelText>
          </View>
          <PixelText variant="title" style={styles.voiceBannerArrow}>›</PixelText>
        </Pressable>
      )}

      {/* Interview profile chip — only in 面試 scenario.
       *  Note: the orange "Start Mock Interview" CTA used to live here
       *  but moved to the bottom (replacing VoiceInput while no session
       *  is active) so users see the entry point exactly where the mic
       *  would normally sit — clearer "tap this first, THEN record" flow. */}
      {scenarioId === 'interview' && interviewProfileLoaded && (
        interviewProfile ? (
          <Pressable
            onPress={() => router.push('/interview-setup' as never)}
            style={styles.profileChip}
          >
            <View style={{ flex: 1 }}>
              <PixelText variant="caption" style={styles.profileChipKicker}>
                {t('interview.profileChipKickerExisting')}
              </PixelText>
              <PixelText variant="caption" style={styles.profileChipLabel}>
                {localizeProfileLabel(interviewProfile, t)}
              </PixelText>
            </View>
            <PixelText variant="caption" style={styles.profileChipEdit}>{t('interview.profileChipEdit')}</PixelText>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => router.push('/interview-setup' as never)}
            style={styles.voiceBanner}
          >
            <View style={{ flex: 1 }}>
              <PixelText variant="caption" style={styles.voiceBannerTitle}>
                {t('interview.profileChipKickerNew')}
              </PixelText>
              <PixelText variant="caption" style={styles.voiceBannerSub}>
                {t('interview.profileChipBannerSub')}
              </PixelText>
            </View>
            <PixelText variant="title" style={styles.voiceBannerArrow}>›</PixelText>
          </Pressable>
        )
      )}

      {/* Interview question nav strip — sticky, shows ★ 開場 / Q1 / Q2 tabs
       *  when at least one followup exists. Replaces cornerSlot inside stage. */}
      {scenarioId === 'interview' && interviewSessionId && dockState && dockState.followupCount > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.interviewNavStrip}
          contentContainerStyle={styles.interviewNavContent}
        >
          <Pressable
            onPress={() => handleInterviewDockAction({ kind: 'jump_to_opener' })}
            style={[styles.interviewNavChip, dockState.activeFollowupIdx === -1 && styles.interviewNavChipActive]}
          >
            <PixelText variant="caption" style={[styles.interviewNavText, dockState.activeFollowupIdx === -1 && styles.interviewNavTextActive]}>
              ★ {t('interview.navOpener')}
            </PixelText>
          </Pressable>
          {Array.from({ length: dockState.followupCount }, (_, i) => (
            <Pressable
              key={i}
              onPress={() => handleInterviewDockAction({ kind: 'jump_to_followup', idx: i })}
              style={[styles.interviewNavChip, dockState.activeFollowupIdx === i && styles.interviewNavChipActive]}
            >
              <PixelText variant="caption" style={[styles.interviewNavText, dockState.activeFollowupIdx === i && styles.interviewNavTextActive]}>
                Q{i + 1}
              </PixelText>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {/* Interview action dock — sticky below nav strip, not inside the stage
       *  canvas so the avatar is fully visible. Covers all phases except
       *  captioning (which stays in actionSlot), typing, review (handled
       *  by the review editor below), active recording (handled by the
       *  safety stop bar below), and followup_question (rendered inside
       *  the ScrollView so it scrolls away instead of squashing the stage). */}
      {/* Tester 0512 ("選擇下一步 區域我希望是跟著滑動的"): post-take dock
       *  phases — opener_take_*, followup_take_*, all_followups_done — moved
       *  inside the ScrollView below. Top-level dock now only renders for
       *  phases that genuinely need to be the primary CTA above the stage
       *  (opener_pick_method, saved_*). */}
      {scenarioId === 'interview' && interviewSessionId && dockState
        && !interviewCaptioning
        && voiceInputPhase !== 'recording'
        && voiceInputPhase !== 'uploading'
        && dockState.phase !== 'opener_input_typing'
        && dockState.phase !== 'followup_input_typing'
        && dockState.phase !== 'opener_input_review'
        && dockState.phase !== 'followup_input_review'
        && dockState.phase !== 'followup_question'
        && dockState.phase !== 'opener_take_unplayed'
        && dockState.phase !== 'opener_take_played'
        && dockState.phase !== 'followup_take_unplayed'
        && dockState.phase !== 'followup_take_played'
        && dockState.phase !== 'all_followups_done'
        && (
        <InterviewActionDock
          state={dockState}
          voiceInputPhase={voiceInputPhase}
          onAction={handleInterviewDockAction}
        />
      )}

      {/* Safety stop bar — always visible whenever the mic is recording,
       *  regardless of dockState phase. Prevents the stop button from
       *  disappearing due to phase timing gaps. */}
      {scenarioId === 'interview' && interviewSessionId
        && (voiceInputPhase === 'recording' || voiceInputPhase === 'uploading')
        && (
        <Pressable
          onPress={() => {
            if (voiceInputPhase === 'recording') {
              void voiceInputRef.current?.stopRecording();
            }
          }}
          disabled={voiceInputPhase === 'uploading'}
          style={[styles.recordingStopBar, voiceInputPhase === 'uploading' && { opacity: 0.6 }]}
        >
          <PixelText variant="caption" style={styles.recordingStopBarText}>
            {voiceInputPhase === 'uploading'
              ? t('interview.dockRecordingProcessing')
              : t('interview.dockStopRecording')}
          </PixelText>
        </Pressable>
      )}

      {/* Review editor — shown below the dock when voice/AI capture needs
       *  user confirmation. Larger than the in-stage version: full-width
       *  sticky panel with generous min-height so the user can comfortably
       *  read and edit before generating TTS. */}
      {scenarioId === 'interview' && interviewSessionId && dockState
        && (dockState.phase === 'opener_input_review' || dockState.phase === 'followup_input_review')
        && (
        <View style={styles.reviewEditorDock}>
          <PixelText variant="caption" style={styles.reviewEditorKicker}>
            {dockState.phase === 'followup_input_review'
              ? `Q${dockState.activeFollowupIdx + 1} · ` : ''}
            {t('interview.reviewEditorKicker')}
          </PixelText>
          <View style={styles.reviewEditorRow}>
            <TextInput
              value={interviewTypedText}
              onChangeText={setInterviewTypedText}
              placeholder={t('interview.inputPlaceholder_review')}
              placeholderTextColor="#00000055"
              multiline
              editable={voiceInputPhase === 'idle'}
              style={styles.reviewEditorInput}
              blurOnSubmit={false}
              onFocus={() => {
                setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 200);
              }}
            />
            <View style={styles.reviewEditorBtnCol}>
              <Pressable
                onPress={() => {
                  const trimmed = interviewTypedText.trim();
                  if (!trimmed) return;
                  handleInterviewDockAction({ kind: 'submit_review', text: trimmed });
                  setInterviewTypedText('');
                  Keyboard.dismiss();
                }}
                disabled={!interviewTypedText.trim()}
                style={[styles.reviewEditorSend, !interviewTypedText.trim() && styles.stageTextSendDisabled]}
              >
                <PixelText variant="caption" style={styles.stageTextSendText}>
                  {t('interview.stageReviewSubmit')}
                </PixelText>
              </Pressable>
              {/* P1 ② ③: explicit re-do button — clears pending review and
               *  drops the user back at the method picker so they can pick
               *  ✍ / 🎤 / ✨ again without committing the broken draft. */}
              <Pressable
                onPress={() => {
                  setInterviewTypedText('');
                  handleInterviewDockAction({ kind: 'discard_review' });
                  Keyboard.dismiss();
                }}
                style={styles.reviewEditorDiscard}
              >
                <PixelText variant="caption" style={styles.reviewEditorDiscardText}>
                  ↺ {t('interview.stageReviewDiscard')}
                </PixelText>
              </Pressable>
            </View>
          </View>
        </View>
      )}

      {/* Scrollable column: Mirror stage anchored at top, result panel below */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Mirror stage — ALWAYS at original size, never replaced */}
        <View style={styles.stageWrap}>
          <InteractiveStage
            scenarioId={scenarioId}
            state={scene.state}
            stats={stats}
            character={stageCharacter}
            bubbleText={bubbleText}
            actionSlot={interviewStageAction ?? reportStageAction}
            onAvatarPress={handleAvatarTap}
          />
          {/* Prompt below the avatar. Default = scenario.promptKey, but
           *  during an active mock-interview session we surface a phase-
           *  aware coaching line ("先選一個方式..." / "對麥克風念你的稿子" /
           *  "回答 Mirror 的追問") instead of the generic STAR framework
           *  blurb that doesn't match what the user is currently doing. */}
          <PixelText variant="caption" style={styles.prompt}>
            &ldquo;{
              interviewSessionId
                ? (interviewPanelRef.current?.currentInputMode() === 'typing'
                    ? t('interview.stagePrompt_typing')
                    : interviewPanelRef.current?.currentInputMode() === 'choice'
                    ? t('interview.stagePrompt_choice')
                    : interviewPanelRef.current?.currentInputMode() === 'mic'
                    ? t('interview.stagePrompt_mic')
                    : t('interview.stagePrompt_default'))
                : scenarioId === 'friends' && selectedFriend?.tagline
                ? selectedFriend.tagline
                : scenarioId === 'report' && !reportSessionId
                ? t('report.startCtaSub')
                : t(scenario.promptKey)
            }&rdquo;
          </PixelText>
          {takes.length > 0 && (
            <View style={styles.scrollHint}>
              <PixelText variant="caption" style={styles.scrollHintText}>
                ↓  {takes.length} 次嘗試 — 往下看
              </PixelText>
            </View>
          )}
          {chatReplyText && (
            <View style={styles.scrollHint}>
              <PixelText variant="caption" style={styles.scrollHintText}>
                {audioStatus === 'playing' ? t('chat.speakingHint') : t('chat.repliedHint')}
              </PixelText>
            </View>
          )}
          {!interviewSessionId && scenario.mode === 'chat' && avatarStarterText && (
            <View style={styles.avatarStarterCard}>
              <PixelText variant="caption" style={styles.avatarStarterKicker}>
                {t('chat.avatarStarterKicker')}
              </PixelText>
              <PixelText variant="caption" style={styles.avatarStarterText}>
                {avatarStarterText}
              </PixelText>
              <PixelText variant="caption" style={styles.avatarStarterHint}>
                {t('chat.avatarStarterHint')}
              </PixelText>
            </View>
          )}
        </View>

        {/* In-scroll dock — followup_question method picker AND all
         *  post-take "選擇下一步" phases. Lives inside ScrollView so it
         *  scrolls away with content instead of stacking above the stage
         *  and squashing the avatar canvas. */}
        {scenarioId === 'interview' && interviewSessionId && dockState
          && voiceInputPhase !== 'recording'
          && voiceInputPhase !== 'uploading'
          && (
            dockState.phase === 'followup_question'
            || dockState.phase === 'opener_take_unplayed'
            || dockState.phase === 'opener_take_played'
            || dockState.phase === 'followup_take_unplayed'
            || dockState.phase === 'followup_take_played'
            || dockState.phase === 'all_followups_done'
          )
          && (
          <InterviewActionDock
            state={dockState}
            voiceInputPhase={voiceInputPhase}
            onAction={handleInterviewDockAction}
          />
        )}

        {/* Friends picker — always visible in Friends scenario */}
        {scenarioId === 'friends' && friendsList.length >= 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.friendsPickerRow}
            contentContainerStyle={styles.friendsPickerContent}
          >
            {friendsList.map((f) => {
              const isSelected = f.slug === selectedFriendSlug;
              return (
                <Pressable
                  key={f.slug}
                  onPress={() => {
                    if (f.slug === selectedFriendSlug) return;
                    setSelectedFriendSlug(f.slug);
                    setChatHistory([]);
                    setChatReplyText(null);
                    void stopAllSpeak();
                  }}
                  style={[
                    styles.friendCard,
                    isSelected && { borderColor: f.avatar_color, borderWidth: 2 },
                  ]}
                >
                  {/* Avatar */}
                  {f.character_schema ? (
                    <MiniAvatarPreview
                      character={f.character_schema as unknown as MirrorCharacter}
                      size={52}
                      active={isSelected}
                    />
                  ) : (
                    <View style={[styles.friendAvatar, { backgroundColor: f.avatar_color + (isSelected ? 'ff' : '33') }]}>
                      <PixelText variant="caption" style={styles.friendEmoji}>{f.emoji}</PixelText>
                    </View>
                  )}
                  {/* Selected dot */}
                  {isSelected && (
                    <View style={[styles.friendSelectedDot, { backgroundColor: f.avatar_color }]} />
                  )}
                  <PixelText
                    variant="caption"
                    style={[styles.friendName, isSelected && { color: f.avatar_color }]}
                  >
                    {f.display_name}
                  </PixelText>
                  {f.tagline ? (
                    <PixelText variant="caption" style={styles.friendTagline} numberOfLines={2}>
                      {f.tagline}
                    </PixelText>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Chat thread (only in 閒聊 scenario) — shows the last 12 turns
         *  so the user can see what they asked before. Replay button lives
         *  on the LATEST Mirror bubble only (cached audio is for that one).
         *  Suppressed during an active mock-interview session so the panel
         *  has the full canvas to itself. */}
        {!interviewSessionId && scenario.mode === 'chat' && chatHistory.length > 0 && (
          <View style={styles.thread}>
            {chatHistory.map((turn, i) => {
              const isLatest = i === chatHistory.length - 1;
              return (
                <View key={i} style={styles.threadTurn}>
                  <View style={styles.userBubble}>
                    <PixelText variant="caption" style={styles.userKicker}>{t('chat.youKicker')}</PixelText>
                    <PixelText variant="caption" style={styles.userText}>
                      {turn.user}
                    </PixelText>
                  </View>
                  <View style={styles.mirrorBubble}>
                    <PixelText variant="caption" style={styles.mirrorKicker}>
                      {scenarioId === 'friends' ? (selectedFriend?.display_name ?? 'RAY') : 'MIRROR'}
                    </PixelText>
                    <PixelText variant="caption" style={styles.mirrorText}>
                      {turn.mirror}
                    </PixelText>
                    {isLatest && (
                      <Pressable
                        onPress={() => {
                          if (audioStatus === 'playing') return void stopAllSpeak();
                          // Use the tagged text — same key speak() used —
                          // so useSpeak's ttsCacheRef hits and we replay the
                          // local file instead of paying Fish for a re-synth.
                          void replay(turn.mirrorTagged);
                        }}
                        style={styles.replyReplay}
                      >
                        <PixelText variant="caption" style={styles.replyReplayText}>
                          {audioStatus === 'playing' ? t('chat.stopBtn') : t('chat.replayBtn')}
                        </PixelText>
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Inline mock-interview session panel. Hidden when the user dials
         *  away from interview to chat / report / etc — session state
         *  itself is preserved (interviewSessionId stays set), so dialing
         *  back to interview restores the panel without restarting. */}
        {interviewSessionId && scenarioId === 'interview' && (
          <Animated.View
            style={{
              opacity: panelEnterAnim,
              transform: [
                { translateY: panelEnterAnim.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) },
                { scale: panelEnterAnim.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
              ],
            }}
          >
            <InterviewSessionPanel
              ref={interviewPanelRef}
              sessionId={interviewSessionId}
              profile={interviewProfile}
              locale={locale}
              creditsBalance={credits}
              speak={speak}
              replay={replay}
              hasCachedAudio={hasCachedAudio}
              getCachedUri={getCachedUri}
              stopSpeak={stopAllSpeak}
              setScene={(s) => scene.setState(s)}
              audioStatus={audioStatus}
              // v3 (Day 5): different voice for follow-up questions to make the
              // role switch ("interviewer is asking now") audibly distinct.
              playAsInterviewer={replayAsInterviewer}
              onExit={() => {
                void stopAllSpeak();
                setInterviewSessionId(null);
                setDockState(null);
                scene.setState('idle');
              }}
              onError={setErrorMsg}
              onCreditsChanged={setCredits}
              onDockStateChange={setDockState}
              onScrollToReport={() => scrollRef.current?.scrollToEnd({ animated: true })}
              hideFollowupNav
            />
          </Animated.View>
        )}

        {/* Report session panel — page-by-page presentation coach. */}
        {reportSessionId && scenarioId === 'report' && (
          <ReportSessionPanel
            ref={reportPanelRef}
            sessionId={reportSessionId}
            sourceLang={reportSourceLang}
            targetLang={reportTargetLang}
            speak={speak}
            replay={replay}
            playLocalFile={playLocalFile}
            hasCachedAudio={hasCachedAudio}
            getCachedUri={getCachedUri}
            stopSpeak={stopAllSpeak}
            audioStatus={audioStatus}
            onError={setErrorMsg}
            onCreditsChanged={setCredits}
            onStartRecord={() => { void voiceInputRef.current?.startRecording(); }}
            onStopRecord={() => { void voiceInputRef.current?.stopRecording(); }}
            recordingPhase={voiceInputPhase === 'recording' ? 'recording' : voiceInputPhase === 'uploading' ? 'processing' : 'idle'}
            onExit={() => {
              void stopAllSpeak();
              setReportSessionId(null);
              scene.setState('idle');
            }}
          />
        )}

        {/* Take stack — newest first, scroll down to see history.
         *  Suppressed during a mock-interview session so the panel owns
         *  the area below the avatar (otherwise interview practice attempts
         *  would also show up here as generic "TAKE 1" cards). */}
        {!interviewSessionId && !reportSessionId && takes.map((take, idx) => {
          const prev = takes[idx + 1]; // older take
          const delta = prev ? take.data.original_score - prev.data.original_score : null;
          return (
            <View key={`${take.takeNo}-${take.data.caption_id}`} style={styles.resultWrap}>
              <View style={styles.takeHeader}>
                <PixelText variant="caption" style={styles.takeHeaderText}>
                  TAKE {take.takeNo} · {take.scenarioId}
                </PixelText>
                {delta !== null && (
                  <PixelText
                    variant="caption"
                    style={[styles.takeHeaderText, { color: delta >= 0 ? M.accent : M.inkHalf }]}
                  >
                    {delta >= 0 ? '↑' : '↓'} {Math.abs(delta).toFixed(1)} vs prev
                  </PixelText>
                )}
              </View>
              <OptimizedCard
                data={take.data}
                voiceId={voiceId}
                onRetry={() => setTakes((prev) => prev.filter((t) => t.takeNo !== take.takeNo))}
              />
            </View>
          );
        })}
      </ScrollView>

      {interviewSessionId && scenarioId === 'interview' && (
        <VoiceInput
          ref={voiceInputRef}
          hidden
          scenarioId="interview"
          mode="create"
          onRecordStart={handleRecordStart}
          onRecordEnd={handleRecordEnd}
          onCaptionComplete={handleCaptionComplete}
          onPhaseChange={setVoiceInputPhase}
          latencyMode="fast"
          onInsufficientCredits={(resets_at) => {
            scene.setState('idle');
            console.warn('Out of credits; resets at', resets_at);
          }}
        />
      )}

      {reportSessionId && scenarioId === 'report' && (
        <VoiceInput
          ref={voiceInputRef}
          hidden
          scenarioId="report"
          mode="create"
          onRecordStart={handleRecordStart}
          onRecordEnd={handleRecordEnd}
          onCaptionComplete={handleCaptionComplete}
          onPhaseChange={setVoiceInputPhase}
          latencyMode="fast"
          onInsufficientCredits={(resets_at) => {
            scene.setState('idle');
            console.warn('Out of credits; resets at', resets_at);
          }}
        />
      )}

      {/* Input area — hidden for interview/report in all states. */}
      {scenarioId !== 'interview' && scenarioId !== 'report' && (
        <View style={styles.inputArea}>
          <VoiceInput
            placeholder={
              interviewSessionId && interviewPanelRef.current?.currentInputMode() === 'typing'
                ? t('interview.inputPlaceholder_typing')
                : interviewSessionId && interviewPanelRef.current?.currentInputMode() === 'choice'
                ? t('interview.inputPlaceholder_choice')
                : interviewSessionId && interviewPanelRef.current?.currentInputMode() === 'mic'
                ? t('interview.inputPlaceholder_mic')
                : scenarioId === 'friends' && selectedFriend?.tagline
                ? selectedFriend.tagline
                : t(scenario.promptKey)
            }
            scenarioId={interviewSessionId ? 'interview' : scenarioId}
            mode="create"
            onRecordStart={handleRecordStart}
            onRecordEnd={handleRecordEnd}
            onCaptionComplete={handleCaptionComplete}
            onPhaseChange={setVoiceInputPhase}
            latencyMode={interviewSessionId || (scenario.mode === 'chat' && !calibrationActive) ? 'fast' : 'full'}
            onInsufficientCredits={(resets_at) => {
              scene.setState('idle');
              console.warn('Out of credits; resets at', resets_at);
            }}
            onSend={(text) => {
              // Block text send while calibration is running — only voice
              // advances calibration rounds; text would silently route to
              // the normal chat LLM and cause Mirror to respond out of context.
              if (calibrationActive) {
                setErrorMsg(t('calibration.voiceOnly'));
                return;
              }
              if (interviewSessionId
                && (interviewPanelRef.current?.currentInputMode() === 'typing'
                  || interviewPanelRef.current?.currentInputMode() === 'choice')) {
                interviewPanelRef.current.handleDraftSubmit(text);
                return;
              }
              if (scenario.mode === 'chat') {
                void stopAllSpeak();
                scrollRef.current?.scrollTo({ y: 0, animated: true });
                scene.toThinking();
                const llmStartedAt = Date.now();
                const replyTextFn = scenarioId === 'friends' ? friendChatReplyWithText : chatReplyWithText;
                replyTextFn(text, chatHistory, locale, scenarioId === 'friends' ? selectedFriendSlug : undefined)
                  .then(async (r) => {
                    voiceLatencyRef.current = {
                      path: scenarioId === 'friends' ? 'friend-chat-text' : 'chat-text',
                      llmMs: Date.now() - llmStartedAt,
                    };
                    if (r.creditsRemaining !== null) setCredits(r.creditsRemaining);
                    const displayText = r.data.reply_display || r.data.reply;
                    setChatReplyText(displayText);
                    setChatHistory((prev) => {
                      const next = [
                        ...prev,
                        { user: text, mirror: displayText, mirrorTagged: r.data.reply },
                      ];
                      return next.length > 12 ? next.slice(-12) : next;
                    });
                    if (r.data._debug && r.data._debug !== 'ok') {
                      setErrorMsg(`chat fallback: ${r.data._debug}`);
                    }
                    await speak(r.data.reply);
                  })
                  .catch((e) => {
                    setErrorMsg(`chat: ${(e as Error)?.message ?? e}`);
                    scene.setState('idle');
                  });
                return;
              }
              scene.simulateTurn();
            }}
          />
        </View>
      )}

      {/* Sound-check gate — one-time per user, shown ABOVE the topic picker
       *  so the user enables sound BEFORE the TTS guide kicks in. Auto-
       *  dismisses if the user has already seen it (per-user AsyncStorage). */}
      <SoundCheckGate
        enabled={calibrationActive && calibration.phase === 'pick-topic'}
        onDismiss={() => setSoundCheckPassed(true)}
      />

      {/* Topic picker — full overlay on top of stage so the avatar isn't
       *  squeezed. Only shown at the very start of calibration AND after the
       *  sound-check gate has been dismissed. */}
      {calibrationActive && calibration.phase === 'pick-topic' && soundCheckPassed && (
        <CalibrationTopicPicker
          topics={calibrationTopicsForUser(userInterests, locale)}
          onPick={(t) => calibration.start(t)}
          onSkip={() => setCalibrationSkipped(true)}
        />
      )}

      {/* One-time guided tour. Suppressed during calibration / interview
       *  session so it doesn't compete with TTS or input. Persists a
       *  per-user "done" flag in AsyncStorage on first run. */}
      <OnboardingTour
        userId={currentUserId}
        suppressed={calibrationActive || !!interviewSessionId || welcomeSpeaking}
        speak={speakAsGuide}
        stopSpeak={stopGuideSpeak}
        audioStatus={guideAudioStatus}
      />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
  },
  brand: { color: M.ink, letterSpacing: 4 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  lv: { color: M.ink, letterSpacing: 1 },
  settings: { paddingHorizontal: 4 },
  gear: { color: M.ink },
  // Wrapper around <MiniAvatarPreview>. Previously had its own border, which
  // doubled up with MiniAvatarPreview's internal `frame` border AND added 4px
  // of extra width — the asymmetric pad made the avatar look shifted right.
  // Drop the border + sizing here and let MiniAvatarPreview own the visual.
  avatarBtn: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: { paddingBottom: 16 },
  stageWrap: { paddingHorizontal: 16, paddingTop: 12 },
  prompt: {
    marginTop: 10,
    color: M.ink,
    textAlign: 'center',
    paddingHorizontal: 20,
    fontSize: 14,
    lineHeight: 20,
  },
  scrollHint: {
    marginTop: 10,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF1ED',
    alignSelf: 'center',
  },
  scrollHintText: {
    color: M.accent,
    letterSpacing: 1,
    fontSize: 11,
  },
  avatarStarterCard: {
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 5,
  },
  avatarStarterKicker: {
    color: M.accent,
    fontSize: 9,
    letterSpacing: 3,
  },
  avatarStarterText: {
    color: M.ink,
    fontSize: 13,
    lineHeight: 19,
  },
  avatarStarterHint: {
    color: M.inkHalf,
    fontSize: 10,
    lineHeight: 14,
  },
  processingDock: {
    marginHorizontal: 16,
    padding: 10,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF7F2',
    gap: 4,
  },
  processingKicker: {
    color: M.accent,
    letterSpacing: 2,
    fontSize: 10,
    textAlign: 'center',
  },
  stageStartBtn: {
    marginHorizontal: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 10,
  },
  stageStartBtnCompact: {
    paddingVertical: 10,
    gap: 0,
  },
  stageStartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stageStartMicIcon: {
    fontSize: 22,
    color: M.accent,
  },
  stageStartTitle: {
    color: M.accent,
    fontSize: 14,
    letterSpacing: 2,
    fontWeight: '700',
  },
  stageStartSub: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
    opacity: 0.75,
    marginTop: 2,
  },
  stageStartMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: M.inkHalf,
  },
  stageStartMetaItem: {
    flexShrink: 1,
  },
  stageStartMetaText: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  stageCornerRail: {
    gap: 6,
    alignItems: 'flex-end',
  },
  stageCornerBtn: {
    minWidth: 64,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    alignItems: 'center',
  },
  stageCornerBtnAccent: {
    borderColor: M.accent,
    backgroundColor: '#FFF7F2',
  },
  stageCornerText: {
    color: M.ink,
    fontSize: 10,
    letterSpacing: 1,
  },
  stageCornerTextAccent: {
    color: M.accent,
  },
  stageTextDock: {
    marginHorizontal: 16,
    padding: 10,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: '#FFFDF7F2',
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  stageTextInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 86,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    color: M.ink,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 17,
  },
  stageTextSend: {
    minHeight: 42,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageTextSendDisabled: {
    opacity: 0.35,
  },
  stageTextSendText: {
    color: M.paper,
    fontSize: 11,
    letterSpacing: 1,
  },
  recordingStopBar: {
    marginHorizontal: 16,
    marginTop: 10,
    paddingVertical: 16,
    paddingHorizontal: 14,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: M.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordingStopBarText: {
    color: M.paper,
    fontSize: 14,
    letterSpacing: 3,
  },
  reviewEditorDock: {
    marginHorizontal: 16,
    marginVertical: 8,
    padding: 12,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF7F2',
    gap: 8,
  },
  reviewEditorKicker: {
    color: M.accent,
    letterSpacing: 2,
    fontSize: 10,
  },
  reviewEditorRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  reviewEditorInput: {
    flex: 1,
    minHeight: 60,
    maxHeight: 140,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    color: M.ink,
    fontFamily: 'monospace',
    fontSize: 13,
    lineHeight: 18,
  },
  reviewEditorBtnCol: {
    gap: 6,
    justifyContent: 'center',
  },
  reviewEditorDiscard: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: M.inkHalf,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewEditorDiscardText: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 1,
  },
  reviewEditorSend: {
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultWrap: {
    marginHorizontal: 16,
    marginTop: 16,
  },
  takeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
    marginBottom: 6,
  },
  takeHeaderText: {
    color: M.ink,
    letterSpacing: 2,
    fontSize: 11,
  },
  replyBubble: {
    marginHorizontal: 16,
    marginTop: 16,
    padding: 14,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 8,
  },
  replyKicker: {
    color: M.accent,
    letterSpacing: 4,
    fontSize: 10,
  },
  replyText: {
    color: M.ink,
    lineHeight: 22,
    fontSize: 14,
  },
  replyReplay: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  replyReplayText: {
    color: M.ink,
    letterSpacing: 1,
    fontSize: 11,
  },
  thread: {
    marginHorizontal: 16,
    marginTop: 12,
    gap: 10,
  },
  threadTurn: {
    gap: 6,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    gap: 2,
  },
  userKicker: {
    color: M.inkHalf,
    fontSize: 9,
    letterSpacing: 2,
  },
  userText: {
    color: M.ink,
    fontSize: 12,
    lineHeight: 17,
  },
  mirrorBubble: {
    alignSelf: 'flex-start',
    maxWidth: '90%',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 4,
  },
  mirrorKicker: {
    color: M.accent,
    fontSize: 9,
    letterSpacing: 3,
  },
  mirrorText: {
    color: M.ink,
    fontSize: 13,
    lineHeight: 19,
  },
  inputArea: {
    marginHorizontal: 16,
    marginTop: 'auto',
    marginBottom: 12,
  },
  errorBar: {
    marginHorizontal: 16,
    marginTop: 8,
    padding: 8,
    borderWidth: BORDER,
    borderColor: '#C00',
    backgroundColor: '#FEE',
  },
  errorText: {
    color: '#900',
    fontSize: 11,
  },
  voiceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 10,
    padding: 12,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF1ED',
  },
  voiceBannerTitle: {
    color: M.accent,
    fontSize: 12,
    letterSpacing: 1,
    marginBottom: 3,
  },
  voiceBannerSub: {
    color: M.ink,
    fontSize: 11,
    lineHeight: 14,
  },
  voiceBannerArrow: {
    color: M.accent,
    fontSize: 20,
    paddingHorizontal: 8,
  },
  profileChip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  profileChipKicker: {
    color: M.inkHalf,
    fontSize: 9,
    letterSpacing: 1,
    marginBottom: 2,
  },
  profileChipLabel: {
    color: M.ink,
    fontSize: 13,
    letterSpacing: 1,
  },
  profileChipEdit: {
    color: M.accent,
    fontSize: 11,
    letterSpacing: 1,
    paddingHorizontal: 6,
  },
  reportStartDock: {
    marginHorizontal: 16,
    padding: 10,
    gap: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  reportLangRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reportLangLabel: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 1,
    width: 54,
  },
  reportLangPicker: {
    flexDirection: 'row',
    gap: 6,
  },
  reportLangChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  reportLangChipActive: {
    backgroundColor: M.ink,
  },
  reportLangChipText: {
    color: M.ink,
    fontSize: 10,
    letterSpacing: 1,
  },
  reportLangChipTextActive: {
    color: M.paper,
  },
  friendsPickerRow: {
    marginHorizontal: 16,
    marginTop: 12,
    flexGrow: 0,
  },
  friendsPickerContent: {
    gap: 10,
    paddingRight: 8,
  },
  friendCard: {
    width: 120,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 6,
    alignItems: 'center',
  },
  friendAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendSelectedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: -2,
  },
  friendEmoji: {
    fontSize: 26,
  },
  friendName: {
    color: M.ink,
    fontSize: 10,
    letterSpacing: 2,
    fontWeight: '700',
  },
  friendTagline: {
    color: M.inkHalf,
    fontSize: 9,
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  interviewNavStrip: {
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
    backgroundColor: M.paper,
    flexGrow: 0,
  },
  interviewNavContent: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  interviewNavChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  interviewNavChipActive: {
    backgroundColor: M.ink,
  },
  interviewNavText: {
    color: M.ink,
    fontSize: 10,
    letterSpacing: 1,
  },
  interviewNavTextActive: {
    color: M.paper,
  },
});
