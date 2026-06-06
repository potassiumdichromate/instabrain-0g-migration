import { Audio } from 'expo-av';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Keyboard,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { Ionicons } from '@expo/vector-icons';

import { BORDER, M } from '@/constants/theme';
import {
  captionVoiceClip,
  InsufficientCreditsError,
  type CaptionLatencyMode,
  type CaptionMode,
  type VoiceCaption,
} from '@/lib/voice';

import { PixelText } from '../ui/PixelText';

type Phase = 'idle' | 'recording' | 'uploading' | 'error';
export type VoiceInputPhase = Phase;
const MAX_DURATION_SEC = 120;

export interface VoiceInputTiming {
  captionMs: number;
  latencyMode: CaptionLatencyMode;
}

export interface VoiceInputProps {
  onSend?: (text: string) => void;
  onRecordStart?: () => void;
  onRecordEnd?: () => void;
  onCaptionComplete?: (caption: VoiceCaption, durationSec: number, timing: VoiceInputTiming) => void;
  onInsufficientCredits?: (resets_at: string) => void;
  placeholder?: string;
  scenarioId?: string;
  mode?: CaptionMode;
  latencyMode?: CaptionLatencyMode;
  onPhaseChange?: (phase: VoiceInputPhase) => void;
  hidden?: boolean;
}

export interface VoiceInputHandle {
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<void>;
}

export const VoiceInput = React.forwardRef<VoiceInputHandle, VoiceInputProps>(function VoiceInput({
  onSend,
  onRecordStart,
  onRecordEnd,
  onCaptionComplete,
  onInsufficientCredits,
  placeholder,
  scenarioId,
  mode = 'create',
  latencyMode = 'full',
  onPhaseChange,
  hidden = false,
}, ref) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  // Tracks focused state so we can show a "▼" dismiss button only while
  // the user is typing. Chinese 注音 keyboard has no native "Done" key,
  // so without this users get stuck — keyboard covers the screen and
  // there's no obvious way to close it.
  const [isFocused, setIsFocused] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);

  const recordingRef = useRef<Audio.Recording | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Timestamp (ms) when mic permission was first granted in this session.
  // Reset to 0 after the first successful recording. Ref so value is always
  // fresh inside useCallback without being a dependency.
  const firstGrantedAtRef = useRef<number>(0);
  // True while we're attempting to record right after the first permission
  // grant (i.e., the second mic tap). Used in the catch block to decide
  // whether to re-show the hint silently instead of surfacing an error.
  const justAfterFirstGrantRef = useRef<boolean>(false);
  const [waitingForIos, setWaitingForIos] = useState(false);

  useEffect(() => {
    onPhaseChange?.(phase);
  }, [phase, onPhaseChange]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (recordingRef.current) {
        recordingRef.current.stopAndUnloadAsync().catch(() => {});
        recordingRef.current = null;
      }
    };
  }, []);

  const stop = useCallback(async () => {
    // Tester-reported Issue ④ (0512): "按了停止後當機了" — pressing stop
    // sometimes crashes. Hardened against the two cases that could blow up
    // a single stop() call into a re-entrant native disaster:
    //   (a) Double-tap on the stop button firing two concurrent stop()s —
    //       the second one races stopAndUnloadAsync on a half-unloaded
    //       AVAudioRecorder. Guard with the phase + recording ref check
    //       BEFORE we mutate any local state.
    //   (b) recordingRef.current.getURI() being called against a recording
    //       whose native handle was already torn down by stopAndUnload —
    //       which on iOS can throw synchronously and unwind through the
    //       async function without setPhase('error') ever firing, leaving
    //       the UI stuck in 'recording' state. Cache the ref locally + read
    //       URI inside the same try block so a throw still falls into the
    //       fallback path below.
    const rec = recordingRef.current;
    if (!rec || phase !== 'recording') return;
    // Optimistically mark the ref consumed so a re-entrant stop() bails at
    // the guard above. Keep a local `rec` reference for the native call.
    recordingRef.current = null;

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    let uri: string | null = null;
    try {
      await rec.stopAndUnloadAsync();
      try {
        uri = rec.getURI();
      } catch (uriErr) {
        // iOS can throw here if the recorder was already invalidated. Treat
        // as "no URI" — the catch below will surface the right error state
        // without taking the whole app down.
        console.error('[VoiceInput] getURI after stopAndUnload failed:', uriErr);
      }
    } catch (e) {
      console.error('[VoiceInput] stopAndUnload failed:', e);
    }
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});

    const recordedDuration = elapsed;
    setElapsed(0);
    try { onRecordEnd?.(); } catch (e) { console.error('[VoiceInput] onRecordEnd threw:', e); }

    if (!uri) {
      setPhase('error');
      return;
    }

    setPhase('uploading');
    const captionStartedAt = Date.now();
    try {
      const { caption } = await captionVoiceClip(uri, mode, {
        scenarioId,
        durationSec: recordedDuration,
        latencyMode,
      });
      const captionMs = Date.now() - captionStartedAt;
      console.log('[voice-latency] caption', { latencyMode, scenarioId, durationSec: recordedDuration, captionMs });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onCaptionComplete?.(caption, recordedDuration, { captionMs, latencyMode });
      setPhase('idle');
    } catch (e) {
      if (e instanceof InsufficientCreditsError) {
        onInsufficientCredits?.(e.resets_at);
        setPhase('idle');
        return;
      }
      console.error('[VoiceInput] caption failed:', e);
      setPhase('error');
      // Vercel function timeout — long interview answers can blow past
      // maxDuration. Backend now refunds credits on this path, so the
      // user-facing message reflects that.
      const msg = (e as Error).message;
      const isTimeout = /504|FUNCTION_INVOCATION_TIMEOUT|timeout/i.test(msg);
      const isServerErr = /500|503|520/.test(msg);
      Alert.alert(
        isTimeout
          ? t('common.captionTimeoutTitle', 'Recording took too long to process')
          : t('common.captionFailedTitle', 'Caption failed'),
        isTimeout
          ? t('common.captionTimeoutBody',
              'The clip was too long for Mirror to analyse in time. Your credits were refunded — please try a shorter take (≤60s).')
          : isServerErr
          ? t('common.captionServerErrorBody',
              'Backend hiccup. Your credits were refunded — please try again in a moment.')
          : msg,
      );
    }
  }, [phase, elapsed, mode, latencyMode, scenarioId, onRecordEnd, onCaptionComplete, onInsufficientCredits]);

  const start = useCallback(async () => {
    if (phase !== 'idle') return;
    try {
      const { granted: alreadyGranted } = await Audio.getPermissionsAsync();
      const { granted } = await Audio.requestPermissionsAsync();
      if (!granted) {
        Alert.alert('Permission needed', 'Please allow microphone access.');
        return;
      }

      if (!alreadyGranted) {
        // iOS fires AVAudioSessionInterruptionBegan when the system permission
        // dialog appears. After Allow, the session interruption resolves
        // asynchronously — timing varies 1–5 s and cannot be predicted.
        // Show a hint so the user taps again; iOS is always ready by then.
        firstGrantedAtRef.current = Date.now();
        setWaitingForIos(true);
        return;
      }

      const grantedAt = firstGrantedAtRef.current;
      firstGrantedAtRef.current = 0;
      setWaitingForIos(false);

      // Mark that we're attempting right after first grant so the catch
      // block can absorb the failure silently if iOS still isn't ready.
      justAfterFirstGrantRef.current = grantedAt > 0;

      // Ensure ≥2 s since Allow so iOS audio session interruption settles.
      if (grantedAt > 0) {
        const elapsed = Date.now() - grantedAt;
        if (elapsed < 2000) {
          await new Promise((res) => setTimeout(res, 2000 - elapsed));
        }
        // Explicit deactivate → reactivate clears stuck interrupted state
        // left over from the permission dialog (mirrors expo-av PR #9612).
        await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: false }).catch(() => {});
        await new Promise((res) => setTimeout(res, 150));
      }

      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      justAfterFirstGrantRef.current = false; // success — clear the flag
      recordingRef.current = recording;
      setPhase('recording');
      setElapsed(0);
      onRecordStart?.();
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

      timerRef.current = setInterval(() => {
        setElapsed((prev) => {
          const next = prev + 1;
          if (next >= MAX_DURATION_SEC) setTimeout(() => stop(), 0);
          return next;
        });
      }, 1000);
    } catch (e) {
      console.error('[VoiceInput] start failed:', e);

      // If iOS audio session was still settling from the permission dialog,
      // silently re-show the hint instead of alarming the user with an error.
      // This absorbs the race regardless of how slow the device is.
      if (justAfterFirstGrantRef.current) {
        justAfterFirstGrantRef.current = false;
        firstGrantedAtRef.current = Date.now();
        setWaitingForIos(true);
        return;
      }

      setPhase('error');
      Alert.alert('Recording failed', 'Could not start recording.', [
        { text: 'OK', onPress: () => setPhase('idle') },
      ]);
    }
  }, [phase, onRecordStart, stop]);

  const hasText = text.trim().length > 0;

  const handleMicOrSend = () => {
    if (phase === 'idle' && hasText) {
      handleSend();
      return;
    }
    if (phase === 'idle') start();
    else if (phase === 'recording') stop();
    else if (phase === 'error') setPhase('idle');
  };

  useImperativeHandle(ref, () => ({
    startRecording: start,
    stopRecording: stop,
  }), [start, stop]);

  const handleSend = () => {
    if (!text.trim()) return;
    onSend?.(text.trim());
    setText('');
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const micGlyph =
    phase === 'recording' ? '■' :
    phase === 'uploading' ? '...' :
    phase === 'error' ? '!' :
    hasText ? '→' :
    null; // idle + no text: rendered as mic icon

  const statusLine =
    waitingForIos
      ? t('common.micReadyTapAgain', 'Mic ready — tap to start')
      : phase === 'recording'
      ? `${formatTime(elapsed)} / ${formatTime(MAX_DURATION_SEC)}`
      : phase === 'uploading'
      ? t('common.bouncing', 'ANALYSING…')
      : null;

  if (hidden) return null;

  return (
    <View style={styles.wrap}>
      <View style={styles.shadow} />
      <View style={styles.box}>
        <TextInput
          style={styles.input}
          placeholder={placeholder ?? t('common.tapMic')}
          placeholderTextColor="#00000055"
          value={text}
          onChangeText={setText}
          multiline
          numberOfLines={2}
          editable={phase === 'idle'}
          onSubmitEditing={handleSend}
          blurOnSubmit
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
        />
        {/* Dismiss-keyboard button — only renders while the field is focused.
         *  iOS Chinese 注音 keyboard has no Done key so we provide one.
         *  Sits to the LEFT of the mic so the mic stays in its expected
         *  trailing position. */}
        {isFocused && (
          <Pressable
            onPress={() => Keyboard.dismiss()}
            style={styles.dismissBtn}
            hitSlop={6}
          >
            <PixelText variant="caption" style={styles.dismissBtnText}>▼</PixelText>
          </Pressable>
        )}
        <Pressable
          onPress={handleMicOrSend}
          disabled={phase === 'uploading'}
          style={styles.mic}
        >
          {micGlyph === null
            ? <Ionicons name="mic" size={22} color={M.ink} />
            : <PixelText
                variant="title"
                style={{ color: (phase === 'recording' || hasText) ? M.accent : M.ink }}
              >
                {micGlyph}
              </PixelText>
          }
        </Pressable>
      </View>
      {statusLine && (
        <PixelText variant="caption" style={styles.status}>
          {statusLine}
        </PixelText>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { position: 'relative' },
  shadow: {
    position: 'absolute',
    top: 2,
    left: 2,
    right: -2,
    bottom: -2,
    backgroundColor: M.ink,
  },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 60,
  },
  input: {
    flex: 1,
    fontFamily: 'monospace',
    fontSize: 13,
    color: M.ink,
    paddingVertical: 4,
  },
  mic: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderLeftWidth: BORDER,
    borderLeftColor: M.ink,
    marginLeft: 8,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 48,
  },
  dismissBtn: {
    paddingHorizontal: 10, paddingVertical: 4,
    alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center',
    minWidth: 36,
  },
  dismissBtnText: { color: M.inkHalf, fontSize: 14 },
  status: {
    marginTop: 6,
    color: M.ink,
    textAlign: 'center',
    letterSpacing: 1,
  },
});
