import { Audio, type AVPlaybackStatus } from 'expo-av';
import { useCallback, useEffect, useRef, useState } from 'react';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface PlayOptions {
  /** Fires once when the clip naturally finishes playing. Not fired on stop(). */
  onFinish?: () => void;
}

export function useAudioPlayer() {
  const soundRef = useRef<Audio.Sound | null>(null);
  const [status, setStatus] = useState<PlaybackStatus>('idle');
  const [currentUri, setCurrentUri] = useState<string | null>(null);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  // Per-clip onFinish callback. Cleared on stop() so it can never fire after
  // a deliberate teardown — only on the natural didJustFinish event.
  const onFinishRef = useRef<(() => void) | null>(null);

  const unload = useCallback(async () => {
    if (!soundRef.current) return;
    try { await soundRef.current.unloadAsync(); } catch { /* ignore */ }
    soundRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      void unload();
    };
  }, [unload]);

  const onStatus = useCallback((s: AVPlaybackStatus) => {
    if (!s.isLoaded) {
      if ('error' in s && s.error) setStatus('error');
      return;
    }
    setPositionMs(s.positionMillis);
    if (s.durationMillis) setDurationMs(s.durationMillis);
    if (s.didJustFinish) {
      setStatus('idle');
      setCurrentUri(null);
      setPositionMs(0);
      setDurationMs(0);
      void unload();
      // Capture + clear before calling so re-entrant play() inside the
      // callback can safely register the next clip's onFinish without
      // double-firing the previous one.
      const cb = onFinishRef.current;
      onFinishRef.current = null;
      cb?.();
      return;
    }
    if (s.isPlaying) setStatus('playing');
    else if (!s.isPlaying && s.positionMillis > 0) setStatus('paused');
  }, [unload]);

  const play = useCallback(async (uri: string, opts?: PlayOptions) => {
    setStatus('loading');
    setCurrentUri(uri);
    setPositionMs(0);
    setDurationMs(0);
    await unload();
    onFinishRef.current = opts?.onFinish ?? null;
    try {
      // Critical: silent-mode override so iPhones in silent ring still hear us.
      await Audio.setAudioModeAsync({
        playsInSilentModeIOS: true,
        allowsRecordingIOS: false,
      });
      const { sound } = await Audio.Sound.createAsync(
        { uri },
        { shouldPlay: true, progressUpdateIntervalMillis: 80 },
        onStatus,
      );
      soundRef.current = sound;
      setStatus('playing');
    } catch (e) {
      console.error('[useAudioPlayer] play failed:', e);
      setStatus('error');
      setCurrentUri(null);
      onFinishRef.current = null;
      throw e;
    }
  }, [unload, onStatus]);

  const stop = useCallback(async () => {
    onFinishRef.current = null;
    await unload();
    setStatus('idle');
    setCurrentUri(null);
    setPositionMs(0);
    setDurationMs(0);
  }, [unload]);

  return { status, currentUri, positionMs, durationMs, play, stop };
}
