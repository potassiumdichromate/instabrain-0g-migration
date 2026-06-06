import { Audio } from 'expo-av';
import { useCallback, useEffect, useRef, useState } from 'react';

export function useOnboardingAudio() {
  const soundRef = useRef<Audio.Sound | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    return () => {
      soundRef.current?.stopAsync().catch(() => {});
      soundRef.current?.unloadAsync().catch(() => {});
    };
  }, []);

  const playAsset = useCallback(async (source: number, onFinish?: () => void) => {
    if (soundRef.current) {
      await soundRef.current.stopAsync().catch(() => {});
      await soundRef.current.unloadAsync().catch(() => {});
      soundRef.current = null;
    }
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, allowsRecordingIOS: false });
    const { sound } = await Audio.Sound.createAsync(source);
    soundRef.current = sound;
    setPlaying(true);
    sound.setOnPlaybackStatusUpdate((s) => {
      if (!s.isLoaded) return;
      if (s.didJustFinish) {
        setPlaying(false);
        sound.unloadAsync().catch(() => {});
        soundRef.current = null;
        onFinish?.();
      }
    });
    await sound.playAsync();
  }, []);

  const stop = useCallback(async () => {
    setPlaying(false);
    if (soundRef.current) {
      await soundRef.current.stopAsync().catch(() => {});
      await soundRef.current.unloadAsync().catch(() => {});
      soundRef.current = null;
    }
  }, []);

  return { playing, playAsset, stop };
}
