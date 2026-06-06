/**
 * Cold-start screen — collect 3-5 voice clips, then build the user's
 * voice signature + Fish Audio voice clone.
 *
 * Simplified port of instabrain-ios/app/persona/cold-start.tsx:
 *   - Single preset prompt set (Mandarin, casual chat-flavored) — no category picker
 *   - MIN=3 / MAX=5 clips, auto-finalize at MAX
 *   - Finalize = refreshVoiceSignature() + cloneVoiceFromStorage()
 */

import { useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { VoiceInput } from '@/components/scenario/VoiceInput';
import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import {
  cloneVoiceFromStorage,
  refreshVoiceSignature,
  type VoiceCaption,
} from '@/lib/voice';

const MIN_CLIPS = 3;
const MAX_CLIPS = 5;

const PROMPTS = [
  {
    title: '昨天讓你笑的事',
    body: '想想昨天最讓你笑出聲的瞬間，講給 Mirror 聽。',
    listensFor: ['warmth', 'chuckle', 'pace'],
  },
  {
    title: '最近最在意的事',
    body: '最近什麼事一直在你腦袋裡？為什麼？',
    listensFor: ['hesitating', 'emphasis', 'thoughtful'],
  },
  {
    title: '常被誤解的一件事',
    body: '別人對你最常有的誤解是什麼？真實的你是怎樣？',
    listensFor: ['emphasis', 'directness', 'cold'],
  },
  {
    title: '給未來自己的提醒',
    body: '半年後的你會希望現在的你記住什麼？',
    listensFor: ['measured', 'falling-intonation'],
  },
  {
    title: '今天的心情',
    body: '今天的心情長什麼樣？用一個畫面、一個比喻描述。',
    listensFor: ['warm', 'pause', 'rising-intonation'],
  },
];

type Phase = 'intro' | 'recording' | 'finalizing' | 'done' | 'error';

export default function ColdStartScreen() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('intro');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [captions, setCaptions] = useState<VoiceCaption[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyMessage, setBusyMessage] = useState('');
  const finalizingRef = useRef(false);

  const onCaptionComplete = (cap: VoiceCaption) => {
    setCaptions((prev) => {
      const next = [...prev, cap];
      // Auto-advance to next prompt; auto-finalize at MAX_CLIPS.
      if (next.length >= MAX_CLIPS) {
        setTimeout(() => finalize(), 100);
      } else {
        setCurrentIdx((i) => Math.min(i + 1, PROMPTS.length - 1));
      }
      return next;
    });
  };

  const finalize = async () => {
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    setPhase('finalizing');
    try {
      setBusyMessage('整合你的聲音特徵…');
      await refreshVoiceSignature();
      setBusyMessage('正在訓練你的聲音模型…');
      await cloneVoiceFromStorage();
      setPhase('done');
    } catch (e) {
      setPhase('error');
      setErrorMsg((e as Error).message);
    } finally {
      finalizingRef.current = false;
    }
  };

  const skip = () => {
    Alert.alert(
      '結束 setup？',
      `已錄 ${captions.length} 段。${captions.length >= MIN_CLIPS ? '可以結束了' : `至少需要 ${MIN_CLIPS} 段才能建立模型`}`,
      [
        { text: '繼續錄', style: 'cancel' },
        captions.length >= MIN_CLIPS
          ? { text: '結束並建立', onPress: finalize }
          : { text: '取消 setup', style: 'destructive', onPress: () => router.back() },
      ],
    );
  };

  const prompt = PROMPTS[currentIdx];

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.body}>
        {/* Header */}
        <View style={styles.header}>
          <Pressable onPress={() => router.back()}>
            <PixelText variant="title" style={styles.backText}>← 返回</PixelText>
          </Pressable>
          <PixelText variant="title" style={styles.title}>VOICE SETUP</PixelText>
          <View style={{ width: 50 }} />
        </View>

        {phase === 'intro' && (
          <View style={styles.section}>
            <PixelText variant="caption" style={styles.intro}>
              Mirror 會透過 {MIN_CLIPS}-{MAX_CLIPS} 段你的聲音，建立你獨特的「聲音指紋」+ AI 聲音模型，之後就能用你的聲音回應你。{'\n\n'}
              · 自然講話就好，不用刻意{'\n'}
              · 笑聲、停頓、嘆氣都是訊號{'\n'}
              · 大概 5-10 分鐘
            </PixelText>
            <Pressable style={styles.primaryBtn} onPress={() => setPhase('recording')}>
              <PixelText variant="title" style={styles.primaryBtnText}>開始</PixelText>
            </Pressable>
          </View>
        )}

        {phase === 'recording' && (
          <>
            <View style={styles.progressRow}>
              <PixelText variant="caption" style={styles.progressLabel}>
                第 {captions.length + 1} 段 / {MAX_CLIPS}（至少 {MIN_CLIPS}）
              </PixelText>
              <View style={styles.progressBar}>
                {[...Array(MAX_CLIPS)].map((_, i) => (
                  <View
                    key={i}
                    style={[
                      styles.progressDot,
                      i < captions.length && { backgroundColor: M.accent },
                    ]}
                  />
                ))}
              </View>
            </View>

            <View style={styles.promptCard}>
              <PixelText variant="caption" style={styles.promptKicker}>
                PROMPT {currentIdx + 1}
              </PixelText>
              <PixelText variant="title" style={styles.promptTitle}>
                {prompt.title}
              </PixelText>
              <PixelText variant="caption" style={styles.promptBody}>
                {prompt.body}
              </PixelText>
              <View style={styles.tagsRow}>
                {prompt.listensFor.map((t) => (
                  <View key={t} style={styles.tagPill}>
                    <PixelText variant="caption" style={styles.tagText}>{t}</PixelText>
                  </View>
                ))}
              </View>
            </View>

            <VoiceInput
              placeholder="點麥克風開始錄音（最多 120s）"
              mode="cold-start"
              scenarioId="cold-start"
              onCaptionComplete={onCaptionComplete}
              onInsufficientCredits={(resets_at) => {
                setPhase('error');
                setErrorMsg(`Credits 用完了，${new Date(resets_at).toLocaleDateString()} 重置`);
              }}
            />

            <View style={styles.actionsRow}>
              <Pressable onPress={skip} style={styles.secondaryBtn}>
                <PixelText variant="caption" style={styles.secondaryBtnText}>稍後再做</PixelText>
              </Pressable>
              {captions.length >= MIN_CLIPS && (
                <Pressable onPress={finalize} style={styles.primaryBtn}>
                  <PixelText variant="title" style={styles.primaryBtnText}>
                    完成（{captions.length} 段）
                  </PixelText>
                </Pressable>
              )}
            </View>
          </>
        )}

        {phase === 'finalizing' && (
          <View style={styles.center}>
            <ActivityIndicator color={M.ink} size="large" />
            <PixelText variant="caption" style={styles.finalizingText}>
              {busyMessage}
            </PixelText>
            <PixelText variant="caption" style={[styles.finalizingText, { color: M.inkHalf, marginTop: 8 }]}>
              不要關閉 — 最多 30 秒
            </PixelText>
          </View>
        )}

        {phase === 'done' && (
          <View style={styles.center}>
            <PixelText variant="title" style={styles.doneTitle}>✓ 完成</PixelText>
            <PixelText variant="caption" style={styles.doneText}>
              你的聲音模型已建立。
              {'\n'}回到閒聊，AI 會用你的聲音回應你。
            </PixelText>
            <Pressable style={styles.primaryBtn} onPress={() => router.back()}>
              <PixelText variant="title" style={styles.primaryBtnText}>回去聊</PixelText>
            </Pressable>
          </View>
        )}

        {phase === 'error' && (
          <View style={styles.center}>
            <PixelText variant="title" style={[styles.doneTitle, { color: '#C00' }]}>⚠ 失敗</PixelText>
            <PixelText variant="caption" style={styles.doneText}>{errorMsg}</PixelText>
            <View style={styles.actionsRow}>
              <Pressable onPress={() => router.back()} style={styles.secondaryBtn}>
                <PixelText variant="caption" style={styles.secondaryBtnText}>放棄</PixelText>
              </Pressable>
              <Pressable onPress={finalize} style={styles.primaryBtn}>
                <PixelText variant="title" style={styles.primaryBtnText}>再試</PixelText>
              </Pressable>
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { padding: 16, gap: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backText: { color: M.ink, fontSize: 14 },
  title: { color: M.ink, letterSpacing: 4 },
  section: { gap: 16 },
  intro: { color: M.ink, lineHeight: 22 },
  progressRow: { gap: 8 },
  progressLabel: { color: M.inkHalf, letterSpacing: 1, fontSize: 11 },
  progressBar: { flexDirection: 'row', gap: 6 },
  progressDot: {
    flex: 1,
    height: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  promptCard: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    padding: 14,
    gap: 8,
  },
  promptKicker: { color: M.accent, letterSpacing: 3, fontSize: 10 },
  promptTitle: { color: M.ink, fontSize: 16 },
  promptBody: { color: M.ink, lineHeight: 20 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  tagPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF1ED',
  },
  tagText: { color: M.accent, fontSize: 10, letterSpacing: 1 },
  actionsRow: { flexDirection: 'row', gap: 10, justifyContent: 'space-between' },
  primaryBtn: {
    flex: 1,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: M.paper, letterSpacing: 3 },
  secondaryBtn: {
    flex: 1,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: { color: M.ink, letterSpacing: 2 },
  center: { alignItems: 'center', gap: 12, paddingVertical: 32 },
  finalizingText: { color: M.ink, marginTop: 16, textAlign: 'center' },
  doneTitle: { color: M.accent, fontSize: 20, letterSpacing: 4 },
  doneText: { color: M.ink, textAlign: 'center', lineHeight: 22, marginVertical: 12 },
});
