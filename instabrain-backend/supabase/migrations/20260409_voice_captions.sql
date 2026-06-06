-- ============================================================================
-- Voice Style Captioning — Phase 1 schema
--
-- Source plan:  ../instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §3
-- Phase 0 →    ../instabrain-ios/record/DEV_LOG_IB_ios.md Sessions 014–016
-- Layer 4 fix: Session 016 added `creator_corrections` jsonb (not in original §3)
--              and structured `big_five_rationale` shape
--
-- This migration is idempotent — every CREATE uses IF NOT EXISTS where possible.
-- Apply via Supabase SQL editor or `supabase db push` once that flow is wired.
-- ============================================================================

-- Required for gen_random_uuid()
create extension if not exists pgcrypto;

-- ============================================================================
-- 3.1  voice_captions  — one row per Gemini audio captioning call
-- ============================================================================
create table if not exists public.voice_captions (
  id                    uuid primary key default gen_random_uuid(),
  creator_id            uuid not null references public.users(id) on delete cascade,
  mind_post_id          uuid references public.mind_posts(id) on delete set null,

  -- Audio source
  audio_url             text not null,                 -- supabase storage path
  audio_duration_sec    numeric not null,
  mode                  text not null check (mode in ('cold-start','create','refresh')),

  -- Gemini output (Layer 1–4 of Session 016 discovery)
  model                 text not null check (model in ('gemini-2.5-pro','gemini-2.5-flash')),
  plain_transcript      text not null,                 -- Layer 1: raw words
  tagged_transcript     text not null,                 -- Layer 2: inline [MM:SS][tag] markers
  canonical_tags        jsonb not null default '{}'::jsonb,  -- Layer 3: {whisper:2,pause:5,...}
  events                jsonb not null default '[]'::jsonb,  -- Layer 4: [{time,tag,text?,evidence?}]

  -- Style summary (cheap aggregate for the UI before Voice Signature refresh)
  style_signature       jsonb,                          -- {dominant_tags, pace, energy_arc}

  -- Founder transparency loop (Session 016 application 3)
  creator_corrections   jsonb not null default '[]'::jsonb,  -- [{event_idx,verdict,note?}]

  -- Cost tracking
  cost_usd              numeric not null default 0,
  prompt_version        text not null default 'v2-emphasis-hardened',

  created_at            timestamptz not null default now()
);

create index if not exists voice_captions_creator_recent_idx
  on public.voice_captions(creator_id, created_at desc);

create index if not exists voice_captions_mind_post_idx
  on public.voice_captions(mind_post_id)
  where mind_post_id is not null;

-- ============================================================================
-- 3.2  voice_signatures  — one row per creator, refreshed by cron / on demand
-- ============================================================================
create table if not exists public.voice_signatures (
  creator_id                  uuid primary key references public.users(id) on delete cascade,
  sample_count                int not null default 0,
  total_duration_sec          numeric not null default 0,

  canonical_tag_distribution  jsonb not null default '{}'::jsonb,  -- {whisper:0.12,pause:0.34,...}
  pace_profile                text,                                 -- 'slow-measured' | 'brisk' | 'variable'
  energy_arc                  text,                                 -- 'low-to-high' | 'flat' | 'oscillating'

  -- Big Five (Phase 1 = Gemini Flash only; Phase 4 = ensemble average)
  big_five                    jsonb,        -- {O:nn, C:nn, E:nn, A:nn, N:nn}
  -- Session 016 application 4: structured rationale per trait
  --   { conscientiousness: { score, text_evidence, acoustic_evidence, rationale } }
  big_five_rationale          jsonb,
  big_five_convergence        numeric,      -- 0..1 — variance across ensemble models
  big_five_models             jsonb,        -- per-model raw scores (Phase 4 will populate all 3)

  mind_filter_scores          jsonb,        -- {deep:nn, casual:nn, ...}

  last_refreshed_at           timestamptz not null default now(),
  created_at                  timestamptz not null default now()
);

-- ============================================================================
-- 3.3  Row-level security
-- ============================================================================
alter table public.voice_captions enable row level security;
alter table public.voice_signatures enable row level security;

-- voice_captions: creator can read their own
drop policy if exists "creator_read_own_captions" on public.voice_captions;
create policy "creator_read_own_captions"
  on public.voice_captions
  for select
  using (auth.uid() = creator_id);

-- voice_captions: creator can insert rows attributed to themselves
drop policy if exists "creator_insert_own_captions" on public.voice_captions;
create policy "creator_insert_own_captions"
  on public.voice_captions
  for insert
  with check (auth.uid() = creator_id);

-- voice_captions: creator can update creator_corrections on their own rows
drop policy if exists "creator_update_own_captions" on public.voice_captions;
create policy "creator_update_own_captions"
  on public.voice_captions
  for update
  using (auth.uid() = creator_id)
  with check (auth.uid() = creator_id);

-- voice_signatures: creator can read their own
drop policy if exists "creator_read_own_signature" on public.voice_signatures;
create policy "creator_read_own_signature"
  on public.voice_signatures
  for select
  using (auth.uid() = creator_id);

-- Note: writes to voice_signatures happen from the backend cron via the
-- service-role key (RLS bypass), so no insert/update policies needed for clients.

-- ============================================================================
-- 3.4  Storage bucket for raw audio
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('voice-captions', 'voice-captions', false)
on conflict (id) do nothing;

-- Storage RLS — creators can read/write only files under their own folder
-- Path convention: voice-captions/{creator_id}/{caption_id}.m4a
drop policy if exists "creator_read_own_voice_objects" on storage.objects;
create policy "creator_read_own_voice_objects"
  on storage.objects
  for select
  using (
    bucket_id = 'voice-captions'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "creator_insert_own_voice_objects" on storage.objects;
create policy "creator_insert_own_voice_objects"
  on storage.objects
  for insert
  with check (
    bucket_id = 'voice-captions'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "creator_delete_own_voice_objects" on storage.objects;
create policy "creator_delete_own_voice_objects"
  on storage.objects
  for delete
  using (
    bucket_id = 'voice-captions'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
