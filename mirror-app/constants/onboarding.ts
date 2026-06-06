/**
 * Centralised onboarding option lists. ID strings are stable wire values
 * (write to DB, ship to backend); display labels go through i18n keys
 * `onboarding.<ID-PREFIX>_<id>` so the user-facing text adapts to locale.
 *
 * Kept in one file so that:
 *   • basic-info (primary_goal) and about-you (the other 5) reuse the
 *     same structure
 *   • i18n keys + DB enum stay in lock-step (one place to add a new option)
 */

export interface OptionDef {
  id: string;
  i18nKey: string; // resolves to onboarding.<i18nKey> in locale files
}

// ─── Primary goal (Step 1, basic-info) ────────────────────────────────────────
export const PRIMARY_GOALS: readonly OptionDef[] = [
  { id: 'interview',  i18nKey: 'primaryGoal_interview' },
  { id: 'reflection', i18nKey: 'primaryGoal_reflection' },
  { id: 'language',   i18nKey: 'primaryGoal_language' },
  { id: 'speech',     i18nKey: 'primaryGoal_speech' },
  { id: 'journal',    i18nKey: 'primaryGoal_journal' },
  { id: 'curious',    i18nKey: 'primaryGoal_curious' },
] as const;

// ─── Step 2 (about-you) ───────────────────────────────────────────────────────

const UNDISCLOSED: OptionDef = { id: 'undisclosed', i18nKey: 'undisclosed' };

export const AGE_RANGES: readonly OptionDef[] = [
  { id: 'under_20', i18nKey: 'age_under_20' },
  { id: '20_29',    i18nKey: 'age_20_29' },
  { id: '30_39',    i18nKey: 'age_30_39' },
  { id: '40_plus',  i18nKey: 'age_40_plus' },
  UNDISCLOSED,
] as const;

export const GENDERS: readonly OptionDef[] = [
  { id: 'male',   i18nKey: 'gender_male' },
  { id: 'female', i18nKey: 'gender_female' },
  { id: 'other',  i18nKey: 'gender_other' },
  UNDISCLOSED,
] as const;

export const NATIONALITIES: readonly OptionDef[] = [
  { id: 'tw',    i18nKey: 'nat_tw' },
  { id: 'us',    i18nKey: 'nat_us' },
  { id: 'cn',    i18nKey: 'nat_cn' },
  { id: 'cat',   i18nKey: 'nat_cat' },
  { id: 'jp',    i18nKey: 'nat_jp' },
  { id: 'kr',    i18nKey: 'nat_kr' },
  { id: 'in',    i18nKey: 'nat_in' },
  { id: 'sg',    i18nKey: 'nat_sg' },
  { id: 'other', i18nKey: 'nat_other' },
  UNDISCLOSED,
] as const;

export const OCCUPATIONS: readonly OptionDef[] = [
  { id: 'student_hs',         i18nKey: 'occ_student_hs' },
  { id: 'student_undergrad',  i18nKey: 'occ_student_undergrad' },
  { id: 'student_grad',       i18nKey: 'occ_student_grad' },
  { id: 'professional',       i18nKey: 'occ_professional' },
  { id: 'freelancer',         i18nKey: 'occ_freelancer' },
  { id: 'other',              i18nKey: 'occ_other' },
  UNDISCLOSED,
] as const;

export const REFERRAL_SOURCES: readonly OptionDef[] = [
  { id: 'instagram', i18nKey: 'ref_instagram' },
  { id: 'threads',   i18nKey: 'ref_threads' },
  { id: 'facebook',  i18nKey: 'ref_facebook' },
  { id: 'dcard',     i18nKey: 'ref_dcard' },
  { id: 'friend',    i18nKey: 'ref_friend' },
  { id: 'school',    i18nKey: 'ref_school' },
  { id: 'other',     i18nKey: 'ref_other' },
  UNDISCLOSED,
] as const;

// ─── New onboarding flow (v2) ─────────────────────────────────────────────────

export interface GoalDef {
  id: string;
  emoji: string;
  i18nKey: string;
  /** Which AHA demo cluster to show — 'interview' or 'journal' */
  ahaCluster: 'interview' | 'journal';
}

export const ONBOARDING_GOALS: readonly GoalDef[] = [
  { id: 'job_interview',    emoji: '🎤', i18nKey: 'goalJobInterview',    ahaCluster: 'interview' },
  { id: 'school_interview', emoji: '🏫', i18nKey: 'goalSchoolInterview', ahaCluster: 'interview' },
  { id: 'english',          emoji: '🌏', i18nKey: 'goalEnglish',         ahaCluster: 'interview' },
  { id: 'presentation',     emoji: '📊', i18nKey: 'goalPresentation',    ahaCluster: 'interview' },
  { id: 'journal',          emoji: '📓', i18nKey: 'goalJournal',         ahaCluster: 'journal'   },
] as const;

export type OnboardingGoalId = typeof ONBOARDING_GOALS[number]['id'];

export interface PainDef {
  id: string;
  i18nKey: string;
}

export const ONBOARDING_PAINS: readonly PainDef[] = [
  { id: 'sound_check', i18nKey: 'painSoundCheck' },
  { id: 'no_feedback', i18nKey: 'painNoFeedback' },
  { id: 'accent',      i18nKey: 'painAccent'     },
  { id: 'social',      i18nKey: 'painSocial'     },
  { id: 'playback',    i18nKey: 'painPlayback'   },
  { id: 'shadowing',   i18nKey: 'painShadowing'  },
] as const;

export const ONBOARDING_STORAGE_KEY = 'mirror.onboarding.v2';
