/**
 * Interview setup modal — opens when the user enters the 面試 scenario
 * for the first time, or via the "✎ 編輯目標" affordance on the profile chip.
 *
 * Two modes:
 *   - CHIP   : pick a subtype + type a label. 0 credits, instant save.
 *   - NL     : type free-form goal → Gemini Flash parses (4 credits) → preview
 *              → save. Captures more nuance (audience signals, level, domain).
 */

import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { InferenceProgress } from '@/components/ui/InferenceProgress';
import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import {
  fetchInterviewProfile,
  parseInterviewInput,
  parseResume,
  upsertInterviewProfile,
  getSubtypeMeta,
  type InterviewSubtype,
  type ParsedProfile,
  type InterviewProfile,
  type SupportedReplyLocale,
} from '@/lib/interview';

type Mode = 'chip' | 'nl';
// v3 (2026-04-26) — collapsed to 4 TA-driven categories. Setup screen
// rewrite (Day 3 of sprint) will give each one its own visual treatment.
const SUBTYPES: InterviewSubtype[] = [
  'hs-admission', 'undergrad-grad', 'tech-job', 'cross-lingual',
];

export default function InterviewSetupScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const params = useLocalSearchParams<{ initialMode?: string }>();
  const scrollRef = useRef<ScrollView>(null);
  const locale: SupportedReplyLocale = i18n.language.startsWith('ja')
    ? 'ja'
    : i18n.language.startsWith('en')
    ? 'en'
    : 'zh-TW';

  // Safe modal dismiss — router.back() throws if there's no history
  // (e.g. cold-loaded modal via deep link or after a hot reload).
  const closeModal = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  const [mode, setMode] = useState<Mode>(params.initialMode === 'chip' ? 'chip' : 'nl');
  const [existing, setExisting] = useState<InterviewProfile | null>(null);

  // Chip mode state
  const [chipSubtype, setChipSubtype] = useState<InterviewSubtype>('tech-job');
  const [chipLabel, setChipLabel] = useState('');

  // NL mode state
  const [nlInput, setNlInput] = useState('');
  const [parsed, setParsed] = useState<ParsedProfile | null>(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);

  // v3 (Day 3) — practice language picker. null = inherit UI lang at session
  // start; explicit value = decoupled from UI (cross-lingual practice).
  const [practiceLang, setPracticeLang] = useState<SupportedReplyLocale | null>(null);

  const [advancedExpanded, setAdvancedExpanded] = useState(true);

  // Background section state
  const [resumeText, setResumeText] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState('');
  const [qualifications, setQualifications] = useState('');
  const [parsingResume, setParsingResume] = useState(false);

  const [error, setError] = useState<string | null>(null);

  // Effective subtype = NL parsed > chip selection. Used to drive cross-lingual
  // hint visibility on the practice-lang picker.
  const effectiveSubtype: InterviewSubtype = mode === 'nl' && parsed ? parsed.subtype : chipSubtype;
  const isCrossLingual = effectiveSubtype === 'cross-lingual';

  // Pre-fill from existing profile
  useEffect(() => {
    fetchInterviewProfile()
      .then((p) => {
        if (!p) return;
        setExisting(p);
        // v3: legacy subtypes default to tech-job in the UI (chip can't render
        // them anyway since SUBTYPES list dropped them).
        setChipSubtype(p.subtype === 'legacy' ? 'tech-job' : p.subtype);
        setChipLabel(p.label);
        if (p.raw_input) setNlInput(p.raw_input);
        if (p.resume_summary) setResumeText(p.resume_summary);
        if (Array.isArray(p.target_skills)) setSkills(p.target_skills);
        if (p.target_qualifications) setQualifications(p.target_qualifications);
        if (p.practice_lang) setPracticeLang(p.practice_lang);
        // Auto-expand advanced section if user already filled it before
        if (p.resume_summary || p.target_skills?.length || p.target_qualifications) {
          setAdvancedExpanded(true);
        }
      })
      .catch(() => { /* ignore — first-time user */ });
  }, []);

  const addSkill = () => {
    const s = skillInput.trim();
    if (!s) return;
    if (skills.includes(s)) { setSkillInput(''); return; }
    if (skills.length >= 12) return;
    setSkills([...skills, s]);
    setSkillInput('');
  };
  const removeSkill = (s: string) => setSkills(skills.filter((x) => x !== s));

  const scrollToAdvancedFields = () => {
    const delay = Platform.OS === 'ios' ? 280 : 140;
    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, delay);
  };

  const handleParseResume = async () => {
    setError(null);
    const trimmed = resumeText.trim();
    // Client-side guard: a bare URL is the #1 misuse (user expects us to
    // scrape LinkedIn — we can't, see backend route comment). Catch it here
    // so we don't even spend the credit before backend rejects.
    if (/^https?:\/\/\S+$/i.test(trimmed)) {
      setError(t('interview.resumeErrorUrl'));
      return;
    }
    if (trimmed.length < 100) {
      setError(t('interview.resumeErrorTooShort'));
      return;
    }
    setParsingResume(true);
    try {
      const { data } = await parseResume(trimmed, locale);
      setResumeText(data.resume_summary);
      setSkills(data.target_skills.slice(0, 12));
      setQualifications(data.target_qualifications);
    } catch (e) {
      // Backend may return error: 'URL_NOT_SUPPORTED' / 'INSUFFICIENT_INPUT'
      // / 'INSUFFICIENT_TEXT'. Map them to friendly messages.
      const msg = (e as Error).message;
      if (msg.includes('URL_NOT_SUPPORTED')) setError(t('interview.resumeErrorUrl'));
      else if (msg.includes('INSUFFICIENT_INPUT') || msg.includes('TOO_SHORT')) setError(t('interview.resumeErrorTooShort'));
      else setError(msg);
    } finally {
      setParsingResume(false);
    }
  };

  const handleParse = async () => {
    setError(null);
    setParsing(true);
    try {
      const { data } = await parseInterviewInput(nlInput.trim());
      setParsed(data);
    } catch (e) {
      const msg = (e as Error).message;
      // Backend returns 502 + body { error: 'PARSE_FAILED', refunded: true }
      // when Gemini fails after exhausting retries. Show a clear, actionable
      // message instead of leaking the raw HTTP error string.
      if (msg.includes('PARSE_FAILED')) {
        setError(t('interview.parseErrorRetry'));
      } else if (msg.includes('Network request failed') || msg.includes('Failed to fetch')) {
        setError(t('interview.parseErrorNetwork'));
      } else {
        setError(msg);
      }
    } finally {
      setParsing(false);
    }
  };

  const handleSave = async () => {
    setError(null);
    setSaving(true);
    try {
      // v4.3 (2026-04-27): three save paths now —
      //   (1) NL mode + fresh parse → use parsed fields
      //   (2) NL mode + no parse but existing profile → reuse existing fields
      //       (user is just editing practice_lang / resume / skills)
      //   (3) Chip mode → use chip fields
      const base = mode === 'nl' && parsed
        ? {
            id: existing?.id,
            subtype: parsed.subtype,
            label: parsed.label,
            target_org: parsed.target_org,
            target_role: parsed.target_role,
            target_level: parsed.target_level,
            target_domain: parsed.target_domain,
            signals: parsed.signals,
            raw_input: parsed.raw_input,
          }
        : mode === 'nl' && existing
        ? {
            id: existing.id,
            subtype: existing.subtype,
            label: existing.label,
            target_org: existing.target_org ?? null,
            target_role: existing.target_role ?? null,
            target_level: existing.target_level ?? null,
            target_domain: existing.target_domain ?? null,
            signals: existing.signals ?? [],
            raw_input: existing.raw_input ?? null,
          }
        : {
            id: existing?.id,
            subtype: chipSubtype,
            label: chipLabel.trim() || getSubtypeMeta(chipSubtype, t).label,
          };
      const payload = {
        ...base,
        resume_summary: resumeText.trim() || null,
        target_skills: skills.length ? skills : null,
        target_qualifications: qualifications.trim() || null,
        practice_lang: practiceLang,
      };
      await upsertInterviewProfile(payload);
      closeModal();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // v4.3 (2026-04-27): when editing an EXISTING profile, allow save even
  // without a fresh parse — secondary fields (practice_lang, resume,
  // skills, qualifications) are independently editable. The parsed bundle
  // (subtype/label/etc) just falls back to the existing values. Previously
  // `parsed !== null` blocked the save button entirely if the user only
  // wanted to change practice_lang on an existing target.
  const canSave =
    (mode === 'chip' && chipSubtype) ||
    (mode === 'nl' && (parsed !== null || existing !== null));

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView
        style={styles.keyboardAvoider}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.header}>
          <Pressable onPress={() => closeModal()} style={styles.headerBtn} hitSlop={10}>
            <PixelText variant="title" style={styles.headerBtnText}>×</PixelText>
          </Pressable>
          <PixelText variant="title" style={styles.headerTitle}>
            {t('interview.setupTitle')}
          </PixelText>
          <View style={{ width: 28 }} />
        </View>

        {/* Mode tabs */}
        <View style={styles.tabs}>
          {(['nl', 'chip'] as Mode[]).map((m) => (
            <Pressable
              key={m}
              onPress={() => { setMode(m); setError(null); }}
              style={[styles.tab, mode === m && styles.tabActive]}
            >
              <PixelText variant="caption" style={[styles.tabText, mode === m && styles.tabTextActive]}>
                {m === 'nl' ? t('interview.tabNL') : t('interview.tabChip')}
              </PixelText>
            </Pressable>
          ))}
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={styles.body}
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        >
        {/* Error banner pinned at the TOP so users see failures immediately
            after tapping a parse / save button — old position was at the
            bottom of a long ScrollView and got missed (2026-04-27 incident). */}
        {error && (
          <View style={[styles.errorBox, styles.errorBoxTop]}>
            <PixelText variant="caption" style={styles.errorText}>⚠ {error}</PixelText>
          </View>
        )}

        {mode === 'nl' && (
          <>
            <PixelText variant="caption" style={styles.label}>
              {t('interview.nlLabel')}
            </PixelText>
            <PixelText variant="caption" style={styles.helperText}>
              {t('interview.nlHint')}
            </PixelText>
            <TextInput
              value={nlInput}
              onChangeText={setNlInput}
              placeholder={t('interview.nlPlaceholder')}
              placeholderTextColor={M.inkHalf}
              multiline
              style={styles.textarea}
              maxLength={600}
            />

            <Pressable
              onPress={handleParse}
              disabled={parsing || nlInput.trim().length < 3}
              style={[styles.primaryBtn, (parsing || nlInput.trim().length < 3) && styles.btnDisabled]}
            >
              {parsing
                ? <ActivityIndicator color={M.paper} />
                : <PixelText variant="caption" style={styles.primaryBtnText}>{t('interview.parseBtn')}</PixelText>}
            </Pressable>
            {parsing && (
              <InferenceProgress
                stages={[
                  t('interview.parseProgress_send'),
                  t('interview.parseProgress_think'),
                  t('interview.parseProgress_finalize'),
                ]}
              />
            )}

            {parsed && (
              <View style={styles.previewCard}>
                <PixelText variant="caption" style={styles.previewKicker}>
                  {t('interview.previewKicker')}
                </PixelText>
                <PreviewRow label={t('interview.previewTrack')} value={getSubtypeMeta(parsed.subtype, t).label} />
                <PreviewRow label={t('interview.previewLabel')} value={parsed.label} />
                {parsed.target_org && <PreviewRow label={t('interview.previewOrg')} value={parsed.target_org} />}
                {parsed.target_role && <PreviewRow label={t('interview.previewRole')} value={parsed.target_role} />}
                {parsed.target_level && <PreviewRow label={t('interview.previewLevel')} value={parsed.target_level} />}
                {parsed.target_domain && <PreviewRow label={t('interview.previewDomain')} value={parsed.target_domain} />}
                <View style={styles.divider} />
                <PixelText variant="caption" style={styles.previewKicker}>
                  {t('interview.coachBiasTitle')}
                </PixelText>
                <View style={styles.signalsWrap}>
                  {parsed.signals.map((s) => (
                    <View key={s} style={styles.signalChip}>
                      <PixelText variant="caption" style={styles.signalChipText}>{s}</PixelText>
                    </View>
                  ))}
                </View>
                <View style={styles.divider} />
                <PreviewRow label={t('interview.previewFramework')} value={getSubtypeMeta(parsed.subtype, t).framework} />
              </View>
            )}
          </>
        )}

        {mode === 'chip' && (
          <>
            <PixelText variant="caption" style={styles.label}>
              {t('interview.chipLabel')}
            </PixelText>
            <View style={styles.chipGrid}>
              {SUBTYPES.map((s) => {
                const meta = getSubtypeMeta(s, t);
                const active = s === chipSubtype;
                return (
                  <Pressable
                    key={s}
                    onPress={() => setChipSubtype(s)}
                    style={[styles.subtypeChip, active && styles.subtypeChipActive]}
                  >
                    <PixelText variant="caption" style={[styles.subtypeChipText, active && styles.subtypeChipTextActive]}>
                      {meta.label}
                    </PixelText>
                    <PixelText variant="caption" style={[styles.subtypeChipFw, active && styles.subtypeChipFwActive]}>
                      {meta.framework}
                    </PixelText>
                  </Pressable>
                );
              })}
            </View>

            <PixelText variant="caption" style={[styles.label, { marginTop: 18 }]}>
              {t('interview.chipNameLabel')}
            </PixelText>
            <TextInput
              value={chipLabel}
              onChangeText={setChipLabel}
              placeholder={`${t('interview.chipNamePlaceholderPrefix')}${getSubtypeMeta(chipSubtype, t).label}`}
              placeholderTextColor={M.inkHalf}
              style={styles.textInput}
              maxLength={40}
            />
          </>
        )}

        {/* v3 — Practice language picker (Stage 0 setup, decoupled from UI lang) */}
        <View style={styles.langSection}>
          <PixelText variant="caption" style={styles.label}>
            {t('interview.practiceLangLabel')}
          </PixelText>
          <PixelText variant="caption" style={styles.helperText}>
            {t('interview.practiceLangHint')}
          </PixelText>
          <View style={styles.langChipRow}>
            {([
              { val: null,    key: 'practiceLangAuto' },
              { val: 'zh-TW' as const, key: 'practiceLangZh' },
              { val: 'en' as const,    key: 'practiceLangEn' },
              { val: 'ja' as const,    key: 'practiceLangJa' },
            ]).map(({ val, key }) => {
              const active = practiceLang === val;
              return (
                <Pressable
                  key={key}
                  onPress={() => setPracticeLang(val)}
                  style={[styles.langChip, active && styles.langChipActive]}
                >
                  <PixelText variant="caption" style={[styles.langChipText, active && styles.langChipTextActive]}>
                    {t(`interview.${key}`)}
                  </PixelText>
                </Pressable>
              );
            })}
          </View>
          {isCrossLingual && (
            <PixelText variant="caption" style={styles.crossLingualHint}>
              {t('interview.practiceLangCrossLingualHint')}
            </PixelText>
          )}
        </View>

        <View style={styles.advancedToggle}>
          <PixelText variant="caption" style={styles.advancedToggleText}>
            {t('interview.advancedSection')}
          </PixelText>
          <PixelText variant="caption" style={styles.advancedToggleSub}>
            {t('interview.advancedSectionDescription')}
          </PixelText>
        </View>

        {advancedExpanded && (
        <View style={styles.bgSection}>
          <PixelText variant="caption" style={styles.label}>
            {t('interview.resumeSection')}
          </PixelText>
          <PixelText variant="caption" style={styles.helperText}>
            {t('interview.resumeHint')}
          </PixelText>
          <TextInput
            value={resumeText}
            onChangeText={setResumeText}
            placeholder={t('interview.resumePlaceholder')}
            placeholderTextColor={M.inkHalf}
            multiline
            style={[styles.textarea, { minHeight: 90 }]}
            maxLength={4000}
          />
          <Pressable
            onPress={handleParseResume}
            disabled={parsingResume || resumeText.trim().length < 30}
            style={[styles.smartParseBtn, (parsingResume || resumeText.trim().length < 30) && styles.btnDisabled]}
          >
            {parsingResume
              ? <ActivityIndicator color={M.ink} />
              : <PixelText variant="caption" style={styles.smartParseBtnText}>
                  {t('interview.resumeParseBtn')}
                </PixelText>}
          </Pressable>
          {parsingResume && (
            <InferenceProgress
              estimatedSeconds={45}
              stages={[
                t('interview.resumeProgress_send'),
                t('interview.resumeProgress_read'),
                t('interview.resumeProgress_extract'),
              ]}
            />
          )}

          <PixelText variant="caption" style={[styles.label, { marginTop: 18 }]}>
            {t('interview.skillsLabel')}
          </PixelText>
          <PixelText variant="caption" style={styles.helperText}>
            {t('interview.skillsHint')}
          </PixelText>
          <View style={styles.skillRow}>
            <TextInput
              value={skillInput}
              onChangeText={setSkillInput}
              onSubmitEditing={addSkill}
              onFocus={scrollToAdvancedFields}
              placeholder={t('interview.skillsPlaceholder')}
              placeholderTextColor={M.inkHalf}
              style={[styles.textInput, { flex: 1 }]}
              maxLength={32}
              returnKeyType="done"
            />
            <Pressable
              onPress={addSkill}
              disabled={!skillInput.trim() || skills.length >= 12}
              style={[styles.skillAddBtn, (!skillInput.trim() || skills.length >= 12) && styles.btnDisabled]}
            >
              <PixelText variant="caption" style={styles.skillAddBtnText}>
                {t('interview.skillsAdd')}
              </PixelText>
            </Pressable>
          </View>
          {skills.length > 0 && (
            <View style={styles.skillsWrap}>
              {skills.map((s) => (
                <Pressable key={s} onPress={() => removeSkill(s)} style={styles.skillChip}>
                  <PixelText variant="caption" style={styles.skillChipText}>{s} ×</PixelText>
                </Pressable>
              ))}
            </View>
          )}

          <PixelText variant="caption" style={[styles.label, { marginTop: 18 }]}>
            {t('interview.qualificationsLabel')}
          </PixelText>
          <TextInput
            value={qualifications}
            onChangeText={setQualifications}
            onFocus={scrollToAdvancedFields}
            placeholder={t('interview.qualificationsPlaceholder')}
            placeholderTextColor={M.inkHalf}
            multiline
            textAlignVertical="top"
            style={[styles.textInput, styles.qualificationsInput]}
            maxLength={500}
            returnKeyType="done"
          />
        </View>
        )}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            onPress={handleSave}
            disabled={!canSave || saving}
            style={[styles.saveBtn, (!canSave || saving) && styles.btnDisabled]}
          >
            {saving
              ? <ActivityIndicator color={M.paper} />
              : <PixelText variant="caption" style={styles.saveBtnText}>
                  {existing ? t('interview.update') : t('interview.save')}
                </PixelText>}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.previewRow}>
      <PixelText variant="caption" style={styles.previewLabel}>{label}</PixelText>
      <PixelText variant="caption" style={styles.previewValue}>{value}</PixelText>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  keyboardAvoider: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
  },
  headerBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  headerBtnText: { color: M.ink, fontSize: 18 },
  headerTitle: { color: M.ink, letterSpacing: 2, fontSize: 14 },
  tabs: { flexDirection: 'row', borderBottomWidth: BORDER, borderBottomColor: M.ink },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: M.bg },
  tabActive: { backgroundColor: M.paper },
  tabText: { color: M.inkHalf, fontSize: 11, letterSpacing: 1 },
  tabTextActive: { color: M.ink },

  scroll: { flex: 1 },
  body: { padding: 16, paddingBottom: 88 },
  label: { color: M.ink, letterSpacing: 2, fontSize: 11, marginBottom: 6 },
  helperText: { color: M.inkHalf, fontSize: 11, lineHeight: 15, marginBottom: 10 },

  textarea: {
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
    minHeight: 110, padding: 10, fontSize: 13, color: M.ink, textAlignVertical: 'top',
  },
  textInput: {
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
    padding: 10, fontSize: 13, color: M.ink,
  },
  qualificationsInput: { minHeight: 74, lineHeight: 19 },

  primaryBtn: {
    marginTop: 12,
    paddingVertical: 12,
    backgroundColor: M.ink,
    alignItems: 'center',
  },
  primaryBtnText: { color: M.paper, letterSpacing: 2, fontSize: 12 },
  btnDisabled: { opacity: 0.4 },

  previewCard: {
    marginTop: 16, padding: 12,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: '#FFF7F2',
  },
  previewKicker: { color: M.accent, letterSpacing: 2, fontSize: 11, marginBottom: 8 },
  previewRow: { flexDirection: 'row', marginBottom: 4 },
  previewLabel: { color: M.inkHalf, fontSize: 11, width: 80 },
  previewValue: { color: M.ink, fontSize: 12, flex: 1 },
  divider: { height: BORDER, backgroundColor: M.inkHalf, opacity: 0.3, marginVertical: 10 },

  signalsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  signalChip: {
    paddingHorizontal: 8, paddingVertical: 4,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
  },
  signalChipText: { color: M.ink, fontSize: 10 },

  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  subtypeChip: {
    paddingHorizontal: 12, paddingVertical: 10,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
    minWidth: 130, gap: 2,
  },
  subtypeChipActive: { backgroundColor: M.ink },
  subtypeChipText: { color: M.ink, letterSpacing: 1, fontSize: 12 },
  subtypeChipTextActive: { color: M.paper },
  subtypeChipFw: { color: M.inkHalf, fontSize: 9 },
  subtypeChipFwActive: { color: M.paper, opacity: 0.7 },

  // v3 — Practice language picker section
  langSection: {
    marginTop: 22, paddingTop: 16,
    borderTopWidth: BORDER, borderTopColor: M.inkHalf, borderStyle: 'dashed',
  },
  langChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  langChip: {
    paddingHorizontal: 10, paddingVertical: 8,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
  },
  langChipActive: { backgroundColor: M.ink },
  langChipText: { color: M.ink, fontSize: 11, letterSpacing: 1 },
  langChipTextActive: { color: M.paper },
  crossLingualHint: {
    marginTop: 10, padding: 8,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: '#FFF7F2',
    color: M.accent, fontSize: 11, lineHeight: 15,
  },
  // v3 — Advanced (collapsible) section toggle
  advancedToggle: {
    marginTop: 22, padding: 12,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
  },
  advancedToggleText: { color: M.ink, fontSize: 12, letterSpacing: 1, marginBottom: 4 },
  advancedToggleSub: { color: M.inkHalf, fontSize: 10, lineHeight: 14 },
  bgSection: {
    marginTop: 12, paddingTop: 16,
    borderTopWidth: BORDER, borderTopColor: M.inkHalf, borderStyle: 'dashed',
  },
  smartParseBtn: {
    marginTop: 8, paddingVertical: 10,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
    alignItems: 'center',
  },
  smartParseBtnText: { color: M.ink, letterSpacing: 1, fontSize: 11 },

  skillRow: { flexDirection: 'row', gap: 6, alignItems: 'stretch' },
  skillAddBtn: {
    paddingHorizontal: 14, justifyContent: 'center',
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.ink,
  },
  skillAddBtnText: { color: M.paper, fontSize: 11, letterSpacing: 1 },
  skillsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  skillChip: {
    paddingHorizontal: 8, paddingVertical: 4,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: '#FFF7F2',
  },
  skillChipText: { color: M.accent, fontSize: 11 },

  errorBox: {
    marginTop: 14, padding: 10,
    borderWidth: BORDER, borderColor: '#C00', backgroundColor: '#FEE',
  },
  errorBoxTop: { marginTop: 0, marginBottom: 14 },
  errorText: { color: '#900', fontSize: 11, lineHeight: 16 },

  footer: {
    padding: 14,
    borderTopWidth: BORDER, borderTopColor: M.ink, backgroundColor: M.bg,
  },
  saveBtn: {
    paddingVertical: 14, backgroundColor: M.accent, alignItems: 'center',
  },
  saveBtnText: { color: M.paper, letterSpacing: 2, fontSize: 13 },
});
