-- Auto-sync auth.users → public.users on new signup.
-- Standard Supabase pattern: auth creates the row, trigger mirrors it to public schema.
-- Root cause: conversations.user_id FK references public.users(id), not auth.users.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  email_prefix TEXT;
  unique_username TEXT;
BEGIN
  -- Sanitize email prefix for username (lowercase, alphanumeric + underscore only)
  email_prefix := LOWER(REGEXP_REPLACE(
    SPLIT_PART(COALESCE(NEW.email, ''), '@', 1),
    '[^a-z0-9_]', '', 'g'
  ));

  -- Fallback if email prefix is empty (e.g. phone-only auth)
  IF email_prefix = '' THEN
    email_prefix := 'user';
  END IF;

  -- Append 8-char UUID suffix to guarantee uniqueness
  unique_username := email_prefix || '_' || LOWER(SUBSTR(REPLACE(NEW.id::text, '-', ''), 1, 8));

  INSERT INTO public.users (id, email, username, display_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    unique_username,
    COALESCE(
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'name',
      email_prefix
    ),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Idempotent trigger creation
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill: create public.users rows for existing auth users who have no public row yet.
-- This fixes users who already signed up before the trigger existed.
INSERT INTO public.users (id, email, username, display_name, avatar_url)
SELECT
  au.id,
  COALESCE(au.email, ''),
  LOWER(REGEXP_REPLACE(
    SPLIT_PART(COALESCE(au.email, ''), '@', 1),
    '[^a-z0-9_]', '', 'g'
  )) || '_' || LOWER(SUBSTR(REPLACE(au.id::text, '-', ''), 1, 8)),
  COALESCE(
    au.raw_user_meta_data->>'full_name',
    au.raw_user_meta_data->>'name',
    SPLIT_PART(COALESCE(au.email, ''), '@', 1)
  ),
  au.raw_user_meta_data->>'avatar_url'
FROM auth.users au
LEFT JOIN public.users pu ON au.id = pu.id
WHERE pu.id IS NULL
ON CONFLICT (id) DO NOTHING;
