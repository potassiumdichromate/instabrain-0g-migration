/**
 * useStreamingSpeak — drop-in replacement for useSpeak with per-sentence SSE.
 *
 * Same return surface as ./useSpeak.ts (speak / replay / hasCachedAudio /
 * stop / bubbleText / isSpeaking / audioStatus) so InterviewSessionPanel.tsx
 * only needs to swap the import.
 *
 * Behaviour:
 *   • speak(text):
 *       1. POST /api/voice/tts-stream  → SSE stream
 *       2. for each `audio` event:
 *            base64 → write FS → enqueue
 *            kick the play loop if idle
 *       3. play loop pulls sequentially; bubble updates per sentence as
 *          chunk N starts playing (matches the existing per-sentence bubble
 *          UX driven by playback position).
 *       4. on `done`: concat all chunk buffers → write combined mp3 →
 *          insert into LRU cache so replay() is instant.
 *   • replay(text): cache hit ⇒ play single combined mp3 (zero TTS, zero
 *       credit, identical fast path to current useSpeak). Cache miss ⇒
 *       falls through to speak().
 *
 * RN streaming requirements: RN 0.81 / Hermes (Expo SDK 54) supports
 * fetch().body.getReader() out of the box — no react-native-sse polyfill
 * needed. Verified against package.json (expo ~54.0.33, react-native 0.81.5).
 *
 * Stage location: mirror-app-tts-lab/integration/. Move to
 *   mirror-app/lib/useStreamingSpeak.ts
 * when ready to ship.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { useAudioPlayer } from './audio';
import i18n from './i18n';
import { normaliseLocale, type SupportedLocaleCode } from './locale';
import { synthesizeSpeech, TTSRateLimitedError } from './voice';
import { supabase } from './supabase';
import { ENV } from './env';
import { InsufficientCreditsError } from './api';

// ─── Helpers (copied from useSpeak so this hook is independently usable) ────

function stripTags(text: string): string {
  return text.replace(/\[\/?[a-zA-Z_ ]+\]/g, '').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Same sentence splitter as useSpeak.splitSentences — used as a fallback
 * when the SSE stream fails so the bubble still paginates sensibly.
 */
function splitSentences(text: string): string[] {
  const clean = stripTags(text);
  const raw = clean
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？!?])\s*/)
    .flatMap((chunk) => (chunk.length <= 28 ? [chunk] : chunk.split(/(?<=[，,、])\s*/)))
    .map((s) => s.trim())
    .filter(Boolean);
  return raw.length > 0 ? raw : [clean];
}

const BUBBLE_PAGE_MAX_WEIGHT = 96;

function bubbleWeight(text: string): number {
  let weight = 0;
  for (const ch of text) {
    if (/[\u4e00-\u9fff\u3040-\u30ff]/.test(ch)) weight += 2;
    else if (/\s/.test(ch)) weight += 0.4;
    else weight += 1;
  }
  return weight;
}

function hardSplitForBubble(text: string): string[] {
  const tokens = /\s/.test(text) ? text.split(/(\s+)/) : Array.from(text);
  const out: string[] = [];
  let buf = '';
  for (const token of tokens) {
    const next = `${buf}${token}`;
    if (buf && bubbleWeight(next) > BUBBLE_PAGE_MAX_WEIGHT) {
      out.push(buf.trim());
      buf = token;
    } else {
      buf = next;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function bubblePages(text: string): string[] {
  const clean = stripTags(text).replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const pieces = splitSentences(clean).join(' ')
    .split(/(?<=[。！？!?；;])\s*|(?<=[，,、])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  let buf = '';
  for (const piece of pieces.length > 0 ? pieces : [clean]) {
    const next = buf ? `${buf} ${piece}` : piece;
    if (buf && bubbleWeight(next) > BUBBLE_PAGE_MAX_WEIGHT) {
      out.push(buf);
      if (bubbleWeight(piece) > BUBBLE_PAGE_MAX_WEIGHT) {
        out.push(...hardSplitForBubble(piece));
        buf = '';
      } else {
        buf = piece;
      }
    } else if (bubbleWeight(piece) > BUBBLE_PAGE_MAX_WEIGHT) {
      out.push(...hardSplitForBubble(piece));
      buf = '';
    } else {
      buf = next;
    }
  }
  if (buf) out.push(buf);
  return out.length > 0 ? out : [clean];
}

function pageEndRatios(pages: string[]): number[] {
  const weights = pages.map((p) => Math.max(1, bubbleWeight(p)));
  const total = weights.reduce((sum, w) => sum + w, 0) || 1;
  let acc = 0;
  return weights.map((w) => {
    acc += w;
    return acc / total;
  });
}

function arrayBufferToBase64(buffer: ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ─── Types ───────────────────────────────────────────────────────────────────

export interface UseStreamingSpeakOptions {
  voiceId?: string | null;
  onError?: (msg: string) => void;
  onSpeakStart?: () => void;
  onSpeakEnd?: () => void;
  /** Optional: notified the moment chunk-1 begins playing (for telemetry / TTFB). */
  onFirstAudio?: (ttfbMs: number) => void;
  /**
   * Override the locale sent to Fish (used to pin the TTS language).
   * Defaults to i18n.language at call time. Interview replays should pass
   * `practice_lang` so a EN user reviewing a JA mock interview still hears
   * Japanese pronunciation.
   */
  locale?: SupportedLocaleCode;
}

interface ChunkRecord {
  index: number;
  uri: string;
  bytes: Uint8Array;
  displayText: string;
}

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useStreamingSpeak(options: UseStreamingSpeakOptions = {}) {
  const { voiceId, onError, onSpeakStart, onSpeakEnd, onFirstAudio, locale } = options;
  const player = useAudioPlayer();
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const bubblePagesRef = useRef<string[]>([]);
  const bubblePageEndRatiosRef = useRef<number[]>([]);
  const bubblePageIdxRef = useRef(0);

  // Chunk play queue + the chunks themselves (so we can concat on done).
  const chunkQueueRef = useRef<ChunkRecord[]>([]);
  const playingChunkRef = useRef<ChunkRecord | null>(null);
  const allChunksRef = useRef<ChunkRecord[]>([]);
  const streamingActiveRef = useRef(false);
  const streamFinishedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  // Resolved by endSpeech() — lets callers `await speak()` block until audio + cache are done.
  const playEndResolveRef = useRef<(() => void) | null>(null);

  // LRU cache identical to useSpeak — keyed by trimmed full text so replay()
  // of any previously-streamed reply is instant + free.
  const ttsCacheRef = useRef<Map<string, { uri: string; sentences: string[] }>>(new Map());
  const TTS_CACHE_MAX = 20;

  // Stable callback refs (same pattern as useSpeak).
  const onEndRef = useRef(onSpeakEnd);
  const onErrRef = useRef(onError);
  const onStartRef = useRef(onSpeakStart);
  const onFirstAudioRef = useRef(onFirstAudio);
  useEffect(() => { onEndRef.current = onSpeakEnd; }, [onSpeakEnd]);
  useEffect(() => { onErrRef.current = onError; }, [onError]);
  useEffect(() => { onStartRef.current = onSpeakStart; }, [onSpeakStart]);
  useEffect(() => { onFirstAudioRef.current = onFirstAudio; }, [onFirstAudio]);

  const endSpeech = useCallback(() => {
    bubblePagesRef.current = [];
    bubblePageEndRatiosRef.current = [];
    bubblePageIdxRef.current = 0;
    setBubbleText(null);
    setIsSpeaking(false);
    onEndRef.current?.();
    const res = playEndResolveRef.current;
    playEndResolveRef.current = null;
    res?.();
  }, []);

  const showBubblePages = useCallback((pages: string[]) => {
    const safePages = pages.filter(Boolean);
    bubblePagesRef.current = safePages;
    bubblePageEndRatiosRef.current = pageEndRatios(safePages);
    bubblePageIdxRef.current = 0;
    setBubbleText(safePages[0] ?? null);
  }, []);

  // ─── Play chain — driven by didJustFinish, NOT status polling ────────────
  // Previous design used a useEffect on `player.status === 'idle'` to advance
  // the queue. That re-fired every render (positionMs updates every 80ms),
  // and the "stream still active" branch nulled playingChunkRef before the
  // pending play() actually started — letting the next SSE event trigger a
  // parallel play(), so two Audio.Sound.createAsync calls fought each other
  // and we only heard each clip's attack (~30ms click). Verified 2026-04-26
  // via debug/error_conversation.mov — ~5 clicks/sec matched chunk arrival
  // rate.
  //
  // New design: useAudioPlayer.play(uri, { onFinish }) fires the callback
  // exactly once on didJustFinish. We chain playNextChunk from there. Single
  // dispatcher, no polling, no race.
  const playNextChunkRef = useRef<() => Promise<void>>(async () => {});

  const playNextChunk = useCallback(async () => {
    const next = chunkQueueRef.current.shift();
    if (!next) {
      // Queue drained. Two cases:
      //   (a) stream still in flight  ⇒ pause, next enqueueChunk re-kicks.
      //   (b) stream finished         ⇒ session over, finalize + cache.
      playingChunkRef.current = null;
      if (streamFinishedRef.current && allChunksRef.current.length > 0) {
        await finalizeAndCache();
        endSpeech();
        streamFinishedRef.current = false;
        streamingTextRef.current = null;
      }
      return;
    }
    playingChunkRef.current = next;
    showBubblePages(bubblePages(next.displayText));
    try {
      await player.play(next.uri, {
        onFinish: () => { void playNextChunkRef.current(); },
      });
    } catch (e) {
      onErrRef.current?.(`stream-tts play: ${(e as Error).message}`);
      // Don't get stuck — try the next chunk.
      void playNextChunkRef.current();
    }
  }, [player, endSpeech, showBubblePages]);

  // Keep the ref pointing at the latest playNextChunk so the onFinish closure
  // captured by player.play() always invokes the current version.
  useEffect(() => { playNextChunkRef.current = playNextChunk; }, [playNextChunk]);

  useEffect(() => {
    if (player.status !== 'playing' || player.durationMs <= 0) return;
    const pages = bubblePagesRef.current;
    if (pages.length <= 1) return;
    const ends = bubblePageEndRatiosRef.current;
    const ratio = Math.max(0, Math.min(0.999, player.positionMs / player.durationMs));
    const endIdx = ends.findIndex((end) => ratio < end);
    const nextIdx = endIdx >= 0 ? endIdx : pages.length - 1;
    if (nextIdx !== bubblePageIdxRef.current) {
      bubblePageIdxRef.current = nextIdx;
      setBubbleText(pages[nextIdx]);
    }
  }, [player.status, player.positionMs, player.durationMs]);

  // ─── Internal: write a base64 chunk to FS, append to queue, kick play ────
  const enqueueChunk = useCallback(async (chunk: { index: number; audioBase64: string; displayText: string }) => {
    const FS = await import('expo-file-system/legacy');
    const uri = `${FS.cacheDirectory}tts-stream-${Date.now()}-${chunk.index}.mp3`;
    await FS.writeAsStringAsync(uri, chunk.audioBase64, { encoding: FS.EncodingType.Base64 });
    const rec: ChunkRecord = {
      index: chunk.index,
      uri,
      bytes: base64ToBytes(chunk.audioBase64),
      displayText: chunk.displayText,
    };
    allChunksRef.current.push(rec);
    chunkQueueRef.current.push(rec);
    // Sort queue by index in case SSE delivers out of order (shouldn't happen
    // since backend serializes, but cheap insurance).
    chunkQueueRef.current.sort((a, b) => a.index - b.index);

    if (!playingChunkRef.current) {
      void playNextChunkRef.current();
    }
  }, []);

  // After last chunk plays, concat all bytes → single mp3 → insert into LRU
  // so replay(text) is instant on next press.
  const finalizeAndCache = useCallback(async () => {
    const chunks = allChunksRef.current;
    if (chunks.length === 0) return;
    chunks.sort((a, b) => a.index - b.index);

    // Concat in-memory then write once. Tested in mirror-app-tts-lab/exp-C
    // sse_combined.mp3 — naive byte-level concat of mp3s plays without
    // glitches because each chunk is a self-contained mp3 frame stream.
    const totalLen = chunks.reduce((s, c) => s + c.bytes.byteLength, 0);
    const combined = new Uint8Array(totalLen);
    let off = 0;
    for (const c of chunks) {
      combined.set(c.bytes, off);
      off += c.bytes.byteLength;
    }

    const FS = await import('expo-file-system/legacy');
    const uri = `${FS.cacheDirectory}tts-stream-combined-${Date.now()}.mp3`;
    const b64 = arrayBufferToBase64(combined.buffer);
    await FS.writeAsStringAsync(uri, b64, { encoding: FS.EncodingType.Base64 });

    const cacheKey = streamingTextRef.current;
    if (cacheKey) {
      const cache = ttsCacheRef.current;
      cache.set(cacheKey, {
        uri,
        sentences: chunks.flatMap((c) => bubblePages(c.displayText)),
      });
      if (cache.size > TTS_CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
    }
  }, []);

  // ─── speak() — open SSE, stream chunks, play in order ────────────────────
  const streamingTextRef = useRef<string | null>(null);

  // Holds the latest speak reference so the retry closure never goes stale
  // across re-renders during the sleep window.
  const speakRef = useRef<(text: string, _attempt?: number) => Promise<void>>(async () => {});

  const speak = useCallback(async (text: string, _attempt = 0): Promise<void> => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const runId = ++runIdRef.current;
    // Unblock any prior awaiting speak() call that was interrupted.
    playEndResolveRef.current?.();
    playEndResolveRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    await player.stop();
    if (runId !== runIdRef.current) return;

    // Reset stream state
    chunkQueueRef.current = [];
    allChunksRef.current = [];
    playingChunkRef.current = null;
    streamingActiveRef.current = true;
    streamFinishedRef.current = false;
    streamingTextRef.current = trimmed;

    // Promise resolved by endSpeech() — fires after finalizeAndCache() writes
    // the combined MP3 to the LRU cache, so getCachedUri() is safe afterward.
    // Callers that DON'T await speak() (chat, interview) are unaffected.
    // Fallback path returns early (cache set synchronously there), bypassing this.
    let resolvePlayEnd!: () => void;
    const playEndPromise = new Promise<void>((res) => { resolvePlayEnd = res; });
    playEndResolveRef.current = resolvePlayEnd;

    showBubblePages(bubblePages(trimmed));
    setIsSpeaking(true);
    onStartRef.current?.();

    const t0 = Date.now();
    let firstAudioFired = false;
    let rateLimited = false;

    const { data: { session } } = await supabase.auth.getSession();
    if (runId !== runIdRef.current) return;
    if (!session) {
      onErrRef.current?.('Not authenticated');
      endSpeech();
      return;
    }

    // ─── XMLHttpRequest, NOT fetch ────────────────────────────────────────
    // RN 0.81's fetch() polyfill resolves response.body only after the entire
    // payload arrives — getReader().read() therefore yields one giant chunk
    // at the end, defeating SSE entirely (TTFB ≈ total backend time, no
    // streaming benefit). XHR's onreadystatechange fires on readyState=3
    // (LOADING) for every TCP packet received, which IS the foundation
    // `react-native-sse` uses internally. Use it directly here so we don't
    // pull in another dependency.
    //
    // Verified failure mode (2026-04-25, both chat + interview): fetch path
    // gave the user "same delay as before" — no progressive playback.

    let resolveStream: () => void;
    let rejectStream: (e: Error) => void;
    const streamComplete = new Promise<void>((res, rej) => {
      resolveStream = res;
      rejectStream = rej;
    });

    const xhr = new XMLHttpRequest();
    abortRef.current = { abort: () => xhr.abort() } as unknown as AbortController;

    let lastSeenIdx = 0;
    let sseBuf = '';
    // Serialize async chunk handling so two readyState ticks don't overlap.
    let processChain: Promise<void> = Promise.resolve();

    const handleSseFragment = async (newText: string) => {
      if (runId !== runIdRef.current) return;
      sseBuf += newText;
      const events = sseBuf.split(/\r?\n\r?\n/);
      sseBuf = events.pop() ?? '';
      for (const ev of events) {
        const dataLine = ev.split('\n').find((l) => l.startsWith('data: '));
        if (!dataLine) continue;
        const payload = dataLine.slice(6).trim();
        if (!payload) continue;
        let json: any;
        try { json = JSON.parse(payload); } catch { continue; }

        if (json.type === 'audio' && typeof json.audioBase64 === 'string') {
          if (runId !== runIdRef.current) return;
          await enqueueChunk({
            index: json.chunkIndex ?? 0,
            audioBase64: json.audioBase64,
            displayText: json.displayText ?? '',
          });
          if (!firstAudioFired) {
            firstAudioFired = true;
            onFirstAudioRef.current?.(Date.now() - t0);
          }
        } else if (json.type === 'error') {
          if (json.message === 'TTS_RATE_LIMITED') {
            rateLimited = true; // handled in catch — don't surface error yet
          } else {
            onErrRef.current?.(json.message ?? 'stream error');
          }
          console.warn('[useStreamingSpeak] server error:', json.message);
        } else if (json.type === 'done') {
          streamFinishedRef.current = true;
          if (!playingChunkRef.current && chunkQueueRef.current.length === 0) {
            if (allChunksRef.current.length > 0) {
              void playNextChunkRef.current();
            } else {
              // Fish failed to produce any audio chunks — reset cleanly so the
              // app doesn't get stuck in a permanent "speaking" state.
              endSpeech();
              streamFinishedRef.current = false;
              streamingTextRef.current = null;
            }
          }
        }
      }
    };

    xhr.open('POST', `${ENV.API_URL}/api/voice/tts-stream`);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
    xhr.setRequestHeader('Accept', 'text/event-stream');

    xhr.onreadystatechange = () => {
      // 3 = LOADING (fires on every packet), 4 = DONE
      if (xhr.readyState !== 3 && xhr.readyState !== 4) return;

      if (runId !== runIdRef.current) {
        resolveStream();
        return;
      }

      // ALWAYS extract the next slice of responseText first — even on the
      // final readyState=4, the last `done` event + last audio chunk lives
      // in here. Skipping this (the previous bug, fixed 2026-04-25) caused
      // the iOS quirk: NSURLSession reports status=0 for chunked SSE
      // responses without Content-Length when the server cleanly closes
      // the connection, even though all data arrived intact.
      const newText = xhr.responseText.slice(lastSeenIdx);
      lastSeenIdx = xhr.responseText.length;
      if (newText) {
        processChain = processChain.then(() => handleSseFragment(newText)).catch((err) => {
          console.warn('[useStreamingSpeak] sse parse:', err);
        });
      }

      if (xhr.readyState !== 4) return;

      // At DONE: drain any pending chunk processing, then classify the
      // outcome based on what we received — NOT just on xhr.status.
      processChain.finally(() => {
        if (runId !== runIdRef.current) {
          resolveStream();
          return;
        }

        const gotAnyChunks = allChunksRef.current.length > 0;
        const sawDoneEvent = streamFinishedRef.current;

        // Explicit auth/credit failure with no useful body
        if (xhr.status === 402) {
          let body: any = {};
          try { body = JSON.parse(xhr.responseText); } catch {}
          rejectStream(new InsufficientCreditsError(body?.resets_at ?? '', body?.balance ?? 0));
          return;
        }

        // Real HTTP error (4xx/5xx) AND no chunks received → genuine failure
        if (xhr.status >= 400 && !gotAnyChunks) {
          rejectStream(new Error(`tts-stream: HTTP ${xhr.status}`));
          return;
        }

        // status=0 + zero chunks = connection died before backend started
        // sending body. Treat as network error so caller can fall back.
        if (xhr.status === 0 && !gotAnyChunks && !sawDoneEvent) {
          rejectStream(new Error('tts-stream: no response (network closed early)'));
          return;
        }

        // status=0 BUT we have chunks (and likely the done event) =
        // iOS NSURLSession quirk on cleanly-closed SSE streams. Stream
        // succeeded; resolve normally so finalizeAndCache runs.
        // Same path for status=200, the canonical success.
        if (rateLimited && !gotAnyChunks) {
          rejectStream(new TTSRateLimitedError());
          return;
        }
        resolveStream();
      });
    };

    // onerror fires for true network failures (DNS, TLS, unreachable host).
    // Don't reject if we already got chunks — let onreadystatechange handle
    // the cleanup since the body was at least partially valid.
    xhr.onerror = () => {
      if (runId !== runIdRef.current) return;
      if (allChunksRef.current.length === 0) {
        rejectStream(new Error('tts-stream: network unreachable'));
      }
    };
    xhr.ontimeout = () => {
      if (runId !== runIdRef.current) return;
      rejectStream(new Error('tts-stream: timeout'));
    };

    try {
      const effectiveLocale = locale ?? normaliseLocale(i18n.language);
      xhr.send(JSON.stringify({
        text: trimmed,
        voiceId: voiceId ?? undefined,
        locale: effectiveLocale,
      }));
      await streamComplete;
    } catch (e) {
      if (runId !== runIdRef.current) return;
      if (e instanceof TTSRateLimitedError && _attempt < 2) {
        streamingActiveRef.current = false;
        const delaySec = (_attempt + 1) * 3; // 3 s, 6 s
        onErrRef.current?.(`Mirror 語音繁忙，${delaySec} 秒後自動重試…`);
        await new Promise((r) => setTimeout(r, delaySec * 1000));
        if (runId !== runIdRef.current) return;
        return speakRef.current(text, _attempt + 1);
      }
      streamFinishedRef.current = true;
      streamingActiveRef.current = false;
      // If we haven't played anything yet, fall back to one-shot synth so
      // the user still gets audio. This catches Fish outages, network
      // hiccups, and aborted streams.
      if (allChunksRef.current.length === 0) {
        try {
          const tts = await synthesizeSpeech(trimmed, {
            voiceId: voiceId ?? undefined,
            locale: locale ?? normaliseLocale(i18n.language),
          });
          if (runId !== runIdRef.current) return;
          ttsCacheRef.current.set(trimmed, {
            uri: tts.localUri,
            sentences: bubblePages(trimmed),
          });
          showBubblePages(bubblePages(trimmed));
          await player.play(tts.localUri, {
            onFinish: () => {
              if (runId !== runIdRef.current) return;
              endSpeech();
            },
          });
          return;
        } catch (fallbackErr) {
          const msg = fallbackErr instanceof TTSRateLimitedError
            ? 'Mirror 正在處理其他語音，請稍後再試。'
            : `tts-stream + fallback failed: ${(fallbackErr as Error).message}`;
          onErrRef.current?.(msg);
          endSpeech();
          return;
        }
      }
      // Partial chunks — let what we have keep playing; user got ~half.
      onErrRef.current?.(`tts-stream partial: ${(e as Error).message}`);
    } finally {
      if (runId === runIdRef.current) {
        streamingActiveRef.current = false;
      }
    }

    // Wait for playback to finish + finalizeAndCache to write the combined MP3.
    // Callers that `await speak()` (e.g. report panel) then get a valid getCachedUri().
    // Fallback paths above `return` early — they set the cache synchronously, so
    // getCachedUri() works immediately and this line is never reached for them.
    await playEndPromise;
  }, [player, voiceId, enqueueChunk, endSpeech, showBubblePages]);

  useEffect(() => { speakRef.current = speak; }, [speak]);

  // ─── playLocalFile() — play any local URI directly, bypassing TTS cache ──
  // Used by ReportSessionPanel: after speak() caches+copies the audio to a
  // stable documentDirectory path, replay plays that file directly without
  // any text-key cache lookup. Eliminates the "replay re-synthesises" bug
  // caused by LRU cache misses (e.g. when the SSE done event arrives before
  // all chunk bytes are written, leaving the cache entry absent).
  const playLocalFile = useCallback(async (uri: string): Promise<void> => {
    if (!uri) return;
    const runId = ++runIdRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    await player.stop();
    if (runId !== runIdRef.current) return;
    setIsSpeaking(true);
    onStartRef.current?.();
    await player.play(uri, {
      onFinish: () => {
        if (runId !== runIdRef.current) return;
        endSpeech();
      },
    });
  }, [player, endSpeech]);

  // ─── replay() — cache fast-path identical to useSpeak ────────────────────
  const replay = useCallback(async (text: string): Promise<void> => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const cached = ttsCacheRef.current.get(trimmed);
    if (cached) {
      const runId = ++runIdRef.current;
      abortRef.current?.abort();
      abortRef.current = null;
      await player.stop();
      if (runId !== runIdRef.current) return;
      showBubblePages(cached.sentences.flatMap((s) => bubblePages(s)));
      setIsSpeaking(true);
      onStartRef.current?.();
      // Replay plays a pre-rendered single mp3, so there's no synthesis
      // wait — fire onFirstAudio right away so callers (home tab scene)
      // advance from 'thinking' → 'speaking'. Without this, the avatar
      // stayed in thinking-dots for the whole replay and the speech bubble
      // + mouth animation never appeared (Friends-mode "再聽一次" bug).
      onFirstAudioRef.current?.(0);
      try {
        await player.play(cached.uri, {
          onFinish: () => {
            if (runId !== runIdRef.current) return;
            endSpeech();
          },
        });
        // LRU promote
        ttsCacheRef.current.delete(trimmed);
        ttsCacheRef.current.set(trimmed, cached);
        return;
      } catch {
        ttsCacheRef.current.delete(trimmed);
      }
    }
    await speak(trimmed);
  }, [player, speak, endSpeech, showBubblePages]);

  const stop = useCallback(async () => {
    runIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    chunkQueueRef.current = [];
    playingChunkRef.current = null;
    allChunksRef.current = [];
    streamingActiveRef.current = false;
    streamFinishedRef.current = false;
    streamingTextRef.current = null;
    endSpeech();
    await player.stop();
  }, [player, endSpeech]);

  const hasCachedAudio = useCallback((text: string) => {
    return ttsCacheRef.current.has(text.trim());
  }, []);

  // v4.8 (2026-04-29): expose the cached MP3 URI so the playback log can
  // surface a "share / save" affordance per transcript entry. The panel
  // hands the URI to RN's <Share.share({ url })> which opens the iOS share
  // sheet (AirDrop, save to Files, send via Messages, etc.).
  const getCachedUri = useCallback((text: string): string | null => {
    const entry = ttsCacheRef.current.get(text.trim());
    return entry?.uri ?? null;
  }, []);

  return {
    speak,
    replay,
    playLocalFile,
    hasCachedAudio,
    getCachedUri,
    stop,
    bubbleText,
    isSpeaking,
    audioStatus: player.status,
  };
}
