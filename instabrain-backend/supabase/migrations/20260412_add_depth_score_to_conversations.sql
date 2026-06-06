-- Add depth_score column to conversations table
-- depth_score = floor(message_count / 2), capped at MAX_DEPTH (10)
-- Derived from message_count on the client, but stored for efficient
-- querying (e.g. shuffle card blur level, chats list ordering by depth).

alter table public.conversations
  add column if not exists depth_score int not null default 0;

-- Backfill existing rows from message_count
update public.conversations
  set depth_score = least(floor(message_count::numeric / 2)::int, 10)
  where depth_score = 0 and message_count > 0;

comment on column public.conversations.depth_score is
  'Cached depth level = floor(message_count/2) capped at 10. Updated on every message send.';
