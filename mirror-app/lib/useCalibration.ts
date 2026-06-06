import { useCallback, useEffect, useRef, useState } from 'react';

import { CALIBRATION_TOTAL_ROUNDS } from '@/constants/calibration';
import {
  fetchCalibrationQuestion,
  finalizeCalibration,
  type CalibrationTurn,
} from './calibration';
import type { VoiceCaption } from './voice';

type Phase =
  | 'pick-topic'
  | 'asking'      // waiting on Gemini for next question
  | 'speaking'    // Mirror is speaking the question
  | 'awaiting-user'  // user should reply via VoiceInput
  | 'processing'  // user's reply was just captured; about to fetch next or finalize
  | 'finalizing'
  | 'done'
  | 'error';

interface Args {
  /** Speaks `text` via existing useSpeak.speak(); should resolve when audio starts. */
  speak: (text: string) => Promise<void>;
  /** Called when finalize succeeds — parent should refresh voiceId + navigate to /persona/result. */
  onFinalized: (signatureSampleCount: number, voiceId: string | null) => void;
  /** Surface errors to parent for the error bar. */
  onError: (msg: string) => void;
  /** Drive parent's avatar scene state to make the picker → avatar transition feel alive. */
  onScene?: (state: 'idle' | 'thinking' | 'speaking') => void;
  /** UI locale — propagated to backend so calibration prompts match user's chosen language. */
  locale?: 'en' | 'zh-TW' | 'ja';
}

export function useCalibration({ speak, onFinalized, onError, onScene, locale }: Args) {
  const [phase, setPhase] = useState<Phase>('pick-topic');
  const [topic, setTopic] = useState<string | null>(null);
  const [history, setHistory] = useState<CalibrationTurn[]>([]);
  const [currentQuestion, setCurrentQuestion] = useState<string>('');

  const speakRef = useRef(speak);
  const finalizedRef = useRef(onFinalized);
  const errRef = useRef(onError);
  const sceneRef = useRef(onScene);
  useEffect(() => { speakRef.current = speak; }, [speak]);
  useEffect(() => { finalizedRef.current = onFinalized; }, [onFinalized]);
  useEffect(() => { errRef.current = onError; }, [onError]);
  useEffect(() => { sceneRef.current = onScene; }, [onScene]);
  // locale via ref so fetchAndSpeak doesn't get a new identity each render.
  const localeRef = useRef(locale);
  useEffect(() => { localeRef.current = locale; }, [locale]);

  const fetchAndSpeak = useCallback(async (
    chosenTopic: string,
    nextHistory: CalibrationTurn[],
    roundIdx: number,
  ) => {
    // Tell the avatar to look "thinking" while Gemini composes the question —
    // this is what makes the picker → stage hand-off feel like the character
    // just woke up. useSpeak will flip it to 'speaking' when audio starts.
    sceneRef.current?.('thinking');
    setPhase('asking');
    try {
      const r = await fetchCalibrationQuestion({
        topic: chosenTopic,
        roundIdx,
        history: nextHistory,
        locale: localeRef.current,
      });
      setCurrentQuestion(r.data.question);
      setPhase('speaking');
      await speakRef.current(r.data.question);
      // useSpeak's onSpeakEnd will eventually flip parent scene back to idle;
      // we just mark ourselves as awaiting the user's reply.
      setPhase('awaiting-user');
    } catch (e) {
      const msg = `calibration: ${(e as Error).message}`;
      errRef.current(msg);
      sceneRef.current?.('idle');
      setPhase('error');
    }
  }, []);

  const start = useCallback((chosenTopic: string) => {
    setTopic(chosenTopic);
    setHistory([]);
    setCurrentQuestion('');
    void fetchAndSpeak(chosenTopic, [], 0);
  }, [fetchAndSpeak]);

  /** Parent calls this from its handleCaptionComplete when calibration is active. */
  const submitUserReply = useCallback(async (caption: VoiceCaption) => {
    if (!topic) return;
    const userText = caption.plain_transcript?.trim() ?? '';
    if (!userText) {
      // Empty transcript — let parent retry; don't advance.
      setPhase('awaiting-user');
      return;
    }
    setPhase('processing');
    const next = [...history, { ai: currentQuestion, user: userText }];
    setHistory(next);

    if (next.length >= CALIBRATION_TOTAL_ROUNDS) {
      // Finalize
      setPhase('finalizing');
      try {
        const r = await finalizeCalibration(localeRef.current);
        setPhase('done');
        finalizedRef.current(r.data.sample_count, r.data.voice_id);
      } catch (e) {
        const msg = `finalize: ${(e as Error).message}`;
        errRef.current(msg);
        setPhase('error');
      }
      return;
    }

    void fetchAndSpeak(topic, next, next.length);
  }, [topic, history, currentQuestion, fetchAndSpeak]);

  const reset = useCallback(() => {
    setPhase('pick-topic');
    setTopic(null);
    setHistory([]);
    setCurrentQuestion('');
  }, []);

  return {
    phase,
    topic,
    history,
    currentQuestion,
    roundIdx: history.length,           // 0..5; equals number of confirmed rounds
    totalRounds: CALIBRATION_TOTAL_ROUNDS,
    start,
    submitUserReply,
    reset,
  };
}
