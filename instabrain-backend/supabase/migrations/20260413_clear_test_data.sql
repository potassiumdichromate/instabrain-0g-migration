-- ⚠️  ALREADY APPLIED TO PRODUCTION ON 2026-04-12.
-- This migration runs again ONLY on `supabase db reset` (local dev wipe).
-- A production guard below aborts immediately if the env is live.
-- DO NOT remove the guard or run `supabase db reset --linked` on prod.

DO $$
BEGIN
  -- Abort if this looks like a production DB (has real users signed up after 2026-05-01).
  -- Adjust the date forward each time you intentionally want local resets to stop being blocked.
  IF EXISTS (
    SELECT 1 FROM auth.users
    WHERE created_at > '2026-05-01'
    LIMIT 1
  ) THEN
    RAISE EXCEPTION
      'PRODUCTION GUARD: clear_test_data blocked. This DB has real users. '
      'Only run supabase db reset on a local / staging instance.';
  END IF;
END $$;

-- 清除所有 mind_posts 測試資料（含關聯的 conversations / messages）
TRUNCATE TABLE mind_posts CASCADE;

-- 同時清除測試對話（pre-match voice_match 測試資料）
TRUNCATE TABLE voice_matches CASCADE;
TRUNCATE TABLE voice_rounds CASCADE;
TRUNCATE TABLE voice_notes CASCADE;

-- 清除 profile_cards 測試資料
TRUNCATE TABLE profile_cards CASCADE;

SELECT 'mind_posts' as table_name, COUNT(*) FROM mind_posts
UNION ALL SELECT 'voice_matches', COUNT(*) FROM voice_matches
UNION ALL SELECT 'voice_rounds', COUNT(*) FROM voice_rounds
UNION ALL SELECT 'profile_cards', COUNT(*) FROM profile_cards;
