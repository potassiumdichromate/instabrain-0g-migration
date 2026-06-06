-- Add expo_push_token column to users table
-- Used by the Voice Match notification system to send push notifications
-- via Expo's push service.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS expo_push_token TEXT;

CREATE INDEX IF NOT EXISTS idx_users_push_token
  ON users(expo_push_token)
  WHERE expo_push_token IS NOT NULL;
