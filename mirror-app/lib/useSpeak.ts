import { useCallback, useEffect, useRef, useState } from 'react';

import { useAudioPlayer } from './audio';
import { synthesizeSpeech, TTSRateLimitedError } from './voice';

/**
 * Strip Fish S2-Pro bracket tags used for TTS prosody. The same text is
 * sent to Fish (where tags ARE interpreted) and shown in the avatar bubble
 * (where tags are distracting noise). This is bubble-only — the TTS path
 * still receives the original tagged string.
 */
function stripTags(text: string): string {
  return text
    .replace(/\[\/?[a-zA-Z_ ]+\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Splits a passage into bubble-sized chunks. Splits on Chinese + English
 * sentence enders, with a soft cap at 28 chars so a runaway clause still
 * paginates. Tags are stripped first so the bubble never shows `[laugh]`.
 */
function splitSentences(text: string): string[] {
  const clean = stripTags(text);
  const raw = clean
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？!?])\s*/)
    .flatMap((chunk) => {
      if (chunk.length <= 28) return [chunk];
      return chunk.split(/(?<=[，,、])\s*/);
    })
    .map((s) => s.trim())
    .filter(Boolean);
  return raw.length > 0 ? raw : [clean];
}

export interface UseSpeakOptions {
  /** Cloned Fish voice id; falls back to backend default if null. */
  voiceId?: string | null;
  /** Called when speak() encounters an error (e.g. credits, network). */
  onError?: (msg: string) => void;
  /** Called when avatar should transition to "speaking" (bubble appears). */
  onSpeakStart?: () => void;
  /** Called when audio finishes naturally OR speak() fails — return to idle. */
  onSpeakEnd?: () => void;
}

/**
 * Owns the bubble + audio coordination for the Mirror avatar's speech.
 *
 *   speak(text) → split into sentences → synthesize TTS → play audio →
 *   bubble text advances sentence-by-sentence based on playback progress →
 *   on finish, bubble clears and onSpeakEnd fires.
 *
 * Keeping this in one hook means the parent screen never has to juggle
 * sentencesRef / bubbleText / scene transitions itself.
 */
export function useSpeak(options: UseSpeakOptions = {}) {
  const { voiceId, onError, onSpeakStart, onSpeakEnd } = options;
  const player = useAudioPlayer();
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const sentencesRef = useRef<string[] | null>(null);
  // Per-text TTS audio cache — replay(text) reuses any prior synth that
  // matches `text`, no Fish call + no credit. Bumped from a single
  // last-speak slot to a Map (max 20 entries, LRU evict) on 2026-04-24
  // so users in the mock-interview panel can hop between question /
  // optimized-answer playback without paying for re-synth each time.
  // Key = trimmed text, value = local file URI + sentence list.
  const ttsCacheRef = useRef<Map<string, { uri: string; sentences: string[] }>>(new Map());
  const TTS_CACHE_MAX = 20;
  // Stable refs for callbacks so effects don't re-fire on every render
  const onEndRef = useRef(onSpeakEnd);
  const onErrRef = useRef(onError);
  const onStartRef = useRef(onSpeakStart);
  useEffect(() => { onEndRef.current = onSpeakEnd; }, [onSpeakEnd]);
  useEffect(() => { onErrRef.current = onError; }, [onError]);
  useEffect(() => { onStartRef.current = onSpeakStart; }, [onSpeakStart]);

  const speak = useCallback(async (text: string): Promise<void> => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // Critical: stop any in-flight audio before kicking off the next TTS,
    // otherwise the previous reply keeps playing while the new one is being
    // synthesized — they overlap once the new audio loads.
    await player.stop();
    const sentences = splitSentences(trimmed);
    sentencesRef.current = sentences;
    setBubbleText(sentences[0]);
    setIsSpeaking(true);
    onStartRef.current?.();
    try {
      const tts = await synthesizeSpeech(trimmed, { voiceId: voiceId ?? undefined });
      // Insert into cache + LRU evict if needed
      const cache = ttsCacheRef.current;
      cache.set(trimmed, { uri: tts.localUri, sentences });
      if (cache.size > TTS_CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
      await player.play(tts.localUri);
    } catch (e) {
      sentencesRef.current = null;
      setBubbleText(null);
      setIsSpeaking(false);
      const msg = e instanceof TTSRateLimitedError
        ? 'Mirror 正在處理其他語音，請稍後再試。'
        : `tts: ${(e as Error).message}`;
      onErrRef.current?.(msg);
      onEndRef.current?.();
    }
  }, [player, voiceId]);

  const stop = useCallback(async () => {
    await player.stop();
  }, [player]);

  /**
   * Replay the cached audio from the most recent speak() that matches the
   * given text. No Fish TTS call, no credit charge, no ~2s synth wait.
   * Falls back to a fresh speak() if there's no cached audio yet (e.g. the
   * file got evicted from cacheDirectory or this is the first call after
   * a hot reload).
   */
  const replay = useCallback(async (text: string): Promise<void> => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const cached = ttsCacheRef.current.get(trimmed);
    if (cached) {
      await player.stop();
      sentencesRef.current = cached.sentences;
      setBubbleText(cached.sentences[0] ?? trimmed);
      setIsSpeaking(true);
      onStartRef.current?.();
      try {
        await player.play(cached.uri);
        // Promote in LRU: re-insert moves to most-recent position
        ttsCacheRef.current.delete(trimmed);
        ttsCacheRef.current.set(trimmed, cached);
        return;
      } catch {
        // File missing / unreadable → drop cache entry, fall back to fresh speak()
        ttsCacheRef.current.delete(trimmed);
      }
    }
    await speak(trimmed);
  }, [player, speak]);

  /** Synchronous check: is `text` already in the audio cache? Used by the
   *  panel to render a "🔁 重播 (cached)" affordance vs "🔊 generate". */
  const hasCachedAudio = useCallback((text: string) => {
    return ttsCacheRef.current.has(text.trim());
  }, []);

  // Drive bubble text from playback progress
  useEffect(() => {
    const sentences = sentencesRef.current;
    if (!sentences || player.status !== 'playing' || player.durationMs === 0) return;
    const ratio = player.positionMs / player.durationMs;
    const idx = Math.min(sentences.length - 1, Math.floor(ratio * sentences.length));
    setBubbleText(sentences[idx]);
  }, [player.positionMs, player.status, player.durationMs]);

  // Audio just finished (or was stopped) → clean up & notify parent
  useEffect(() => {
    if (player.status === 'idle' && sentencesRef.current) {
      sentencesRef.current = null;
      setBubbleText(null);
      setIsSpeaking(false);
      onEndRef.current?.();
    }
  }, [player.status]);

  return {
    speak,
    replay,
    hasCachedAudio,
    stop,
    bubbleText,
    isSpeaking,
    /** Audio player status — 'idle' | 'loading' | 'playing' | 'paused' | 'error'. */
    audioStatus: player.status,
  };
}
