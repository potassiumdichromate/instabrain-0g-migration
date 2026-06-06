import Constants from 'expo-constants';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import {
  fetchFeedbackRewardStatus,
  submitFeedbackSurvey,
  type FeedbackFeature,
  type FeedbackRewardResult,
  type FeedbackRewardStatus,
  type FeedbackScores,
  type FeedbackSegment,
  type FeedbackShareChannel,
  type FeedbackUseCase,
  type FeedbackWillingnessToPay,
} from '@/lib/account';
import i18n from '@/lib/i18n';

interface Props {
  onRewardClaimed?: (result: FeedbackRewardResult) => void;
}

interface Option<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

type ScoreKey = keyof FeedbackScores;

const SEGMENT_OPTIONS: Option<FeedbackSegment>[] = [
  { value: 'student_applicant', label: '學生 / 升學申請' },
  { value: 'job_seeker', label: '求職 / 轉職面試' },
  { value: 'language_learner', label: '語言練習' },
  { value: 'presentation_speaker', label: '簡報 / 報告' },
  { value: 'self_reflection', label: '自我反思' },
  { value: 'curious_explorer', label: '單純好奇' },
];

const USE_CASE_OPTIONS: Option<FeedbackUseCase>[] = [
  { value: 'interview_opener', label: '面試開場稿' },
  { value: 'followup_practice', label: '追問題練習' },
  { value: 'delivery_coaching', label: '口條與語氣建議' },
  { value: 'voice_diary', label: '留聲日記' },
  { value: 'presentation_report', label: '報告 / 簡報' },
  { value: 'chat_reflection', label: '像朋友一樣聊天' },
];

const FEATURE_OPTIONS: Option<FeedbackFeature>[] = [
  { value: 'voice_clone_playback', label: '用自己的聲音播放' },
  { value: 'interview_critique', label: '面試建議' },
  { value: 'optimized_script', label: '優化稿' },
  { value: 'followup_questions', label: '追問題' },
  { value: 'mirror_chat', label: '閒聊' },
  { value: 'voice_persona', label: '聲音 / 人格校準' },
];

const WTP_OPTIONS: Option<FeedbackWillingnessToPay>[] = [
  { value: '0', label: '$0', hint: '只會免費用' },
  { value: 'under_3', label: '< $3/月' },
  { value: '3_7', label: '$3–7/月' },
  { value: '8_14', label: '$8–14/月' },
  { value: '15_29', label: '$15–29/月' },
  { value: '30_plus', label: '$30+/月' },
];

const SHARE_OPTIONS: Option<FeedbackShareChannel>[] = [
  { value: 'friend_classmate', label: '朋友 / 同學' },
  { value: 'threads_dcard', label: 'Threads / Dcard' },
  { value: 'reddit_x', label: 'Reddit / X' },
  { value: 'discord_community', label: 'Discord / 社群' },
  { value: 'not_likely', label: '暫時不會分享' },
];

const SCORE_FIELDS: { key: ScoreKey; label: string; low: string; high: string; max: number }[] = [
  { key: 'problemSeverity', label: '這個痛點對你有多明顯？', low: '不痛', high: '很需要', max: 5 },
  { key: 'valueClarity', label: '你是否一眼懂 Mirror 能幫你什麼？', low: '不清楚', high: '很清楚', max: 5 },
  { key: 'interviewHelpfulness', label: '面試建議對你有多實用？', low: '普通', high: '很實用', max: 5 },
  { key: 'personaFit', label: 'Mirror 的回饋像是在理解你本人嗎？', low: '不像', high: '很像', max: 5 },
  { key: 'voiceNaturalness', label: '生成語音自然度如何？', low: '生硬', high: '自然', max: 5 },
  { key: 'latencyAcceptability', label: '等待時間你可以接受嗎？', low: '太久', high: '可以', max: 5 },
  { key: 'reuseIntent', label: '未來一週你會再打開使用嗎？', low: '不會', high: '會', max: 5 },
  { key: 'nps', label: '你願意推薦 Mirror 給朋友嗎？', low: '不會', high: '一定會', max: 10 },
];

const DEFAULT_SCORES: FeedbackScores = {
  problemSeverity: 0,
  valueClarity: 0,
  interviewHelpfulness: 0,
  personaFit: 0,
  voiceNaturalness: 0,
  latencyAcceptability: 0,
  reuseIntent: 0,
  nps: -1,
};

const DEFAULT_FORM = {
  segment: null as FeedbackSegment | null,
  primaryUseCase: null as FeedbackUseCase | null,
  usedFeatures: [] as FeedbackFeature[],
  scores: DEFAULT_SCORES,
  willingnessToPay: null as FeedbackWillingnessToPay | null,
  likelyShareChannel: null as FeedbackShareChannel | null,
  mostUseful: '',
  biggestBlocker: '',
  desiredFeature: '',
  testimonial: '',
  consentToQuote: false,
};

export function FeedbackCreditForm({ onRewardClaimed }: Props) {
  const [form, setForm] = useState(DEFAULT_FORM);
  const [status, setStatus] = useState<FeedbackRewardStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchFeedbackRewardStatus()
      .then((next) => {
        if (!alive) return;
        setStatus(next);
        if (next.submitted) setExpanded(false);
      })
      .catch((e) => {
        if (alive) setMessage((e as Error).message);
      })
      .finally(() => {
        if (alive) setLoadingStatus(false);
      });
    return () => { alive = false; };
  }, []);

  const completion = useMemo(() => {
    let done = 0;
    const total = 9;
    if (form.segment) done += 1;
    if (form.primaryUseCase) done += 1;
    if (form.usedFeatures.length > 0) done += 1;
    if (SCORE_FIELDS.every((f) => form.scores[f.key] >= (f.key === 'nps' ? 0 : 1))) done += 1;
    if (form.willingnessToPay) done += 1;
    if (form.likelyShareChannel) done += 1;
    if (form.mostUseful.trim().length >= 8) done += 1;
    if (form.biggestBlocker.trim().length >= 8) done += 1;
    if (form.desiredFeature.trim().length >= 4) done += 1;
    return Math.round((done / total) * 100);
  }, [form]);

  const claimed = status?.submitted;
  const foldLabel = claimed ? '已領' : expanded ? '收合' : '填寫';

  const setScore = (key: ScoreKey, value: number) => {
    setForm((prev) => ({
      ...prev,
      scores: { ...prev.scores, [key]: value },
    }));
  };

  const toggleFeature = (value: FeedbackFeature) => {
    setForm((prev) => ({
      ...prev,
      usedFeatures: prev.usedFeatures.includes(value)
        ? prev.usedFeatures.filter((item) => item !== value)
        : [...prev.usedFeatures, value],
    }));
  };

  const validate = () => {
    if (!form.segment || !form.primaryUseCase) return '請先選擇你的使用身份與主要使用情境。';
    if (form.usedFeatures.length === 0) return '請至少選一個你試過的功能。';
    const missingScore = SCORE_FIELDS.find((field) => (
      form.scores[field.key] < (field.key === 'nps' ? 0 : 1)
    ));
    if (missingScore) return `請完成評分：「${missingScore.label}」`;
    if (!form.willingnessToPay) return '請選擇你的付費意願區間。';
    if (!form.likelyShareChannel) return '請選擇你最可能分享 Mirror 的地方。';
    if (form.mostUseful.trim().length < 8) return '請用一句話說明最有用的地方。';
    if (form.biggestBlocker.trim().length < 8) return '請描述目前最大的阻礙或誤會。';
    if (form.desiredFeature.trim().length < 4) return '請寫下一個你最希望我們補上的功能。';
    return null;
  };

  const handleSubmit = async () => {
    const validation = validate();
    if (validation) {
      setMessage(validation);
      return;
    }
    if (
      !form.segment
      || !form.primaryUseCase
      || !form.willingnessToPay
      || !form.likelyShareChannel
    ) return;

    setSubmitting(true);
    setMessage(null);
    try {
      const result = await submitFeedbackSurvey({
        segment: form.segment,
        primaryUseCase: form.primaryUseCase,
        usedFeatures: form.usedFeatures,
        scores: form.scores,
        willingnessToPay: form.willingnessToPay,
        likelyShareChannel: form.likelyShareChannel,
        mostUseful: form.mostUseful,
        biggestBlocker: form.biggestBlocker,
        desiredFeature: form.desiredFeature,
        testimonial: form.testimonial,
        consentToQuote: form.consentToQuote,
        locale: i18n.language,
        appVersion: Constants.expoConfig?.version,
      });
      setStatus({
        submitted: true,
        submittedAt: new Date().toISOString(),
        creditsAwarded: result.alreadySubmitted ? 500 : result.creditsAwarded,
      });
      setExpanded(false);
      setMessage(result.alreadySubmitted
        ? '你已經提交過表單，500 credits 已領取過。'
        : `已送出，${result.creditsAwarded} credits 已加入你的帳戶。`);
      if (result.creditsAwarded > 0) onRewardClaimed?.(result);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <PixelText variant="caption" style={styles.kicker}>USER FEEDBACK · 500 CREDITS</PixelText>
          <PixelText variant="caption" style={styles.title}>三到五分鐘產品回饋表</PixelText>
        </View>
        {loadingStatus ? (
          <ActivityIndicator color={M.accent} />
        ) : (
          <Pressable
            onPress={() => {
              if (!claimed) setExpanded((v) => !v);
            }}
            disabled={claimed}
            style={[styles.foldBtn, !expanded && !claimed && styles.foldBtnAccent, claimed && styles.foldBtnDone]}
          >
            <PixelText
              variant="caption"
              style={[styles.foldBtnText, !expanded && !claimed && styles.foldBtnTextAccent, claimed && styles.foldBtnTextDone]}
            >
              {foldLabel}
            </PixelText>
          </Pressable>
        )}
      </View>

      {!expanded && !claimed && (
        <View style={styles.compactRow}>
          <PixelText variant="caption" style={styles.compactText}>3-5 分鐘</PixelText>
          <View style={styles.dot} />
          <PixelText variant="caption" style={styles.compactText}>一次填寫</PixelText>
          <View style={styles.dot} />
          <PixelText variant="caption" style={styles.compactReward}>+500 credits</PixelText>
        </View>
      )}

      {expanded && !claimed && (
        <PixelText variant="caption" style={styles.bodyText}>
          這份表單會幫我們整理比賽需要的 GTM、traction、付費意願與使用者痛點證據。每個帳號完成一次可領 500 credits。
        </PixelText>
      )}

      {claimed && (
        <View style={styles.claimedBox}>
          <PixelText variant="caption" style={styles.claimedText}>
            已完成回饋 · 已領取 {status?.creditsAwarded || 500} credits
          </PixelText>
        </View>
      )}

      {!claimed && expanded && (
        <View style={styles.form}>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${completion}%` }]} />
          </View>
          <PixelText variant="caption" style={styles.progressText}>完成度 {completion}%</PixelText>

          {renderSingleChoice('你目前最接近哪一種使用者？', SEGMENT_OPTIONS, form.segment, (value) => {
            setForm((prev) => ({ ...prev, segment: value }));
          })}

          {renderSingleChoice('你最主要想用 Mirror 解決什麼？', USE_CASE_OPTIONS, form.primaryUseCase, (value) => {
            setForm((prev) => ({ ...prev, primaryUseCase: value }));
          })}

          <View style={styles.block}>
            <PixelText variant="caption" style={styles.question}>你實際試過哪些功能？</PixelText>
            <View style={styles.chipGrid}>
              {FEATURE_OPTIONS.map((option) => {
                const active = form.usedFeatures.includes(option.value);
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => toggleFeature(option.value)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <PixelText variant="caption" style={[styles.chipText, active && styles.chipTextActive]}>
                      {option.label}
                    </PixelText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.block}>
            <PixelText variant="caption" style={styles.question}>核心評分</PixelText>
            {SCORE_FIELDS.map((field) => renderScoreField(field, form.scores[field.key], (value) => setScore(field.key, value)))}
          </View>

          {renderSingleChoice('你每月願意為 Mirror 付多少？（USD・美金）', WTP_OPTIONS, form.willingnessToPay, (value) => {
            setForm((prev) => ({ ...prev, willingnessToPay: value }));
          })}

          {renderSingleChoice('如果要分享，你最可能分享在哪裡？', SHARE_OPTIONS, form.likelyShareChannel, (value) => {
            setForm((prev) => ({ ...prev, likelyShareChannel: value }));
          })}

          {renderTextArea(
            '哪個瞬間讓你覺得 Mirror 最有用？',
            '例：它把我的中文回答變成可以直接練的英文稿，而且建議有指出語氣問題。',
            form.mostUseful,
            (value) => setForm((prev) => ({ ...prev, mostUseful: value })),
          )}

          {renderTextArea(
            '目前最大阻礙、等待、誤會或不順是什麼？',
            '例：我不確定它是不是還在生成，所以會一直按其他按鈕。',
            form.biggestBlocker,
            (value) => setForm((prev) => ({ ...prev, biggestBlocker: value })),
          )}

          {renderTextArea(
            '如果只能補一個功能，你最想要什麼？',
            '例：練完開場稿後自動接三題追問，最後整理成報告。',
            form.desiredFeature,
            (value) => setForm((prev) => ({ ...prev, desiredFeature: value })),
          )}

          {renderTextArea(
            '可公開引用的一句話（選填）',
            '例：Mirror 讓我第一次聽見自己面試回答可以變得更清楚。',
            form.testimonial,
            (value) => setForm((prev) => ({ ...prev, testimonial: value })),
          )}

          <Pressable
            onPress={() => setForm((prev) => ({ ...prev, consentToQuote: !prev.consentToQuote }))}
            style={styles.checkRow}
          >
            <View style={[styles.checkbox, form.consentToQuote && styles.checkboxOn]}>
              <PixelText variant="caption" style={styles.checkboxMark}>{form.consentToQuote ? '✓' : ''}</PixelText>
            </View>
            <PixelText variant="caption" style={styles.checkText}>
              我同意 Mirror 在匿名情況下引用我的回饋於比賽報告或 Demo Day。
            </PixelText>
          </Pressable>

          <Pressable
            onPress={handleSubmit}
            disabled={submitting}
            style={[styles.submitBtn, submitting && styles.disabled]}
          >
            <PixelText variant="caption" style={styles.submitText}>
              {submitting ? '送出中…' : '送出並領取 500 credits'}
            </PixelText>
          </Pressable>
        </View>
      )}

      {message && (
        <PixelText variant="caption" style={[styles.message, claimed && styles.messageOk]}>
          {message}
        </PixelText>
      )}
    </View>
  );
}

function renderSingleChoice<T extends string>(
  title: string,
  options: Option<T>[],
  selected: T | null,
  onSelect: (value: T) => void,
) {
  return (
    <View style={styles.block}>
      <PixelText variant="caption" style={styles.question}>{title}</PixelText>
      <View style={styles.chipGrid}>
        {options.map((option) => {
          const active = selected === option.value;
          return (
            <Pressable
              key={option.value}
              onPress={() => onSelect(option.value)}
              style={[styles.chip, active && styles.chipActive]}
            >
              <PixelText variant="caption" style={[styles.chipText, active && styles.chipTextActive]}>
                {option.label}
              </PixelText>
              {option.hint && (
                <PixelText variant="caption" style={[styles.chipHint, active && styles.chipTextActive]}>
                  {option.hint}
                </PixelText>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function renderScoreField(
  field: { key: ScoreKey; label: string; low: string; high: string; max: number },
  value: number,
  onSelect: (value: number) => void,
) {
  return (
    <View key={field.key} style={styles.scoreBlock}>
      <PixelText variant="caption" style={styles.scoreLabel}>{field.label}</PixelText>
      <View style={styles.scoreRow}>
        {Array.from({ length: field.max + 1 }, (_, i) => i)
          .filter((n) => field.max === 10 || n > 0)
          .map((n) => {
            const active = value === n;
            return (
              <Pressable
                key={n}
                onPress={() => onSelect(n)}
                style={[styles.scoreChip, active && styles.scoreChipActive]}
              >
                <PixelText variant="caption" style={[styles.scoreChipText, active && styles.scoreChipTextActive]}>
                  {n}
                </PixelText>
              </Pressable>
            );
          })}
      </View>
      <View style={styles.scaleRow}>
        <PixelText variant="caption" style={styles.scaleText}>{field.low}</PixelText>
        <PixelText variant="caption" style={styles.scaleText}>{field.high}</PixelText>
      </View>
    </View>
  );
}

function renderTextArea(
  title: string,
  placeholder: string,
  value: string,
  onChangeText: (value: string) => void,
) {
  return (
    <View style={styles.block}>
      <PixelText variant="caption" style={styles.question}>{title}</PixelText>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={M.inkHalf}
        multiline
        textAlignVertical="top"
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  kicker: {
    color: M.accent,
    fontSize: 10,
    letterSpacing: 2,
  },
  title: {
    color: M.ink,
    fontSize: 12,
    letterSpacing: 1,
    marginTop: 3,
  },
  foldBtn: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  foldBtnAccent: {
    borderColor: M.accent,
    backgroundColor: M.accent,
  },
  foldBtnDone: {
    borderColor: '#2B8A3E',
    backgroundColor: '#EBF7ED',
  },
  foldBtnText: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
  },
  foldBtnTextAccent: {
    color: M.paper,
  },
  foldBtnTextDone: {
    color: '#2B8A3E',
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  compactText: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 1,
  },
  compactReward: {
    color: M.accent,
    fontSize: 10,
    letterSpacing: 1,
  },
  dot: {
    width: 4,
    height: 4,
    backgroundColor: M.inkHalf,
  },
  bodyText: {
    color: M.inkHalf,
    fontSize: 11,
    lineHeight: 17,
  },
  claimedBox: {
    borderWidth: BORDER,
    borderColor: '#2B8A3E',
    backgroundColor: '#EBF7ED',
    padding: 10,
  },
  claimedText: {
    color: '#2B8A3E',
    fontSize: 11,
    letterSpacing: 1,
  },
  form: {
    gap: 14,
  },
  progressTrack: {
    height: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: M.accent,
  },
  progressText: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 1,
    marginTop: -8,
  },
  block: {
    gap: 8,
  },
  question: {
    color: M.ink,
    fontSize: 12,
    letterSpacing: 1,
    lineHeight: 18,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderWidth: BORDER,
    borderColor: M.inkHalf,
    backgroundColor: M.bg,
    paddingHorizontal: 10,
    paddingVertical: 9,
    maxWidth: '100%',
  },
  chipActive: {
    borderColor: M.accent,
    backgroundColor: '#FFF7F2',
  },
  chipText: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
    lineHeight: 15,
  },
  chipTextActive: {
    color: M.accent,
  },
  chipHint: {
    color: M.inkHalf,
    fontSize: 9,
    marginTop: 3,
  },
  scoreBlock: {
    gap: 6,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1A22',
  },
  scoreLabel: {
    color: M.ink,
    fontSize: 11,
    lineHeight: 17,
  },
  scoreRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  scoreChip: {
    width: 28,
    height: 28,
    borderWidth: BORDER,
    borderColor: M.inkHalf,
    backgroundColor: M.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreChipActive: {
    borderColor: M.accent,
    backgroundColor: M.accent,
  },
  scoreChipText: {
    color: M.ink,
    fontSize: 10,
  },
  scoreChipTextActive: {
    color: M.paper,
  },
  scaleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  scaleText: {
    color: M.inkHalf,
    fontSize: 9,
  },
  input: {
    minHeight: 92,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    paddingHorizontal: 10,
    paddingVertical: 10,
    color: M.ink,
    fontSize: 14,
    lineHeight: 20,
  },
  checkRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: {
    backgroundColor: M.accent,
    borderColor: M.accent,
  },
  checkboxMark: {
    color: M.paper,
    fontSize: 12,
    lineHeight: 16,
  },
  checkText: {
    flex: 1,
    color: M.ink,
    fontSize: 11,
    lineHeight: 17,
  },
  submitBtn: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.ink,
    paddingVertical: 13,
    alignItems: 'center',
  },
  submitText: {
    color: M.paper,
    fontSize: 12,
    letterSpacing: 1,
  },
  disabled: {
    opacity: 0.5,
  },
  message: {
    color: '#900',
    fontSize: 11,
    lineHeight: 16,
  },
  messageOk: {
    color: '#2B8A3E',
  },
});
