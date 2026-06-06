import { useCallback, useEffect, useRef, useState } from 'react';

export type SceneState = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface SceneStateApi {
  state: SceneState;
  setState: (s: SceneState) => void;
  toListening: () => void;
  toThinking: () => void;
  toSpeaking: () => void;
  toIdle: () => void;
  /** Simulates the full pipeline: listening → thinking → speaking → idle. */
  simulateTurn: (opts?: { thinkingMs?: number; speakingMs?: number }) => void;
}

export function useSceneState(initial: SceneState = 'idle'): SceneStateApi {
  const [state, setState] = useState<SceneState>(initial);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const toListening = useCallback(() => {
    clearTimers();
    setState('listening');
  }, [clearTimers]);

  const toThinking = useCallback(() => {
    clearTimers();
    setState('thinking');
  }, [clearTimers]);

  const toSpeaking = useCallback(() => {
    clearTimers();
    setState('speaking');
  }, [clearTimers]);

  const toIdle = useCallback(() => {
    clearTimers();
    setState('idle');
  }, [clearTimers]);

  const simulateTurn = useCallback(
    ({ thinkingMs = 1200, speakingMs = 2600 } = {}) => {
      clearTimers();
      setState('thinking');
      timers.current.push(
        setTimeout(() => setState('speaking'), thinkingMs),
      );
      timers.current.push(
        setTimeout(() => setState('idle'), thinkingMs + speakingMs),
      );
    },
    [clearTimers],
  );

  return { state, setState, toListening, toThinking, toSpeaking, toIdle, simulateTurn };
}
