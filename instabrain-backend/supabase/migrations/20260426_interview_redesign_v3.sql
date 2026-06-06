-- ============================================================================
-- 20260426 — Interview session redesign v3 (Mode-based + Cross-lingual)
--
-- Companion doc: instabrain/mirror-app-multilingual-function/DEV_LOG_INTERVIEW_REDESIGN.md
--
-- Changes:
--   1. interview_sessions: add mode_history (jsonb), practice_lang (text),
--      ended_reason (text), followups (jsonb — replaces phase_3_followups
--      with simpler {question, asked_at, final_take_text?, final_take_audio_url?} shape).
--   2. interview_sessions: drop composite_stars, phase_2_attempts,
--      phase_3_followups (legacy from v1 5-star scored flow, abandoned
--      in v2, cleaned in v3).
--   3. interview_profiles: subtype constraint collapsed to 4 TA-driven
--      categories + 'legacy' for old data.
--   4. UPDATE existing rows: old subtypes → 'legacy'.
-- ============================================================================

-- (1) Add new columns to interview_sessions
alter table public.interview_sessions
  add column if not exists mode_history jsonb not null default '[]'::jsonb,
  add column if not exists practice_lang text,
  add column if not exists ended_reason text,
  add column if not exists followups jsonb not null default '[]'::jsonb;

-- (2) Drop legacy columns
alter table public.interview_sessions
  drop column if exists composite_stars,
  drop column if exists phase_2_attempts,
  drop column if exists phase_3_followups;

-- (3a) Drop existing subtype check FIRST so we can migrate rows freely
alter table public.interview_profiles
  drop constraint if exists interview_profiles_subtype_check;

-- (3b) Migrate legacy subtypes
update public.interview_profiles
  set subtype = 'legacy'
  where subtype in ('college-admission', 'grad-school', 'medical-MMI', 'scholarship', 'other');

-- (3c) Add new constraint with 4 + legacy
alter table public.interview_profiles
  add constraint interview_profiles_subtype_check
  check (subtype in ('hs-admission', 'undergrad-grad', 'tech-job', 'cross-lingual', 'legacy'));
