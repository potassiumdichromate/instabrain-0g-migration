/**
 * InterviewSessionPanel — v3 (2026-04-26 Day 4)
 *
 * v3 changes vs v2 (2026-04-23):
 *   • Stage-2 MODE PICKER between raw input capture and optimize-text:
 *     - 🎧 Shadow = full rewrite + tips + 🔊 listen button
 *     - 💬 Critique = visual bullet tips + spoken coaching script, with the
 *                    full optimized opener available as an optional stage action
 *   • CRITIQUE ITERATION: when user retakes in critique mode, calls
 *     /api/interview/session/compare → renders ✓ improved / ✗ still_needs /
 *     + new_observations panel above the new Take card.
 *   • FOLLOW-UP role switch: kicker MIRROR ? → INTERVIEWER ? + accent color
 *     change to signal "different person asking now". Voice swap is data-
 *     ready (interviewer_voice_id on followup row + props.playAsInterviewer
 *     callback if parent provides it) but falls back to user voice clone
 *     when callback isn't passed.
 *   • SESSION REPORT: 💾 Save now also calls /api/interview/session/report
 *     and renders the report inline — opener summary, follow-up summaries,
 *     common strengths, needs work, next focus, cross_lingual_dimensions.
 *
 * Preserved from v2:
 *   • 3-mode input picker for opener (✍ type / 🎤 speak / ✨ AI draft)
 *   • Input-routing handles (isExpectingInput / currentInputMode) so parent's
 *     VoiceInput stays in sync
 *   • Audio gates (inputBlocked / ttsGenerating) so user can't talk over Mirror
 *   • Cache-aware replay button (🔁 vs 🔊)
 *   • Free navigation between takes (no forced phase progression)
 */

import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Share, StyleSheet, TextInput, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { getScenario } from '@/constants/scenarios';
import { BORDER, M } from '@/constants/theme';
import {
  completeInterviewSession,
  compareTakes,
  generateFollowup,
  generateSessionReport,
  resolveInterviewPlayback,
  setSessionDraft,
  type CompareResult,
  type FollowupRowV3,
  type InterviewProfile,
  type InterviewPlaybackKind,
  type SessionReport,
  type SupportedReplyLocale,
} from '@/lib/interview';
import { optimizeText } from '@/lib/scenario';
import type { SceneState } from '@/lib/stage/sceneState';
import type { VoiceCaption } from '@/lib/voice';
import type { InterviewDockAction, InterviewDockState } from '@/lib/interviewDock';

// ─── Types ──────────────────────────────────────────────────────────────────

type DraftMode = 'user' | 'mirror_generate' | 'voice_record' | null;

interface Take {
  original: string;
  /** In critique mode this is generated but hidden unless the user opts in. */
  optimized: string;
  /** Tagged version for optional optimized-opener playback. */
  optimizedTagged: string;
  tips: string[];
  /** Conversational coaching script for TTS. Visual UI still renders tips. */
  coachingScript: string;
  replyLocale: SupportedReplyLocale;
  adjustments: string[];
  source: 'typed' | 'spoken' | 'ai_generated';
  /** v3: which mode the user picked for this take. Drives card rendering. */
  mode_used: 'shadow' | 'critique';
}

interface PendingInput {
  source: 'typed' | 'spoken' | 'ai_generated';
  text: string;
}

interface FollowupTurn extends FollowupRowV3 {
  answer: Take | null;
  /** Last take before user retook — kept for critique-mode compare. */
  prevAnswer: Take | null;
  pendingInput: PendingInput | null;
  compareResult: CompareResult | null;
}

interface PlaybackChatMessage {
  id: string;
  kind: InterviewPlaybackKind;
  locale: SupportedReplyLocale;
  /** What's shown on screen — the natural-language transcript. */
  text: string;
  /** What was sent to TTS (may include prosody tags). v4.8: stored so the
   *  per-entry replay button can hit the TTS cache exactly, and the share
   *  button can resolve the cached MP3 URI for the iOS share sheet. */
  audioText: string;
  instruction: string | null;
}

const MIXED_CJK_GLOBAL_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g;
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const KANA_RE = /[\u3040-\u30ff]/;
const LATIN_WORD_RE = /[A-Za-z]+/g;

function playbackTextLooksWrongLocale(locale: SupportedReplyLocale, text: string) {
  if (locale === 'en') {
    const cjkChars = text.match(MIXED_CJK_GLOBAL_RE)?.length ?? 0;
    const latinWords = text.match(LATIN_WORD_RE)?.length ?? 0;
    // v4.4 (2026-04-27) — tightened from `cjkChars >= 12` to `>= 4`. The
    // old threshold let short replies like "我是蔡秉瑞" pass as English
    // when the playback resolver returned mislabeled text. 4 CJK chars is
    // already a clear signal of a leaked Chinese sentence.
    return cjkChars >= 4 && cjkChars > latinWords;
  }
  // Japanese answers usually contain kana. If a long "ja" response is only
  // Han characters, it is almost certainly leaked Traditional Chinese.
  if (locale === 'ja') return CJK_RE.test(text) && !KANA_RE.test(text);
  return false;
}

// v4.6: synthetic empty Take for the followup_question preview chooser.
// `replyLocale` is set to the user's target so requestPlayback's same-language
// short-circuit doesn't fire — but with `followupContextForCall` set, the
// new check skips the short-circuit anyway. Empty fields force the backend
// into PREVIEW MODE (text < 15 chars + followupContext present).
function makePreviewTake(targetLocale: SupportedReplyLocale): Take {
  return {
    original: '',
    optimized: '',
    optimizedTagged: '',
    tips: [],
    coachingScript: '',
    replyLocale: targetLocale,
    adjustments: [],
    source: 'ai_generated',
    mode_used: 'shadow',
  };
}

// v4.9 (2026-04-29): detect the language of the user's typed/spoken draft
// so the FIRST optimize call replies in the same language. Without this,
// `profile.practice_lang` (set during onboarding for cross-lingual practice)
// would force English advice on a Chinese opener — surprising the user.
// The chooser still lets them switch languages on demand afterwards.
function detectInputLocale(text: string, fallback: SupportedReplyLocale): SupportedReplyLocale {
  const sample = text.slice(0, 600);
  const han = (sample.match(/[㐀-鿿豈-﫿]/g)?.length ?? 0);
  const kana = (sample.match(/[぀-ヿ]/g)?.length ?? 0);
  const latin = (sample.match(/[A-Za-z]/g)?.length ?? 0);
  // Kana presence is the strongest Japanese signal — even a few kana in an
  // otherwise Han-only paragraph means the user is writing Japanese.
  if (kana >= 3) return 'ja';
  // Han-dominant + ≤ a sprinkle of Latin (proper nouns, acronyms): Chinese.
  if (han >= 4 && han > Math.max(latin / 4, 4)) return 'zh-TW';
  // Latin-dominant: English.
  if (latin >= 20 && han < 4) return 'en';
  return fallback;
}

function isRecoverablePlaybackRoute(e: unknown) {
  const msg = (e as Error)?.message ?? '';
  return msg.includes('/api/interview/session/playback failed: 404')
    || msg.includes('PLAYBACK_LOCALE_MISMATCH');
}

export interface InterviewSessionPanelProps {
  sessionId: string;
  profile: InterviewProfile | null;
  /** UI locale (used as fallback when profile.practice_lang is null). */
  locale: SupportedReplyLocale;
  creditsBalance: number | null;
  speak: (text: string) => Promise<void> | void;
  replay: (text: string) => Promise<void> | void;
  hasCachedAudio: (text: string) => boolean;
  /** v4.8: returns the cached MP3 URI for a previously-played text, used by
   *  the playback log's per-entry replay + share buttons. */
  getCachedUri?: (text: string) => string | null;
  stopSpeak: () => Promise<void> | void;
  setScene: (s: SceneState) => void;
  audioStatus: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  onExit: () => void;
  onError: (msg: string) => void;
  onCreditsChanged: (balance: number | null) => void;
  /** v3 (optional): if parent provides this, follow-up question playback
   *  uses the GUIDE/interviewer voice. If absent, falls back to `replay`
   *  (user's own voice clone). Day 5 polish item. */
  playAsInterviewer?: (text: string) => Promise<void> | void;
  /** v4 (2026-04-27): emitted whenever the panel's internal state shifts in
   *  a way the InterviewActionDock cares about. Parent owns the dock state
   *  and renders <InterviewActionDock> directly under the Mirror avatar. */
  onDockStateChange?: (state: InterviewDockState) => void;
  /** v4: parent-supplied scroll callback for the dock's "view report" CTA.
   *  Lets the dock scroll the page to the report card without having to
   *  bubble up another ref. */
  onScrollToReport?: () => void;
  /** When true, suppress the inline followup nav strip (parent renders it
   *  as a sticky strip outside the scroll view). */
  hideFollowupNav?: boolean;
}

export interface InterviewSessionPanelHandle {
  handleCaption(caption: VoiceCaption): void;
  handleDraftSubmit(text: string): void;
  isExpectingInput(): boolean;
  currentInputMode(): 'typing' | 'mic' | 'choice' | 'idle';
  /** v4: action dispatcher for the avatar-anchored InterviewActionDock. */
  triggerAction(action: InterviewDockAction): void;
}

// ─── Component ──────────────────────────────────────────────────────────────

export const InterviewSessionPanel = React.forwardRef<
  InterviewSessionPanelHandle,
  InterviewSessionPanelProps
>(function InterviewSessionPanel(
  {
    sessionId, profile, locale, creditsBalance,
    speak, replay, hasCachedAudio, getCachedUri, stopSpeak,
    setScene, audioStatus, onExit, onError, onCreditsChanged,
    playAsInterviewer, onDockStateChange, onScrollToReport, hideFollowupNav,
  },
  ref,
) {
  const { t } = useTranslation();
  const interviewScenario = useMemo(() => getScenario('interview'), []);

  // The locale Mirror should reply in — practice_lang from profile if set
  // (cross-lingual practice), else UI locale.
  const replyLocale: SupportedReplyLocale = profile?.practice_lang ?? locale;

  // ─── Top-level take state ─────────────────────────────────────────────────
  const [draftMode, setDraftMode] = useState<DraftMode>(null);
  const [opener, setOpener] = useState<Take | null>(null);
  /** Last opener take before retake — for critique compare. */
  const [prevOpener, setPrevOpener] = useState<Take | null>(null);
  /** Compare result for the OPENER position (only set when current take is
   *  critique mode AND prevOpener exists). */
  const [openerCompare, setOpenerCompare] = useState<CompareResult | null>(null);
  /** Raw input captured but awaiting mode pick (Stage-2). */
  const [openerPending, setOpenerPending] = useState<PendingInput | null>(null);
  /** Captured voice/AI text waiting for user to review/edit before optimizing. */
  const [reviewPending, setReviewPending] = useState<{ source: 'spoken' | 'ai_generated'; text: string } | null>(null);

  const [followups, setFollowups] = useState<FollowupTurn[]>([]);
  const [activeFollowupIdx, setActiveFollowupIdx] = useState<number>(-1);

  // Transient busy flags
  const [generatingDraft, setGeneratingDraft] = useState(false);
  const [generatingFollowup, setGeneratingFollowup] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [ttsGenerating, setTtsGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [playbackLocale, setPlaybackLocale] = useState<SupportedReplyLocale>(replyLocale);
  const playbackLocaleRef = useRef<SupportedReplyLocale>(replyLocale);
  // v4.7 (2026-04-29): added `contextId` so the toggle-off check inside
  // requestPlayback distinguishes opener vs followup-preview vs followup-answer.
  // Without it, an active opener-EN-optimized playback would silently swallow
  // a click on Q1's followup chooser with the same {kind,locale} (the audio
  // stops but no new playback fires — feels broken).
  const activePlaybackRef = useRef<{ kind: InterviewPlaybackKind; locale: SupportedReplyLocale; contextId: string } | null>(null);
  const [lastPlaybackKind, setLastPlaybackKind] = useState<InterviewPlaybackKind>('advice');
  const [playbackThreads, setPlaybackThreads] = useState<Record<string, PlaybackChatMessage[]>>({});
  // Inline edit of transcript entries before replay
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');

  // v4.5 (2026-04-29) — per-take, per-locale translation cache. The first
  // time the user requests EN/JA playback for a Chinese take, we hit
  // /api/scenario/optimize-text. Subsequent re-clicks of the same locale
  // SHOULD hit the cache (no LLM round-trip, no extra credit charge, no
  // chance of a flaky locale-leak failure on retry). Keyed by playbackKeyFor
  // so it survives across follow-up turns within the same session.
  const [translationCache, setTranslationCache] = useState<
    Record<string, Partial<Record<SupportedReplyLocale, { optimized: string; optimizedTagged: string; coachingScript: string }>>>
  >({});

  // v3: session report
  const [sessionReport, setSessionReport] = useState<SessionReport | null>(null);
  const [generatingReport, setGeneratingReport] = useState(false);

  const commitPlaybackLocale = useCallback((nextLocale: SupportedReplyLocale) => {
    playbackLocaleRef.current = nextLocale;
    setPlaybackLocale(nextLocale);
  }, []);

  useEffect(() => {
    commitPlaybackLocale(replyLocale);
  }, [commitPlaybackLocale, replyLocale]);

  // ─── Helpers ──────────────────────────────────────────────────────────────

  const currentFollowup = activeFollowupIdx >= 0 ? followups[activeFollowupIdx] : null;
  const onOpener = activeFollowupIdx < 0;
  const currentTake = currentFollowup?.answer ?? opener;
  const currentPending = onOpener ? openerPending : (currentFollowup?.pendingInput ?? null);
  const currentPrev = onOpener ? prevOpener : (currentFollowup?.prevAnswer ?? null);
  const currentCompare = onOpener ? openerCompare : (currentFollowup?.compareResult ?? null);

  useEffect(() => {
    setLastPlaybackKind('advice');
  }, [currentTake]);

  // v4.7: include the followup question in the cache key so PREVIEW takes
  // (which all share empty original/optimized) don't collide across different
  // Qs. Without this, a preview generated for Q1 in EN would be served back
  // for Q2's "聽優化回答" click — wrong answer, wrong context.
  const playbackKeyFor = useCallback((take: Take, followupCtx?: { question: string }) => {
    return [
      take.source,
      take.mode_used,
      take.original.slice(0, 80),
      take.optimized.slice(0, 80),
      followupCtx ? `Q:${followupCtx.question.slice(0, 80)}` : '',
    ].join('|');
  }, []);

  const appendPlaybackMessage = useCallback((take: Take, message: Omit<PlaybackChatMessage, 'id'>, followupCtx?: { question: string }) => {
    const key = playbackKeyFor(take, followupCtx);
    setPlaybackThreads((prev) => {
      const next = prev[key] ?? [];
      return {
        ...prev,
        [key]: [
          ...next,
          { ...message, id: `${Date.now()}-${next.length}` },
        ].slice(-6),
      };
    });
  }, [playbackKeyFor]);

  const inferPlaybackIntent = useCallback((
    instruction: string,
    fallbackKind: InterviewPlaybackKind,
    fallbackLocale: SupportedReplyLocale,
  ) => {
    const lower = instruction.toLowerCase();
    const kind: InterviewPlaybackKind =
      /建議|回饋|講評|feedback|advice|critique|delivery|coach/.test(lower)
        ? 'advice'
        : /優化|完整|稿|念|shadow|optimized|opener|script|polished/.test(lower)
        ? 'optimized'
        : fallbackKind;
    const locale: SupportedReplyLocale =
      /英文|英語|english|\ben\b/.test(lower)
        ? 'en'
        : /日文|日語|日本語|japanese|\bja\b/.test(lower)
        ? 'ja'
        : /中文|國語|繁中|mandarin|chinese|zh/.test(lower)
        ? 'zh-TW'
        : fallbackLocale;
    return { kind, locale };
  }, []);

  const fallbackPlaybackText = useCallback(async (
    take: Take,
    kind: InterviewPlaybackKind,
    targetLocale: SupportedReplyLocale,
    // v4.6: caller passes followupContext when this take belongs to a Q-turn
    // (panel resolves it from currentFollowup at dispatch time — keeping it
    // out of the closure avoids stale-state issues across follow-ups).
    followupContextForCall?: { question: string; opener_excerpt?: string },
  ) => {
    if (targetLocale === take.replyLocale && !followupContextForCall) {
      return {
        kind,
        locale: targetLocale,
        displayText: kind === 'optimized' ? take.optimized : take.coachingScript,
        audioText: kind === 'optimized' ? take.optimizedTagged : take.coachingScript,
      };
    }

    // v4.5: cache hit — re-use prior translation, no API call.
    // v4.7: pass followupContextForCall so per-Q previews don't collide.
    const cacheKey = playbackKeyFor(take, followupContextForCall);
    const cached = translationCache[cacheKey]?.[targetLocale];
    if (cached) {
      return {
        kind,
        locale: targetLocale,
        displayText: kind === 'optimized' ? cached.optimized : cached.coachingScript,
        audioText: kind === 'optimized' ? cached.optimizedTagged : cached.coachingScript,
      };
    }

    // v4.11: client-side guard for shadow-mode min length. The backend
    // requires ≥15 chars for shadow mode (the path this function takes when
    // translating to a different locale). Without this guard, takes saved
    // via critique mode (which only needs 5 chars) blow up here when the
    // user picks a different language — surfacing the raw 400 JSON in the
    // error bar AND leaving the panel in a broken state. Tester-reported
    // Issue ①. Match the same gate handleSelectMode already uses for
    // initial submission so the UX is consistent across both paths.
    const textToOptimize = kind === 'optimized' ? take.optimized || take.original : take.original;
    if (textToOptimize.trim().length < 15 && !followupContextForCall) {
      throw new Error(t('interview.tooShortForTranslate'));
    }

    let opt: Awaited<ReturnType<typeof optimizeText>>;
    try {
      opt = await optimizeText({
        text: textToOptimize,
        scenarioId: 'interview',
        sliderDelta: interviewScenario.sliderDelta,
        replyLocale: targetLocale,
        mode: 'shadow',
        followupContext: followupContextForCall,
      });
    } catch (e) {
      const msg = (e as Error)?.message ?? '';
      // Backend may still reject (e.g. race where we cached an older take's
      // length before a re-record). Translate TEXT_TOO_SHORT into the same
      // friendly i18n message so the raw 400 JSON never reaches the toast.
      if (msg.includes('TEXT_TOO_SHORT')) {
        throw new Error(t('interview.tooShortForTranslate'));
      }
      // v4.5: backend now returns 422 + LOCALE_MISMATCH when Gemini ignored
      // the language directive even after a server-side retry. Surface a
      // clean message to the user instead of the raw "/api/... failed: 422 …".
      if (msg.includes('LOCALE_MISMATCH') || msg.includes('422')) {
        const langName = targetLocale === 'en' ? 'English' : targetLocale === 'ja' ? '日本語' : '繁體中文';
        throw new Error(`Mirror 沒能成功翻譯成 ${langName}，請再試一次（已退費）。`);
      }
      throw e;
    }
    const displayText = kind === 'optimized'
      ? opt.data.optimized
      : opt.data.coaching_script || (opt.data.delivery_tips ?? []).join(' ');
    const audioText = kind === 'optimized'
      ? opt.data.optimized_tagged || opt.data.optimized
      : displayText;
    if (opt.creditsRemaining !== null) onCreditsChanged(opt.creditsRemaining);
    // Defense in depth: server-side validator should have caught wrong-locale
    // output and returned 422, but we keep this client-side guard so a
    // backend regression cannot silently push wrong-language audio.
    if (
      playbackTextLooksWrongLocale(targetLocale, opt.data.optimized)
      || playbackTextLooksWrongLocale(targetLocale, opt.data.coaching_script ?? '')
    ) {
      const langName = targetLocale === 'en' ? 'English' : targetLocale === 'ja' ? '日本語' : '繁體中文';
      throw new Error(`Mirror 沒能成功翻譯成 ${langName}，請再試一次。`);
    }
    setTranslationCache((prev) => {
      const existing = prev[cacheKey] ?? {};
      return {
        ...prev,
        [cacheKey]: {
          ...existing,
          [targetLocale]: {
            optimized: opt.data.optimized,
            optimizedTagged: opt.data.optimized_tagged || opt.data.optimized,
            coachingScript: opt.data.coaching_script || (opt.data.delivery_tips ?? []).join(' '),
          },
        },
      };
    });
    return { kind, locale: targetLocale, displayText, audioText };
  }, [interviewScenario.sliderDelta, onCreditsChanged, playbackKeyFor, translationCache, t]);

  /** v3: dedicated path for follow-up questions — uses interviewer voice if
   *  parent supplied playAsInterviewer, else falls back to user voice. */
  const playInterviewerLine = useCallback(async (text: string) => {
    setTtsGenerating(true);
    try {
      if (playAsInterviewer) await playAsInterviewer(text);
      else await replay(text);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setTtsGenerating(false);
    }
  }, [playAsInterviewer, replay, onError]);

  const stopPlaybackNow = useCallback(async () => {
    activePlaybackRef.current = null;
    await stopSpeak();
    setTtsGenerating(false);
  }, [stopSpeak]);

  const hardStopAudio = useCallback(() => {
    void stopPlaybackNow();
  }, [stopPlaybackNow]);

  const requestPlayback = useCallback(async (
    take: Take,
    fallbackKind: InterviewPlaybackKind,
    localeOverride?: SupportedReplyLocale,
    instruction?: string,
    // v4.6: caller passes followupContext when this take is a Q-turn answer.
    // When set, we skip the same-language short-circuit because Q-aware advice
    // is qualitatively different from the cached generic coaching/optimized.
    followupContextForCall?: { question: string; opener_excerpt?: string },
  ) => {
    const targetLocale = localeOverride ?? playbackLocaleRef.current;
    const instructionText = instruction?.trim() ?? '';
    const intent = inferPlaybackIntent(instructionText, fallbackKind, targetLocale);
    // v4.7: contextId distinguishes opener vs followup-preview vs followup-answer
    // playback. Without it the {kind,locale}-only check on the active playback
    // ref makes a Q1 chooser click silently no-op when the opener was last
    // played with the same kind+locale.
    const contextId = followupContextForCall
      ? `fu-${take.original ? 'a' : 'p'}-${followupContextForCall.question.slice(0, 60)}`
      : `op-${(take.original || take.optimized).slice(0, 60)}`;
    if (audioStatus === 'playing') {
      const activePlayback = activePlaybackRef.current;
      await stopPlaybackNow();
      if (
        activePlayback?.kind === intent.kind
        && activePlayback.locale === intent.locale
        && activePlayback.contextId === contextId
      ) {
        return;
      }
    }
    setTtsGenerating(true);
    let speechHandedOff = false;
    try {
      // v4.6: short-circuit only when no Q-context — Q-aware advice / optimized
      // must always go through fallbackPlaybackText so the prompt incorporates
      // the followup question (the cached take fields are NOT Q-aware).
      if (!instructionText && intent.locale === take.replyLocale && !followupContextForCall) {
        const displayText = intent.kind === 'optimized' ? take.optimized : take.coachingScript;
        const sameLocaleAudioText = intent.kind === 'optimized' ? take.optimizedTagged : take.coachingScript;
        appendPlaybackMessage(take, {
          kind: intent.kind,
          locale: intent.locale,
          text: displayText,
          audioText: sameLocaleAudioText,
          instruction: null,
        });
        commitPlaybackLocale(intent.locale);
        setLastPlaybackKind(intent.kind);
        activePlaybackRef.current = { kind: intent.kind, locale: intent.locale, contextId };
        speechHandedOff = true;
        if (intent.kind === 'optimized') {
          await replay(take.optimizedTagged);
        } else {
          await speak(take.coachingScript);
        }
        return;
      }

      setScene('thinking');
      let resolved: {
        kind: InterviewPlaybackKind;
        locale: SupportedReplyLocale;
        displayText: string;
        audioText: string;
      };
      // v4.4 (2026-04-27): explicit button click + locale mismatch goes
      // STRAIGHT to fallbackPlaybackText (deterministic optimize-text with
      // replyLocale). The Gemini "playback resolver" endpoint was leaking
      // Chinese text into EN-labelled responses (validators caught some
      // but not all — see error_language_switch.png). The resolver was
      // designed for free-form voice instructions ("再用日文唸一次") where
      // intent inference matters; for chooser-button clicks we already know
      // exactly which {kind, locale} we want, so skip the LLM round-trip
      // and use the deterministic translation path.
      if (!instructionText && (intent.locale !== take.replyLocale || followupContextForCall)) {
        resolved = await fallbackPlaybackText(take, intent.kind, intent.locale, followupContextForCall);
      } else {
        try {
          const r = await resolveInterviewPlayback({
            sessionId,
            instruction: instructionText,
            fallbackKind: intent.kind,
            fallbackLocale: intent.locale,
            take: {
              original: take.original,
              optimized: take.optimized,
              coachingScript: take.coachingScript,
              tips: take.tips,
            },
          });
          if (r.creditsRemaining !== null) onCreditsChanged(r.creditsRemaining);
          resolved = {
            kind: r.data.kind,
            locale: r.data.reply_locale,
            displayText: r.data.tts_text,
            audioText: r.data.tts_text,
          };
          if (
            resolved.locale !== intent.locale
            || (!instructionText && resolved.kind !== intent.kind)
            || playbackTextLooksWrongLocale(resolved.locale, resolved.displayText)
          ) {
            resolved = await fallbackPlaybackText(take, intent.kind, intent.locale, followupContextForCall);
          }
        } catch (e) {
          if (!isRecoverablePlaybackRoute(e)) throw e;
          resolved = await fallbackPlaybackText(take, intent.kind, intent.locale, followupContextForCall);
        }
      }
      if (resolved.locale !== intent.locale || playbackTextLooksWrongLocale(resolved.locale, resolved.displayText)) {
        throw new Error('Mirror 這次沒有成功切換語言，請再試一次。');
      }
      commitPlaybackLocale(resolved.locale);
      setLastPlaybackKind(resolved.kind);
      appendPlaybackMessage(take, {
        kind: resolved.kind,
        locale: resolved.locale,
        text: resolved.displayText,
        audioText: resolved.audioText,
        instruction: instructionText || null,
      }, followupContextForCall);
      activePlaybackRef.current = { kind: resolved.kind, locale: resolved.locale, contextId };
      speechHandedOff = true;
      await speak(resolved.audioText);
    } catch (e) {
      activePlaybackRef.current = null;
      // v4.5: revert chooser highlight to take.replyLocale on failure so the
      // dock no longer claims EN/JA is "active" when no audio actually plays.
      // The dock's useEffect mirrors playbackLocale into selectedLocale once
      // ttsGenerating + audioPlaying both go false.
      commitPlaybackLocale(take.replyLocale);
      onError((e as Error).message);
    } finally {
      setTtsGenerating(false);
      // The TTS hook owns speaking -> idle once audio actually finishes. Do not
      // clear the scene here after stream setup, or the avatar bubble vanishes
      // while audio is still playing.
      if (!speechHandedOff) setScene('idle');
    }
  }, [
    audioStatus,
    stopPlaybackNow,
    commitPlaybackLocale,
    inferPlaybackIntent,
    appendPlaybackMessage,
    fallbackPlaybackText,
    sessionId,
    replay,
    speak,
    setScene,
    onCreditsChanged,
    onError,
  ]);

  const handlePlaybackInstruction = useCallback((instruction: string) => {
    const take = currentTake;
    if (!take) return false;
    void requestPlayback(take, lastPlaybackKind, playbackLocaleRef.current, instruction);
    return true;
  }, [currentTake, requestPlayback, lastPlaybackKind]);

  const takeFromOptimizeResult = useCallback(
    (
      data: Awaited<ReturnType<typeof optimizeText>>['data'],
      original: string,
      source: Take['source'],
      mode: 'shadow' | 'critique',
    ): Take => ({
      original,
      optimized: data.optimized || original,
      optimizedTagged: data.optimized_tagged || data.optimized || original,
      tips: data.delivery_tips ?? [],
      coachingScript: data.coaching_script || (data.delivery_tips ?? []).join('。'),
      replyLocale: data.reply_locale ?? replyLocale,
      adjustments: data.adjustments ?? [],
      source,
      mode_used: mode,
    }),
    [replyLocale],
  );

  // ─── Phase A: capture raw input (defer optimize-text until mode picked) ──

  const handleDraftSubmit = useCallback((text: string) => {
    if (!sessionId) return;
    const trimmed = text.trim();
    if (currentTake && !currentPending && draftMode === null) {
      handlePlaybackInstruction(trimmed);
      return;
    }
    // v3 fix: lowered from 30 → 5 to match backend critique floor. Mode-specific
    // length validation now happens in handleSelectMode after the user picks
    // Shadow vs Critique (critique tolerates shorter input).
    if (trimmed.length < 5) {
      onError(t('interview.tooShortBase'));
      return;
    }
    if (onOpener) {
      setOpenerPending({ source: 'typed', text: trimmed });
    } else {
      setFollowups((prev) => {
        const next = [...prev];
        next[activeFollowupIdx] = {
          ...next[activeFollowupIdx],
          pendingInput: { source: 'typed', text: trimmed },
        };
        return next;
      });
    }
  }, [
    sessionId,
    currentTake,
    currentPending,
    draftMode,
    handlePlaybackInstruction,
    onOpener,
    activeFollowupIdx,
    onError,
    t,
  ]);

  const handleCaption = useCallback((caption: VoiceCaption) => {
    if (!sessionId) return;
    if (ttsGenerating || audioStatus === 'playing') return;
    const trimmed = caption.plain_transcript.trim();
    if (trimmed.length < 5) {
      onError(t('common.captionFailedTitle'));
      return;
    }
    // v4.1 (2026-04-27): treat NEW recordings as retake intent when a take
    // already exists at this position. Previously routed to playback
    // instructions, which hijacked actual practice attempts — user recorded
    // an English retake of an already-answered opener and got back the
    // original Chinese critique audio (Gemini's playback-instruction parser
    // interpreted the English transcript as a "play in 中文 again" command).
    //
    // New behaviour: stash previous take into prevOpener/prevAnswer so the
    // critique-mode compare endpoint can show ✓ improved / ✗ still_needs,
    // then immediately set the new pendingInput which the auto-critique
    // useEffect picks up. Voice = retake, always. Power users still control
    // playback locale via the chooser UI in the dock.
    const positionAlreadyAnswered = onOpener
      ? !!opener
      : !!(currentFollowup && currentFollowup.answer);
    if (positionAlreadyAnswered && !currentPending) {
      hardStopAudio();
      if (onOpener) {
        setPrevOpener(opener);
        setOpener(null);
        setOpenerCompare(null);
      } else {
        setFollowups((prev) => {
          const next = [...prev];
          const cur = next[activeFollowupIdx];
          next[activeFollowupIdx] = {
            ...cur,
            prevAnswer: cur.answer,
            answer: null,
            compareResult: null,
            pendingInput: null,
          };
          return next;
        });
      }
      setReviewPending({ source: 'spoken', text: trimmed });
      return;
    }
    setReviewPending({ source: 'spoken', text: trimmed });
  }, [
    sessionId,
    opener,
    currentFollowup,
    currentPending,
    hardStopAudio,
    onOpener,
    activeFollowupIdx,
    ttsGenerating,
    audioStatus,
    onError,
    t,
  ]);

  // ─── Phase B: user picks mode, we call optimize-text + (maybe) compare ──

  const commitTake = useCallback((take: Take, compare: CompareResult | null) => {
    if (onOpener) {
      setOpener(take);
      setOpenerCompare(compare);
      setOpenerPending(null);
    } else {
      setFollowups((prev) => {
        const next = [...prev];
        next[activeFollowupIdx] = {
          ...next[activeFollowupIdx],
          answer: take,
          compareResult: compare,
          pendingInput: null,
        };
        return next;
      });
    }
  }, [onOpener, activeFollowupIdx]);

  const handleSelectMode = useCallback(async (mode: 'shadow' | 'critique') => {
    const pending = currentPending;
    if (!pending || !sessionId) return;
    // v3 fix: pre-check text length per mode so we don't waste a backend round-trip
    // and can tell the user *which* mode would have worked.
    const minLen = mode === 'critique' ? 5 : 15;
    if (pending.text.length < minLen) {
      onError(t('interview.tooShortForMode', { mode, minLen }));
      return;
    }
    setOptimizing(true);
    setScene('thinking');
    // v4.9: match reply language to the user's typed/spoken language. The
    // user can still switch via the chooser later. profile.practice_lang
    // becomes the FALLBACK (used when detection is ambiguous).
    const detectedLocale = detectInputLocale(pending.text, replyLocale);
    try {
      const opt = await optimizeText({
        text: pending.text,
        scenarioId: 'interview',
        sliderDelta: interviewScenario.sliderDelta,
        replyLocale: detectedLocale,
        mode,
      });
      const newTake = takeFromOptimizeResult(opt.data, pending.text, pending.source, mode);

      // v3 critique iteration: if there's a prev take + new mode is critique,
      // compute the delta. Skip when prev is missing (first take of the
      // position) or when mode is shadow (the optimized rewrite IS the
      // feedback in shadow mode — no compare needed).
      let compare: CompareResult | null = null;
      if (currentPrev && mode === 'critique') {
        setComparing(true);
        try {
          const cmp = await compareTakes({
            sessionId,
            takeContext: onOpener ? 'opener' : { kind: 'followup', idx: activeFollowupIdx as 0 | 1 },
            prevTranscript: currentPrev.original,
            prevTips: currentPrev.tips,
            newTranscript: pending.text,
            replyLocale: detectedLocale,
          });
          compare = cmp.data;
        } catch (e) {
          // Non-fatal — log but still commit the take. Compare is a bonus.
          console.warn('[interview] compareTakes failed:', (e as Error).message);
        } finally {
          setComparing(false);
        }
      }

      // Persist opener draft to the session row (so saved-session works).
      if (onOpener) {
        try {
          await setSessionDraft({
            sessionId,
            mode: 'user',
            text: newTake.optimized,
            replyLocale: detectedLocale,
          });
        } catch (e) {
          console.warn('[interview] setSessionDraft failed:', (e as Error).message);
        }
      }
      // v4.9: surface the detected language in the chooser highlight so the
      // user sees the system reflected what they typed (Chinese input →
      // Chinese chip lit) instead of the stale practice_lang preference.
      commitPlaybackLocale(detectedLocale);
      commitTake(newTake, compare);
      setDraftMode(null);
    } catch (e) {
      onError((e as Error).message);
      if (onOpener) {
        setOpenerPending(null);
      } else {
        setFollowups((prev) => {
          const next = [...prev];
          next[activeFollowupIdx] = { ...next[activeFollowupIdx], pendingInput: null };
          return next;
        });
      }
    } finally {
      setOptimizing(false);
      setScene('idle');
    }
  }, [
    sessionId, currentPending, currentPrev, onOpener, activeFollowupIdx,
    interviewScenario.sliderDelta, replyLocale, takeFromOptimizeResult, commitTake,
    onError, setScene,
  ]);

  useEffect(() => {
    if (!currentPending || optimizing || !!reviewPending) return;
    void handleSelectMode('critique');
  }, [currentPending, optimizing, reviewPending, handleSelectMode]);

  // ─── Mirror-generate (skips Stage-2 picker — always shadow) ──────────────

  const handleGenerateDraft = useCallback(async () => {
    if (!sessionId || !onOpener) return;
    setGeneratingDraft(true);
    setScene('thinking');
    try {
      const { data } = await setSessionDraft({
        sessionId,
        mode: 'mirror_generate',
        replyLocale,
      });
      setReviewPending({ source: 'ai_generated', text: data.draftText });
      setDraftMode(null);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setGeneratingDraft(false);
      setScene('idle');
    }
  }, [sessionId, onOpener, replyLocale, onError, setScene]);

  const handleGenerateFollowupDraft = useCallback(async () => {
    if (!sessionId || !currentFollowup || currentFollowup.answer) return;
    setGeneratingDraft(true);
    setScene('thinking');
    try {
      const { data } = await setSessionDraft({
        sessionId,
        mode: 'mirror_generate',
        replyLocale,
        context: 'followup',
        question: currentFollowup.question,
      });
      setReviewPending({ source: 'ai_generated', text: data.draftText });
      setDraftMode(null);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setGeneratingDraft(false);
      setScene('idle');
    }
  }, [sessionId, currentFollowup, replyLocale, onError, setScene]);

  // ─── Follow-up question generation ───────────────────────────────────────
  // v4.2: cap raised from 2 → 10 (open-ended practice). UX surfaces the
  // count + a "differs done?" hint instead of a hard wall.
  const FOLLOWUP_SOFT_CAP = 10;
  const handleRequestFollowup = useCallback(async () => {
    if (!sessionId || !opener) return;
    if (followups.length >= FOLLOWUP_SOFT_CAP) return;
    const followupIdx = followups.length;
    setGeneratingFollowup(true);
    setScene('thinking');
    let questionHandedOff = false;
    try {
      // P1 ⑦c (tester 0512): if the candidate answered in English the
      // follow-up question should also come back in English. Previously
      // `locale: replyLocale` was the panel-level setting from
      // profile.practice_lang — never updated by the user's actual answer
      // — so an EN reply still got a zh-TW follow-up. Anchor on the
      // detected locale of the take we're building this follow-up from.
      const sourceTake = currentFollowup?.answer ?? opener;
      const { data } = await generateFollowup({
        sessionId,
        followupIdx,
        userPracticeTranscript: sourceTake.optimized,
        locale: sourceTake.replyLocale,
      });
      setFollowups((prev) => [
        ...prev,
        {
          question: data.question,
          asked_at: new Date().toISOString(),
          interviewer_voice_id: data.interviewerVoiceId,
          answer: null,
          prevAnswer: null,
          pendingInput: null,
          compareResult: null,
        },
      ]);
      setActiveFollowupIdx(followupIdx);
      setGeneratingFollowup(false);
      questionHandedOff = true;
      await playInterviewerLine(data.question);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setGeneratingFollowup(false);
      if (!questionHandedOff) setScene('idle');
    }
  }, [sessionId, opener, currentFollowup, followups.length, replyLocale, playInterviewerLine, onError, setScene]);

  // ─── Retake / navigate ───────────────────────────────────────────────────
  const handleRetryCurrent = useCallback(() => {
    hardStopAudio();
    if (onOpener) {
      // Stash current opener as prev so the next take's compare has a baseline
      if (opener) setPrevOpener(opener);
      setOpener(null);
      setOpenerCompare(null);
      setOpenerPending(null);
      // Keep draftMode so user can re-record without picking method again
    } else {
      setFollowups((prev) => {
        const next = [...prev];
        const cur = next[activeFollowupIdx];
        next[activeFollowupIdx] = {
          ...cur,
          prevAnswer: cur.answer,  // stash for compare
          answer: null,
          compareResult: null,
          pendingInput: null,
        };
        return next;
      });
    }
  }, [onOpener, opener, activeFollowupIdx, hardStopAudio]);

  const handleJumpTo = useCallback((idx: number) => {
    hardStopAudio();
    setActiveFollowupIdx(idx);
    setDraftMode(null);
  }, [hardStopAudio]);

  // ─── Save + report ───────────────────────────────────────────────────────
  const handleSave = useCallback(async () => {
    if (!sessionId || !opener) return;
    setSaving(true);
    try {
      await completeInterviewSession({ sessionId, save: true, endedReason: 'completed' });
      setSaved(true);

      // v3: also generate the session report (best-effort, non-blocking failure)
      setGeneratingReport(true);
      try {
        const reportInput = {
          sessionId,
          opener: {
            transcript: opener.original,
            optimized: opener.mode_used === 'shadow' ? opener.optimized : undefined,
            mode_used: opener.mode_used,
          },
          followups: followups
            .filter((f) => f.answer !== null)
            .map((f) => ({
              question: f.question,
              transcript: f.answer!.original,
              optimized: f.answer!.mode_used === 'shadow' ? f.answer!.optimized : undefined,
              mode_used: f.answer!.mode_used,
            })),
          replyLocale,
          practiceLang: profile?.practice_lang ?? undefined,
          uiLang: locale,
        };
        const r = await generateSessionReport(reportInput);
        setSessionReport(r.data);
        if (r.creditsRemaining !== null) onCreditsChanged(r.creditsRemaining);
      } catch (e) {
        console.warn('[interview] report generation failed:', (e as Error).message);
      } finally {
        setGeneratingReport(false);
      }
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }, [sessionId, opener, followups, replyLocale, profile?.practice_lang, locale, onCreditsChanged, onError]);

  // ─── Input routing (exposed to parent VoiceInput) ────────────────────────
  const inputBlocked =
    ttsGenerating
    || audioStatus === 'playing'
    || optimizing
    || comparing
    || generatingDraft
    || generatingFollowup
    || saving
    || generatingReport;

  const isExpectingInput = useCallback(() => {
    if (inputBlocked) return false;
    // When pendingInput exists, we're waiting for MODE pick — block input
    if (currentPending) return false;
    if (currentTake) return true;
    if (onOpener && !opener) {
      if (draftMode === 'user') return true;
      if (draftMode === 'voice_record') return true;
      return false;
    }
    if (currentFollowup && !currentFollowup.answer) return true;
    return false;
  }, [inputBlocked, currentPending, currentTake, onOpener, opener, draftMode, currentFollowup]);

  const currentInputMode = useCallback((): 'typing' | 'mic' | 'choice' | 'idle' => {
    if (!isExpectingInput()) return 'idle';
    if (currentTake && !currentPending) return 'choice';
    if (onOpener && !opener) {
      return draftMode === 'user' ? 'typing' : 'mic';
    }
    if (currentFollowup && !currentFollowup.answer) {
      if (draftMode === 'user') return 'typing';
      if (draftMode === 'voice_record') return 'mic';
      return 'choice';
    }
    return 'mic';
  }, [isExpectingInput, currentTake, currentPending, onOpener, opener, draftMode, currentFollowup]);

  // ─── Action dock bridge (v4) ─────────────────────────────────────────────
  // Compute the dock's view-state from internal state and emit. The dock is
  // mounted by the parent (app/(tabs)/index.tsx) directly under the Mirror
  // avatar, but it's still THIS component that owns interview state.
  const dockState: InterviewDockState = useMemo(() => {
    const phase: InterviewDockState['phase'] = (() => {
      if (sessionReport) return 'saved_with_report';
      if (saving) return 'saving';
      // saved=true but no report yet means the report API is still in flight
      // (or failed). Either way the user gets a "scroll to report" CTA — the
      // panel renders whatever state the report card is in.
      if (saved) return 'saved_no_report';
      if (generatingDraft || optimizing || comparing || generatingFollowup) return 'analyzing';
      if (onOpener) {
        if (!opener) {
          if (reviewPending) return 'opener_input_review';
          if (openerPending) return 'analyzing';
          if (draftMode === null) return 'opener_pick_method';
          return draftMode === 'user' ? 'opener_input_typing' : 'opener_input_speaking';
        }
        // Opener exists. Played at least once? hasCachedAudio is the proxy.
        if (hasCachedAudio(opener.optimizedTagged)) return 'opener_take_played';
        return 'opener_take_unplayed';
      }
      // Followup phase
      if (!currentFollowup) return 'idle';
      if (!currentFollowup.answer) {
        if (reviewPending) return 'followup_input_review';
        if (currentFollowup.pendingInput) return 'analyzing';
        if (draftMode === 'user') return 'followup_input_typing';
        if (draftMode === 'voice_record') return 'followup_input_speaking';
        // No answer yet — primary action is "listen to question"
        return 'followup_question';
      }
      const played = hasCachedAudio(currentFollowup.answer.optimizedTagged);
      // v4.2: no hard cap on followups; the dock UI for `followup_take_played`
      // shows BOTH "next question" + "finish & report" as parallel options
      // until soft cap. `all_followups_done` is now reserved for the hard cap
      // edge (FOLLOWUP_SOFT_CAP reached) where only "finish" is offered.
      if (followups.length >= FOLLOWUP_SOFT_CAP && played) return 'all_followups_done';
      return played ? 'followup_take_played' : 'followup_take_unplayed';
    })();

    const currentTakeForCache = currentFollowup?.answer ?? opener;
    // v4.6: chooser also visible in followup_question/input phases (PREVIEW
    // mode — user can hear how to approach this Q before answering, mirroring
    // the opener's "see + listen before commit" affordance).
    const previewMode = !!currentFollowup && !currentFollowup.answer && (
      phase === 'followup_question' ||
      phase === 'followup_input_typing' ||
      phase === 'followup_input_speaking'
    );
    const showPlaybackChooser = previewMode || (!!currentTakeForCache && (
      phase === 'opener_take_unplayed' || phase === 'opener_take_played' ||
      phase === 'followup_take_unplayed' || phase === 'followup_take_played' ||
      phase === 'all_followups_done'
    ));
    return {
      phase,
      hasCachedAudio: phase === 'followup_question'
        ? (currentFollowup ? hasCachedAudio(currentFollowup.question) : false)
        : (currentTakeForCache ? hasCachedAudio(currentTakeForCache.optimizedTagged) : false),
      audioPlaying: audioStatus === 'playing',
      followupCount: followups.length,
      activeFollowupIdx,
      showPlaybackChooser,
      playbackLocale,
      ttsGenerating,
      previewMode,
      pendingReviewText: reviewPending?.text ?? null,
    };
  }, [
    sessionReport, saved, saving, generatingDraft, optimizing, comparing, generatingFollowup,
    onOpener, opener, openerPending, draftMode, currentFollowup, followups.length,
    activeFollowupIdx, hasCachedAudio, audioStatus, playbackLocale, ttsGenerating, reviewPending,
  ]);

  useEffect(() => {
    onDockStateChange?.(dockState);
  }, [dockState, onDockStateChange]);

  // Action dispatcher for the dock. Each case maps to existing internal
  // handlers — no new state machinery, just a routing layer.
  const triggerAction = useCallback((action: InterviewDockAction) => {
    switch (action.kind) {
      case 'pick_draft_method':
        if (action.method === 'mirror_generate') {
          if (onOpener) void handleGenerateDraft();
          else void handleGenerateFollowupDraft();
        }
        else setDraftMode(action.method);
        return;
      case 'play_take': {
        const take = currentFollowup?.answer ?? opener;
        if (!take) return;
        void requestPlayback(take, 'optimized', playbackLocaleRef.current);
        return;
      }
      case 'play_question':
        if (currentFollowup) void playInterviewerLine(currentFollowup.question);
        return;
      case 'start_recording':
      case 'stop_recording':
        // Parent owns the hidden VoiceInput recorder; these actions are
        // intercepted before they reach the panel.
        return;
      case 'request_followup':
        void handleRequestFollowup();
        return;
      case 'jump_to_opener':
        handleJumpTo(-1);
        return;
      case 'jump_to_followup':
        handleJumpTo(action.idx);
        return;
      case 'retake':
        handleRetryCurrent();
        return;
      case 'save_and_report':
        void handleSave();
        return;
      case 'scroll_to_report':
        onScrollToReport?.();
        return;
      case 'set_playback_locale':
        commitPlaybackLocale(action.locale);
        return;
      case 'play_advice': {
        const fuCtx = currentFollowup
          ? { question: currentFollowup.question, opener_excerpt: opener?.original?.slice(0, 240) || undefined }
          : undefined;
        // Preview mode: in followup_question phase the user has not answered
        // yet; spin up a synthetic empty take so the backend's preview-mode
        // branch generates Q-approach coaching from profile + question alone.
        const take: Take = currentFollowup?.answer ?? (currentFollowup ? makePreviewTake(action.locale ?? playbackLocaleRef.current) : opener!);
        if (!take) return;
        void requestPlayback(take, 'advice', action.locale ?? playbackLocaleRef.current, undefined, fuCtx);
        return;
      }
      case 'play_optimized': {
        const fuCtx = currentFollowup
          ? { question: currentFollowup.question, opener_excerpt: opener?.original?.slice(0, 240) || undefined }
          : undefined;
        const take: Take = currentFollowup?.answer ?? (currentFollowup ? makePreviewTake(action.locale ?? playbackLocaleRef.current) : opener!);
        if (!take) return;
        void requestPlayback(take, 'optimized', action.locale ?? playbackLocaleRef.current, undefined, fuCtx);
        return;
      }
      case 'submit_review': {
        const src = reviewPending?.source ?? 'spoken';
        setReviewPending(null);
        if (onOpener) {
          setOpenerPending({ source: src, text: action.text });
        } else {
          setFollowups((prev) => {
            const next = [...prev];
            next[activeFollowupIdx] = {
              ...next[activeFollowupIdx],
              pendingInput: { source: src, text: action.text },
            };
            return next;
          });
        }
        return;
      }
      case 'discard_review': {
        // P1 ② ③: user wants to start the input over (e.g. transcription
        // got their voice wrong). Clear pending review → dock falls back
        // to opener_pick_method / followup_question phase so they can
        // pick ✍ / 🎤 / ✨ again.
        setReviewPending(null);
        return;
      }
    }
  }, [
    handleGenerateDraft, handleGenerateFollowupDraft, onOpener, opener, currentFollowup, requestPlayback, commitPlaybackLocale,
    playInterviewerLine, handleRequestFollowup, handleRetryCurrent, handleJumpTo, handleSave,
    onScrollToReport, reviewPending, activeFollowupIdx,
  ]);

  useImperativeHandle(ref, () => ({
    handleCaption: (c) => { void handleCaption(c); },
    handleDraftSubmit: (txt) => { void handleDraftSubmit(txt); },
    isExpectingInput,
    currentInputMode,
    triggerAction,
  }), [handleCaption, handleDraftSubmit, isExpectingInput, currentInputMode, triggerAction]);

  // ─── Render helpers ──────────────────────────────────────────────────────
  // v4: renderModePicker / renderActionRow / renderRequestFollowupRow were
  // removed — those interactions live in <InterviewActionDock> now. The
  // panel renders ONLY review surfaces (compare + take + playback chooser
  // + report).

  const renderCompareCard = (compare: CompareResult) => (
    <View style={styles.compareCard}>
      <PixelText variant="caption" style={styles.compareKicker}>
        {t('interview.compareKicker')}
      </PixelText>
      {compare.improved.length > 0 && (
        <View style={styles.compareSection}>
          <PixelText variant="caption" style={[styles.compareSectionLabel, styles.compareImproved]}>
            ✓ {t('interview.compareImproved')}
          </PixelText>
          {compare.improved.map((s, i) => (
            <PixelText key={i} variant="caption" style={styles.compareItem}>• {s}</PixelText>
          ))}
        </View>
      )}
      {compare.still_needs_work.length > 0 && (
        <View style={styles.compareSection}>
          <PixelText variant="caption" style={[styles.compareSectionLabel, styles.compareStillNeeds]}>
            ✗ {t('interview.compareStillNeedsWork')}
          </PixelText>
          {compare.still_needs_work.map((s, i) => (
            <PixelText key={i} variant="caption" style={styles.compareItem}>• {s}</PixelText>
          ))}
        </View>
      )}
      {compare.new_observations.length > 0 && (
        <View style={styles.compareSection}>
          <PixelText variant="caption" style={[styles.compareSectionLabel, styles.compareNew]}>
            + {t('interview.compareNewObservations')}
          </PixelText>
          {compare.new_observations.map((s, i) => (
            <PixelText key={i} variant="caption" style={styles.compareItem}>• {s}</PixelText>
          ))}
        </View>
      )}
    </View>
  );

  const renderTakeCard = (take: Take) => {
    const isCritique = take.mode_used === 'critique';
    return (
      <View style={styles.takeBlock}>
        {/* Original — always show, lets user see what they said vs the rewrite */}
        {take.source !== 'ai_generated' && (
          <View style={styles.originalCard}>
            <PixelText variant="caption" style={styles.originalKicker}>
              📜 {take.source === 'typed' ? t('interview.p1_youTyped') : t('interview.p1_youSaid')}
            </PixelText>
            <PixelText variant="caption" style={styles.scriptText}>{take.original}</PixelText>
          </View>
        )}
        {/* Optimized — only in shadow mode */}
        {!isCritique && (
          <View style={styles.scriptCard}>
            <PixelText variant="caption" style={styles.scriptKicker}>
              ✨ {t('interview.p1_optimizedLabel')}
            </PixelText>
            <PixelText variant="caption" style={styles.scriptText}>{take.optimized}</PixelText>
          </View>
        )}
        {/* Tips — only when playback locale matches the take's language,
            otherwise Chinese tips show alongside an EN/JA optimized take */}
        {take.tips.length > 0 && playbackLocale === take.replyLocale && (
          <View style={styles.tipsCard}>
            <PixelText variant="caption" style={styles.tipsKicker}>
              💡 {t('interview.p1_deliveryTipsLabel')}
            </PixelText>
            {take.tips.map((tip, i) => (
              <PixelText key={i} variant="caption" style={styles.tipItem}>• {tip}</PixelText>
            ))}
          </View>
        )}
      </View>
    );
  };

  const localeLabel = (value: SupportedReplyLocale) => {
    if (value === 'en') return 'EN';
    if (value === 'ja') return '日本語';
    return '中文';
  };

  const playbackKindLabel = (kind: InterviewPlaybackKind) => (
    kind === 'optimized'
      ? t('interview.playbackOptimizedTranscript')
      : t('interview.playbackAdviceTranscript')
  );

  const handleReplayLogged = useCallback(async (audioText: string) => {
    if (!audioText) return;
    try {
      // Same dispatch as the live chooser: optimized content used `replay`
      // (which prefers the cached MP3), advice/coaching used `speak` so the
      // streaming TTS can hit cache. Both endpoints fall back to a fresh
      // generation on cache miss — so log entries stay playable even after
      // the cache rotates them out (TTS_CACHE_MAX).
      if (hasCachedAudio(audioText)) await replay(audioText);
      else await speak(audioText);
    } catch (e) {
      onError((e as Error).message);
    }
  }, [hasCachedAudio, replay, speak, onError]);

  const handleShareLogged = useCallback(async (audioText: string, kind: InterviewPlaybackKind, msgLocale: SupportedReplyLocale) => {
    if (!getCachedUri) return;
    const uri = getCachedUri(audioText);
    if (!uri) {
      onError(t('interview.shareNotCached'));
      return;
    }
    try {
      const filename = `mirror-${kind}-${msgLocale}-${Date.now()}.mp3`;
      const FS = await import('expo-file-system/legacy');
      // Copy out of cache into a stable file path with a friendly name —
      // iOS share sheet uses the URL's filename for display + suggested
      // save name, and the cache filename ("tts-stream-combined-…") is ugly.
      const dest = `${FS.cacheDirectory}${filename}`;
      try { await FS.copyAsync({ from: uri, to: dest }); } catch { /* dest may already exist */ }
      await Share.share({ url: dest, title: filename });
    } catch (e) {
      onError((e as Error).message);
    }
  }, [getCachedUri, onError, t]);

  const renderPlaybackThread = (take: Take, followupCtx?: { question: string }) => {
    const thread = playbackThreads[playbackKeyFor(take, followupCtx)] ?? [];
    if (thread.length === 0) return null;
    // v4.1 (2026-04-27): reverse order so the LATEST playback turn is at the
    // top — old chronological order pushed every new entry to the bottom and
    // forced the user to scroll to see what they just heard.
    const ordered = [...thread].reverse();
    return (
      <View style={styles.playbackThread}>
        {ordered.map((msg) => {
          const cached = !!msg.audioText && hasCachedAudio(msg.audioText);
          return (
            <View key={msg.id} style={styles.playbackTurn}>
              {msg.instruction && (
                <View style={styles.userCommandBubble}>
                  <PixelText variant="caption" style={styles.userCommandKicker}>
                    {t('chat.youKicker')}
                  </PixelText>
                  <PixelText variant="caption" style={styles.userCommandText}>
                    {msg.instruction}
                  </PixelText>
                </View>
              )}
              <View style={styles.mirrorTranscriptBubble}>
                <PixelText variant="caption" style={styles.mirrorTranscriptKicker}>
                  MIRROR · {localeLabel(msg.locale)} · {playbackKindLabel(msg.kind)}
                </PixelText>
                {editingMsgId === msg.id ? (
                  <View style={styles.transcriptEditBlock}>
                    <TextInput
                      value={editingMsgText}
                      onChangeText={setEditingMsgText}
                      multiline
                      autoFocus
                      style={styles.transcriptEditInput}
                      placeholderTextColor="#00000055"
                    />
                    <View style={styles.transcriptControls}>
                      <Pressable
                        onPress={async () => {
                          const text = editingMsgText.trim();
                          if (!text) return;
                          // Write new text back to the thread so the bubble
                          // shows the edited version after closing edit mode.
                          const msgId = msg.id;
                          setPlaybackThreads(prev => {
                            const next: typeof prev = {};
                            for (const [k, msgs] of Object.entries(prev)) {
                              next[k] = msgs.map(m =>
                                m.id === msgId ? { ...m, text, audioText: text } : m
                              );
                            }
                            return next;
                          });
                          setEditingMsgId(null);
                          try { await speak(text); } catch (e) { onError((e as Error).message); }
                        }}
                        style={[styles.transcriptCtrlBtn, styles.transcriptCtrlBtnPrimary]}
                      >
                        <PixelText variant="caption" style={styles.transcriptCtrlBtnPrimaryText}>
                          {t('interview.transcriptConfirmEdit')}
                        </PixelText>
                      </Pressable>
                      <Pressable
                        onPress={() => setEditingMsgId(null)}
                        style={styles.transcriptCtrlBtn}
                      >
                        <PixelText variant="caption" style={[styles.transcriptCtrlText, { opacity: 0.5 }]}>
                          ✕
                        </PixelText>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <PixelText variant="caption" style={styles.mirrorTranscriptText}>
                    {msg.text}
                  </PixelText>
                )}
                {editingMsgId !== msg.id && (
                  <View style={styles.transcriptControls}>
                    {!!msg.audioText && (
                      <Pressable
                        onPress={() => handleReplayLogged(msg.audioText)}
                        style={styles.transcriptCtrlBtn}
                      >
                        <PixelText variant="caption" style={styles.transcriptCtrlText}>
                          {cached ? `🔁 ${t('interview.replayBtnShort')}` : `🔊 ${t('interview.listenBtnShort')}`}
                        </PixelText>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={() => { setEditingMsgId(msg.id); setEditingMsgText(msg.text); }}
                      style={styles.transcriptCtrlBtn}
                    >
                      <PixelText variant="caption" style={styles.transcriptCtrlText}>
                        {t('interview.transcriptEditBtn')}
                      </PixelText>
                    </Pressable>
                    {!!msg.audioText && cached && getCachedUri && (
                      <Pressable
                        onPress={() => handleShareLogged(msg.audioText, msg.kind, msg.locale)}
                        style={styles.transcriptCtrlBtn}
                      >
                        <PixelText variant="caption" style={styles.transcriptCtrlText}>
                          ⤴ {t('interview.shareBtn')}
                        </PixelText>
                      </Pressable>
                    )}
                  </View>
                )}
              </View>
            </View>
          );
        })}
      </View>
    );
  };

  const renderSessionReport = (report: SessionReport) => (
    <View style={styles.reportCard}>
      <PixelText variant="title" style={styles.reportTitle}>
        ✦ {t('interview.reportTitle')}
      </PixelText>
      <View style={styles.reportSection}>
        <PixelText variant="caption" style={styles.reportSectionLabel}>
          {t('interview.reportOpenerSummary')}
        </PixelText>
        <PixelText variant="caption" style={styles.reportBody}>{report.opener_summary}</PixelText>
      </View>
      {report.followup_summaries.length > 0 && (
        <View style={styles.reportSection}>
          <PixelText variant="caption" style={styles.reportSectionLabel}>
            {t('interview.reportFollowups')}
          </PixelText>
          {report.followup_summaries.map((s, i) => (
            <View key={i} style={styles.reportFollowup}>
              <PixelText variant="caption" style={styles.reportFollowupQ}>Q{i + 1}: {s.question}</PixelText>
              <PixelText variant="caption" style={styles.reportFollowupA}>{s.comment}</PixelText>
            </View>
          ))}
        </View>
      )}
      {report.common_strengths.length > 0 && (
        <View style={styles.reportSection}>
          <PixelText variant="caption" style={[styles.reportSectionLabel, styles.compareImproved]}>
            ✓ {t('interview.reportStrengths')}
          </PixelText>
          {report.common_strengths.map((s, i) => (
            <PixelText key={i} variant="caption" style={styles.reportItem}>• {s}</PixelText>
          ))}
        </View>
      )}
      {report.needs_work.length > 0 && (
        <View style={styles.reportSection}>
          <PixelText variant="caption" style={[styles.reportSectionLabel, styles.compareStillNeeds]}>
            ✗ {t('interview.reportNeedsWork')}
          </PixelText>
          {report.needs_work.map((s, i) => (
            <PixelText key={i} variant="caption" style={styles.reportItem}>• {s}</PixelText>
          ))}
        </View>
      )}
      {report.next_focus.length > 0 && (
        <View style={styles.reportSection}>
          <PixelText variant="caption" style={[styles.reportSectionLabel, styles.compareNew]}>
            → {t('interview.reportNextFocus')}
          </PixelText>
          {report.next_focus.map((s, i) => (
            <PixelText key={i} variant="caption" style={styles.reportItem}>• {s}</PixelText>
          ))}
        </View>
      )}
      {report.cross_lingual_dimensions && (
        <View style={styles.reportSection}>
          <PixelText variant="caption" style={styles.reportSectionLabel}>
            🌐 {t('interview.reportCrossLingual')}
          </PixelText>
          <PixelText variant="caption" style={styles.reportItem}>• {t('interview.reportCLFluency')}: {report.cross_lingual_dimensions.fluency}</PixelText>
          <PixelText variant="caption" style={styles.reportItem}>• {t('interview.reportCLGrammar')}: {report.cross_lingual_dimensions.grammar}</PixelText>
          <PixelText variant="caption" style={styles.reportItem}>• {t('interview.reportCLNaturalness')}: {report.cross_lingual_dimensions.naturalness}</PixelText>
        </View>
      )}
    </View>
  );

  // ─── Main render ─────────────────────────────────────────────────────────

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <PixelText variant="caption" style={styles.sessionLabel}>
          {t('interview.sessionLabel')}
        </PixelText>
        <Pressable onPress={onExit} hitSlop={10} style={styles.exitBtn}>
          <PixelText variant="caption" style={styles.exitBtnText}>×</PixelText>
        </Pressable>
      </View>

      {/* v4 — Method picker, input hints, analyzing spinner, action row, and
          followup CTA all moved to <InterviewActionDock> under the Mirror
          avatar. The panel now shows ONLY review surfaces (compare cards,
          take cards, playback chooser, transcript thread). */}

      {/* ① Opener take + compare (read-only review pane) */}
      {onOpener && opener && (
        <View>
          {openerCompare && renderCompareCard(openerCompare)}
          {comparing && (
            <View style={styles.compareLoading}>
              <ActivityIndicator color={M.accent} />
              <PixelText variant="caption" style={styles.compareLoadingText}>{t('interview.compareLoading')}</PixelText>
            </View>
          )}
          {renderTakeCard(opener)}
          {renderPlaybackThread(opener)}
          {/* v4.1: playback chooser + tts progress moved to InterviewActionDock
              under the avatar so the user doesn't have to scroll. */}
        </View>
      )}

      {/* Followup nav — hidden when parent renders a sticky strip instead */}
      {!hideFollowupNav && followups.length > 0 && (
        <View style={styles.followupNav}>
          <Pressable onPress={() => handleJumpTo(-1)} style={[styles.navChip, activeFollowupIdx === -1 && styles.navChipActive]}>
            <PixelText variant="caption" style={[styles.navChipText, activeFollowupIdx === -1 && styles.navChipTextActive]}>
              ★ {t('interview.navOpener')}
            </PixelText>
          </Pressable>
          {followups.map((_, i) => (
            <Pressable key={i} onPress={() => handleJumpTo(i)} style={[styles.navChip, activeFollowupIdx === i && styles.navChipActive]}>
              <PixelText variant="caption" style={[styles.navChipText, activeFollowupIdx === i && styles.navChipTextActive]}>
                Q{i + 1}
              </PixelText>
            </Pressable>
          ))}
        </View>
      )}

      {/* ② Follow-up flow — read-only review pane (action surface lives in
          the avatar dock). Question card stays inline so the user can still
          read the prompt while scrolling history. */}
      {currentFollowup && (
        <View>
          <View style={styles.questionCard}>
            <PixelText variant="caption" style={styles.questionKicker}>
              ◆ {t('interview.interviewerKicker')} · Q{activeFollowupIdx + 1}
            </PixelText>
            <PixelText variant="caption" style={styles.questionText}>
              {currentFollowup.question}
            </PixelText>
          </View>

          {currentFollowup.answer && (
            <>
              {currentFollowup.compareResult && renderCompareCard(currentFollowup.compareResult)}
              {comparing && (
                <View style={styles.compareLoading}>
                  <ActivityIndicator color={M.accent} />
                  <PixelText variant="caption" style={styles.compareLoadingText}>{t('interview.compareLoading')}</PixelText>
                </View>
              )}
              {renderTakeCard(currentFollowup.answer)}
              {renderPlaybackThread(currentFollowup.answer, { question: currentFollowup.question })}
            </>
          )}
          {/* v4.8: PREVIEW thread — render Q-approach/sample-answer transcripts
              even before the user has answered. Without this, "聽答題思路" /
              "聽優化回答" plays audio but leaves no scrollable record for the
              user to re-read or share. */}
          {!currentFollowup.answer && renderPlaybackThread(makePreviewTake(playbackLocale), { question: currentFollowup.question })}
        </View>
      )}

      {/* Save status indicator — non-interactive surface (action moved to dock).
          Kept so users get feedback that save is in progress when they're
          scrolling the panel. */}
      {opener && !sessionReport && (saving || saved) && (
        <View style={styles.saveStatusRow}>
          {saving || generatingReport
            ? <ActivityIndicator color={M.ink} />
            : <PixelText variant="caption" style={styles.saveBtnText}>
                {t('interview.p4_savedToast')}
              </PixelText>}
        </View>
      )}

      {/* v3: session report */}
      {sessionReport && renderSessionReport(sessionReport)}

      {creditsBalance !== null && (
        <View style={styles.creditPill}>
          <PixelText variant="caption" style={styles.creditPillText}>◈ {creditsBalance}</PixelText>
        </View>
      )}
    </View>
  );
});

// ─── Styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: 16, marginTop: 12, padding: 12,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
    gap: 8, position: 'relative',
  },
  topRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 2,
  },
  sessionLabel: { color: M.inkHalf, letterSpacing: 2, fontSize: 10 },
  exitBtn: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  exitBtnText: { color: M.inkHalf, fontSize: 16 },

  sectionTitle: { color: M.ink, letterSpacing: 1, fontSize: 13 },
  profileChipText: { color: M.accent, fontSize: 10, marginBottom: 4 },
  hint: { color: M.inkHalf, fontSize: 11, lineHeight: 16, marginVertical: 8 },

  modeCol: { flexDirection: 'column', gap: 8, marginTop: 4 },
  modeRowChip: {
    paddingVertical: 12, paddingHorizontal: 12,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg, alignItems: 'center',
  },
  modeChipAlt: { backgroundColor: M.ink },
  modeChipText: { color: M.ink, fontSize: 12, letterSpacing: 1 },
  modeChipAltText: { color: M.paper, fontSize: 12, letterSpacing: 1 },
  btnDisabled: { opacity: 0.4 },

  analyzingBubble: {
    marginTop: 8,
    padding: 12,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF7F2',
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  analyzingText: { color: M.accent, fontSize: 11, lineHeight: 16 },

  takeBlock: { gap: 8 },
  originalCard: {
    padding: 10,
    borderWidth: BORDER, borderColor: M.inkHalf, backgroundColor: M.bg,
  },
  originalKicker: { color: M.inkHalf, letterSpacing: 1, fontSize: 10, marginBottom: 4 },
  scriptCard: {
    padding: 10,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
  },
  scriptKicker: { color: M.inkHalf, letterSpacing: 2, fontSize: 10, marginBottom: 6 },
  scriptText: { color: M.ink, fontSize: 12, lineHeight: 17 },
  tipsCard: {
    padding: 10,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: '#FFF7F2', gap: 2,
  },
  tipsKicker: { color: M.accent, letterSpacing: 1, fontSize: 11, marginBottom: 4 },
  tipItem: { color: M.ink, fontSize: 12, lineHeight: 17 },

  // v3 — compare result card
  compareCard: {
    padding: 10, marginBottom: 6,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: M.paper, gap: 6,
  },
  compareKicker: { color: M.accent, letterSpacing: 2, fontSize: 11, marginBottom: 2 },
  compareSection: { gap: 2 },
  compareSectionLabel: { fontSize: 11, letterSpacing: 1 },
  compareImproved: { color: '#0a8a3f' },
  compareStillNeeds: { color: '#c0392b' },
  compareNew: { color: M.accent },
  compareItem: { color: M.ink, fontSize: 11, lineHeight: 16 },
  compareLoading: { flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 6 },
  compareLoadingText: { color: M.accent, fontSize: 11 },

  playbackThread: { marginTop: 10, gap: 8 },
  playbackTurn: { gap: 6 },
  userCommandBubble: {
    alignSelf: 'flex-end',
    maxWidth: '88%',
    padding: 10,
    borderWidth: BORDER,
    borderColor: M.inkHalf,
    backgroundColor: M.bg,
  },
  userCommandKicker: { color: M.inkHalf, letterSpacing: 2, fontSize: 9, marginBottom: 4 },
  userCommandText: { color: M.ink, fontSize: 11, lineHeight: 16 },
  mirrorTranscriptBubble: {
    alignSelf: 'flex-start',
    maxWidth: '96%',
    padding: 10,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF7F2',
    gap: 4,
  },
  mirrorTranscriptKicker: { color: M.accent, letterSpacing: 1, fontSize: 9 },
  mirrorTranscriptText: { color: M.ink, fontSize: 12, lineHeight: 17 },
  transcriptEditBlock: { gap: 6, marginTop: 4 },
  transcriptEditInput: {
    minHeight: 54, paddingHorizontal: 8, paddingVertical: 6,
    borderWidth: 1, borderColor: M.accent, backgroundColor: '#FFFFFF',
    color: M.ink, fontSize: 12, lineHeight: 17, fontFamily: 'monospace',
  },
  transcriptControls: {
    flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap',
  },
  transcriptCtrlBtn: {
    paddingVertical: 6, paddingHorizontal: 10,
    borderWidth: 1, borderColor: M.accent, backgroundColor: '#FFFFFF',
  },
  transcriptCtrlBtnPrimary: {
    backgroundColor: M.accent, borderColor: M.accent,
  },
  transcriptCtrlBtnPrimaryText: { color: M.paper, fontSize: 11, letterSpacing: 1 },
  transcriptCtrlText: { color: M.accent, fontSize: 11, letterSpacing: 1 },

  actionRow: {
    flexDirection: 'row', gap: 6, marginTop: 10, flexWrap: 'wrap',
  },
  secondaryBtn: {
    flex: 1, minWidth: 100, paddingVertical: 12, paddingHorizontal: 8,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
    alignItems: 'center', justifyContent: 'center',
  },
  secondaryBtnText: { color: M.ink, letterSpacing: 1, fontSize: 11 },

  followupNav: {
    flexDirection: 'row', gap: 6, marginTop: 10, marginBottom: 4, flexWrap: 'wrap',
  },
  navChip: {
    paddingHorizontal: 8, paddingVertical: 4,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
  },
  navChipActive: { backgroundColor: M.ink },
  navChipText: { color: M.ink, fontSize: 10, letterSpacing: 1 },
  navChipTextActive: { color: M.paper },

  questionCard: {
    padding: 12, borderWidth: BORDER, borderColor: M.accent,
    backgroundColor: '#FFF7F2', gap: 8, marginTop: 8,
  },
  questionKicker: { color: M.accent, letterSpacing: 3, fontSize: 10 },
  questionText: { color: M.ink, fontSize: 13, lineHeight: 18 },
  listenInlineBtn: {
    alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 6,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: M.paper,
  },
  listenInlineBtnText: { color: M.accent, fontSize: 11, letterSpacing: 1 },

  followupFooter: { marginTop: 10 },

  // "請 Mirror 問我一題" CTA — accent-bordered + accent text so it's clearly
  // a "next step" prompt, not confusable with the save button below it.
  followupCta: {
    marginTop: 10, paddingVertical: 14,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: '#FFF7F2',
    alignItems: 'center', justifyContent: 'center',
  },
  followupCtaText: { color: M.accent, letterSpacing: 1, fontSize: 12 },

  // v4: save button removed — primary save action is in InterviewActionDock.
  // saveStatusRow is the residual non-interactive feedback row that shows
  // "Saving..." or "Saved" while the user scrolls the panel.
  saveStatusRow: {
    marginTop: 14, paddingVertical: 12, alignItems: 'center', justifyContent: 'center',
    backgroundColor: M.bg, borderWidth: BORDER, borderColor: M.inkHalf,
  },
  saveBtnText: { color: M.ink, letterSpacing: 1, fontSize: 11 },

  // v3 — session report card
  reportCard: {
    marginTop: 14, padding: 12,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: '#FFFBF7', gap: 10,
  },
  reportTitle: { color: M.accent, letterSpacing: 2, fontSize: 13 },
  reportSection: { gap: 4 },
  reportSectionLabel: { color: M.ink, letterSpacing: 1, fontSize: 11, marginBottom: 2 },
  reportBody: { color: M.ink, fontSize: 12, lineHeight: 17 },
  reportFollowup: { gap: 2, marginBottom: 4 },
  reportFollowupQ: { color: M.inkHalf, fontSize: 11, fontStyle: 'italic' },
  reportFollowupA: { color: M.ink, fontSize: 12, lineHeight: 16 },
  reportItem: { color: M.ink, fontSize: 11, lineHeight: 16 },

  creditPill: {
    position: 'absolute', top: 8, right: 36,
    paddingHorizontal: 6, paddingVertical: 2,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
  },
  creditPillText: { color: M.ink, fontSize: 9, letterSpacing: 1 },
});
