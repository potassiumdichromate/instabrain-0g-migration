-- ============================================================================
-- 20260417 — LUFY memory extensions + Credit system for mirror-app
--
-- Existing schema (from earlier migrations):
--   - persona_knowledge_graph         (creator/KG triples + embedding)  — keep as-is
--   - mind_post_memories              (episodic memory, but tied to mind_post_id)
--   - voice_captions / voice_signatures / creator_personas              — keep as-is
--
-- Changes in this migration:
--   1. Relax mind_post_memories.mind_post_id to NULLABLE, so mirror-app chat
--      (no mind_posts) can also write episodic memories.
--   2. Add LUFY-derived columns to mind_post_memories: unused_count, context,
--      source_caption_id, embedding, dominant_tag, retention_score (generated).
--   3. Create user_credits (per-user monthly balance).
--   4. Create credit_ledger (every charge logged).
--   5. Create deduct_credits_atomic() RPC.
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists vector;

-- ─── (1 & 2) LUFY upgrade of mind_post_memories ─────────────────────────────
alter table public.mind_post_memories
  alter column mind_post_id drop not null;

alter table public.mind_post_memories
  add column if not exists unused_count int not null default 0,
  add column if not exists context text,
  add column if not exists source_caption_id uuid references public.voice_captions(id) on delete set null,
  add column if not exists embedding vector(768),
  add column if not exists dominant_tag text,
  add column if not exists scenario_id text;

-- LUFY retention score (generated column). Separate statement so it doesn't fail
-- on re-run once the column exists.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mind_post_memories'
      and column_name = 'retention_score'
  ) then
    alter table public.mind_post_memories
      add column retention_score numeric generated always as (
        2.13 * importance
        + 1.50 * coalesce(emotional_arousal, 0.3)
        + 0.63 * greatest(0, recall_count - 1)
        - 2.25 * unused_count
      ) stored;
  end if;
end$$;

create index if not exists mpm_user_retention_idx
  on public.mind_post_memories (user_id, retention_score desc);

create index if not exists mpm_embedding_idx
  on public.mind_post_memories
  using ivfflat (embedding vector_cosine_ops) with (lists = 100);

-- ─── (3) user_credits ────────────────────────────────────────────────────────
create table if not exists public.user_credits (
  user_id           uuid primary key references public.users(id) on delete cascade,
  balance           int not null default 1000,
  monthly_allowance int not null default 1000,
  resets_at         timestamptz not null,
  plan              text not null default 'free' check (plan in ('free', 'pro', 'unlimited')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.user_credits enable row level security;

drop policy if exists "uc_read_own" on public.user_credits;
create policy "uc_read_own"
  on public.user_credits for select
  using (auth.uid() = user_id);

-- ─── (4) credit_ledger ───────────────────────────────────────────────────────
create table if not exists public.credit_ledger (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.users(id) on delete cascade,
  operation        text not null,
  credits_charged  int not null,
  balance_after    int not null,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);

create index if not exists cl_user_recent_idx
  on public.credit_ledger (user_id, created_at desc);

alter table public.credit_ledger enable row level security;

drop policy if exists "cl_read_own" on public.credit_ledger;
create policy "cl_read_own"
  on public.credit_ledger for select
  using (auth.uid() = user_id);

-- ─── (5) deduct_credits_atomic RPC ──────────────────────────────────────────
-- Call from backend routes BEFORE doing the work. Raises 'INSUFFICIENT_CREDITS'
-- if balance < amount. Auto-refills on passing resets_at (individual schedule
-- per user, based on registration date — NOT synced to calendar month).
create or replace function public.deduct_credits_atomic(
  p_user_id uuid,
  p_operation text,
  p_amount int,
  p_metadata jsonb default '{}'::jsonb
) returns table (balance_after int, resets_at timestamptz) as $$
declare
  v_balance int;
  v_allowance int;
  v_resets_at timestamptz;
begin
  -- Ensure row exists (individual 30-day cycle starting from first use).
  insert into public.user_credits (user_id, resets_at)
  values (p_user_id, now() + interval '30 days')
  on conflict (user_id) do nothing;

  -- Lock the row so concurrent deductions serialize.
  select balance, monthly_allowance, user_credits.resets_at
    into v_balance, v_allowance, v_resets_at
    from public.user_credits
    where user_id = p_user_id
    for update;

  -- Auto-refill on cycle reset (handle multiple missed cycles too).
  while v_resets_at <= now() loop
    v_balance := v_allowance;
    v_resets_at := v_resets_at + interval '30 days';
  end loop;

  if v_balance < p_amount then
    raise exception 'INSUFFICIENT_CREDITS'
      using detail = json_build_object('balance', v_balance, 'resets_at', v_resets_at)::text;
  end if;

  v_balance := v_balance - p_amount;

  update public.user_credits
    set balance = v_balance,
        resets_at = v_resets_at,
        updated_at = now()
    where user_id = p_user_id;

  insert into public.credit_ledger (user_id, operation, credits_charged, balance_after, metadata)
    values (p_user_id, p_operation, p_amount, v_balance, p_metadata);

  return query select v_balance, v_resets_at;
end;
$$ language plpgsql security definer;

grant execute on function public.deduct_credits_atomic(uuid, text, int, jsonb)
  to authenticated, service_role;
