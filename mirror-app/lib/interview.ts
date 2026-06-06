import { authedFetch, InsufficientCreditsError } from './api';
import { supabase } from './supabase';
import { ENV } from './env';

export { InsufficientCreditsError };

/** Must stay in sync with backend src/lib/coaching/subtypes.ts.
 *  v3 (2026-04-26): collapsed 6 → 4 TA-driven categories + 'legacy'. */
export type InterviewSubtype =
  | 'hs-admission'
  | 'undergrad-grad'
  | 'tech-job'
  | 'cross-lingual'
  | 'legacy';

/** Maps DB subtype id → i18n key roots. label/hint/framework live in
 *  locale files as `interview.subtype_<key>_(label|hint|fw)`. */
export const SUBTYPE_I18N_KEY: Record<InterviewSubtype, string> = {
  'hs-admission':   'hs',
  'undergrad-grad': 'undergrad',
  'tech-job':       'tech_job',  // pre-v3 i18n keys already used `tech_job`; reuse rather than rename
  'cross-lingual':  'xlang',
  legacy:           'legacy',
};

/**
 * Localised SUBTYPE_META lookup. Pass the i18next `t` from useTranslation().
 *
 *   const { t } = useTranslation();
 *   const meta = getSubtypeMeta('tech-job', t);
 *   meta.label // localised label
 */
export function getSubtypeMeta(
  id: InterviewSubtype,
  t: (key: string) => string,
): { label: string; promptHint: string; framework: string } {
  const k = SUBTYPE_I18N_KEY[id];
  return {
    label:      t(`interview.subtype_${k}_label`),
    promptHint: t(`interview.subtype_${k}_hint`),
    framework:  t(`interview.subtype_${k}_fw`),
  };
}

export interface InterviewProfile {
  id: string;
  subtype: InterviewSubtype;
  label: string;
  target_org: string | null;
  target_role: string | null;
  target_level: string | null;
  target_domain: string | null;
  signals: string[];
  raw_input: string | null;
  last_used_at: string;
  resume_summary?: string | null;
  target_skills?: string[] | null;
  target_qualifications?: string | null;
  /** v3 (Day 3): profile-level default for cross-lingual practice.
   *  Null = inherit user's UI locale at session start. */
  practice_lang?: 'en' | 'zh-TW' | 'ja' | null;
}

export interface ParsedProfile {
  subtype: InterviewSubtype;
  label: string;
  target_org: string | null;
  target_role: string | null;
  target_level: string | null;
  target_domain: string | null;
  signals: string[];
  raw_input: string;
}

export async function fetchInterviewProfile(): Promise<InterviewProfile | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const res = await fetch(`${ENV.API_URL}/api/interview/profile`, {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`fetchInterviewProfile failed: ${res.status}`);
  return (await res.json()) as InterviewProfile;
}

export async function parseInterviewInput(input: string) {
  return authedFetch<ParsedProfile>({
    path: '/api/interview/profile/parse',
    body: { input },
  });
}

export interface UpsertInput {
  id?: string;
  subtype: InterviewSubtype;
  label: string;
  target_org?: string | null;
  target_role?: string | null;
  target_level?: string | null;
  target_domain?: string | null;
  signals?: string[];
  raw_input?: string | null;
  resume_summary?: string | null;
  target_skills?: string[] | null;
  target_qualifications?: string | null;
  practice_lang?: 'en' | 'zh-TW' | 'ja' | null;
}

// ─── Mock interview session client (v3) ──────────────────────────────────────

export type SessionPhase = 'draft' | 'practice' | 'followup' | 'complete' | 'abandoned';

/** v3 followup row — stored under interview_sessions.followups jsonb.
 *  Replaces the legacy phase_3_followups shape (which had attempts /
 *  final_score / outcome from the v1 5-star scored flow). */
export interface FollowupRowV3 {
  question: string;
  asked_at: string;
  interviewer_voice_id: string;
}

export type SupportedReplyLocale = 'en' | 'zh-TW' | 'ja';

export interface InterviewSession {
  id: string;
  user_id: string;
  interview_profile_id: string;
  started_at: string;
  completed_at: string | null;
  current_phase: SessionPhase;
  draft_text: string | null;
  draft_source: 'user' | 'mirror_generated' | null;
  // v3 schema
  mode_history: Array<{ at: string; mode: 'shadow' | 'critique'; for: 'opener' | 'followup'; idx?: number }>;
  practice_lang: SupportedReplyLocale | null;
  ended_reason: 'completed' | 'user_aborted' | 'timeout' | null;
  followups: FollowupRowV3[];
  total_credits_spent: number;
  saved_to_profile: boolean;
}

export async function startInterviewSession(args: {
  interviewProfileId: string;
  practiceLang?: SupportedReplyLocale;
}) {
  return authedFetch<{ sessionId: string }>({
    path: '/api/interview/session/start',
    body: args,
  });
}

export async function setSessionDraft(args: {
  sessionId: string;
  mode: 'user' | 'mirror_generate';
  text?: string;
  locale?: SupportedReplyLocale;
  replyLocale?: SupportedReplyLocale;
  context?: 'opener' | 'followup';
  question?: string;
}) {
  return authedFetch<{ draftText: string; source: 'user' | 'mirror_generated'; creditsSpent: number }>({
    path: '/api/interview/session/draft',
    body: args,
  });
}

// ─── v3 — compare two takes (Critique-mode iteration) ───────────────────────

export type TakeContextRef = 'opener' | { kind: 'followup'; idx: 0 | 1 };

export interface CompareResult {
  improved: string[];
  still_needs_work: string[];
  new_observations: string[];
  creditsSpent: number;
}

export async function compareTakes(args: {
  sessionId: string;
  takeContext: TakeContextRef;
  prevTranscript: string;
  prevTips: string[];
  newTranscript: string;
  replyLocale?: SupportedReplyLocale;
}) {
  return authedFetch<CompareResult>({
    path: '/api/interview/session/compare',
    body: args,
  });
}

// ─── v3 — end-of-session report ─────────────────────────────────────────────

export interface SessionReportInput {
  sessionId: string;
  opener: {
    transcript: string;
    optimized?: string;
    mode_used: 'shadow' | 'critique';
  };
  followups: Array<{
    question: string;
    transcript: string;
    optimized?: string;
    mode_used: 'shadow' | 'critique';
  }>;
  replyLocale?: SupportedReplyLocale;
  practiceLang?: SupportedReplyLocale;
  uiLang?: SupportedReplyLocale;
}

export interface SessionReport {
  opener_summary: string;
  followup_summaries: Array<{ question: string; final_answer: string; comment: string }>;
  common_strengths: string[];
  needs_work: string[];
  next_focus: string[];
  cross_lingual_dimensions: { fluency: string; grammar: string; naturalness: string } | null;
  creditsSpent: number;
}

export async function generateSessionReport(input: SessionReportInput) {
  return authedFetch<SessionReport>({
    path: '/api/interview/session/report',
    body: input,
  });
}

export type InterviewPlaybackKind = 'advice' | 'optimized';

export interface InterviewPlaybackChoiceInput {
  sessionId: string;
  instruction?: string;
  fallbackKind?: InterviewPlaybackKind;
  fallbackLocale?: SupportedReplyLocale;
  take: {
    original: string;
    optimized: string;
    coachingScript: string;
    tips: string[];
  };
}

export interface InterviewPlaybackChoice {
  kind: InterviewPlaybackKind;
  reply_locale: SupportedReplyLocale;
  tts_text: string;
  reason: string | null;
  creditsSpent: number;
}

export async function resolveInterviewPlayback(input: InterviewPlaybackChoiceInput) {
  return authedFetch<InterviewPlaybackChoice>({
    path: '/api/interview/session/playback',
    body: input,
  });
}

export async function generateFollowup(args: {
  sessionId: string;
  followupIdx: number;
  userPracticeTranscript: string;
  locale?: SupportedReplyLocale;
}) {
  return authedFetch<{ question: string; followupIdx: number; interviewerVoiceId: string }>({
    path: '/api/interview/session/followup',
    body: args,
  });
}

export async function completeInterviewSession(args: {
  sessionId: string;
  save: boolean;
  endedReason?: 'completed' | 'user_aborted' | 'timeout';
}) {
  return authedFetch<{ saved: boolean }>({
    path: '/api/interview/session/complete',
    body: { sessionId: args.sessionId, save: args.save, endedReason: args.endedReason },
  });
}

export async function parseResume(rawText: string, locale?: SupportedReplyLocale) {
  return authedFetch<{
    resume_summary: string;
    target_skills: string[];
    target_qualifications: string;
  }>({
    path: '/api/interview/profile/parse-resume',
    body: { rawText, locale },
  });
}

export async function fetchSavedSessions(): Promise<InterviewSession[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];
  const { data } = await supabase
    .from('interview_sessions')
    .select('*')
    .eq('user_id', session.user.id)
    .eq('saved_to_profile', true)
    .order('completed_at', { ascending: false })
    .limit(10);
  return (data ?? []) as InterviewSession[];
}

export async function upsertInterviewProfile(input: UpsertInput) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');
  const res = await fetch(`${ENV.API_URL}/api/interview/profile`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error ?? `upsertInterviewProfile failed: ${res.status}`);
  }
  return (await res.json()) as InterviewProfile;
}
