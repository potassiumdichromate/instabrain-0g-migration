-- ============================================================================
-- 20260426 — Add practice_lang to interview_profiles
--
-- Companion doc: instabrain/mirror-app-multilingual-function/DEV_LOG_INTERVIEW_REDESIGN.md
--                Day 3 (frontend setup screen restructure).
--
-- Why a profile-level column when interview_sessions also has one?
--   • Setup screen ("Stage 0") is the natural place to declare practice_lang
--     ("I want to practice this interview in English even though my UI is
--     Chinese"). It belongs to the profile because it's a property of the
--     interview goal, not of any one practice session.
--   • Each new session inherits this value at start, but can also be
--     overridden per-session via interview_sessions.practice_lang.
--   • Null = use the user's UI locale at session start.
-- ============================================================================

alter table public.interview_profiles
  add column if not exists practice_lang text;
-- Valid values (frontend-enforced): 'en' | 'zh-TW' | 'ja'. Null = inherit UI lang.
