-- v4.10 (2026-04-29) — LLM-generated avatar characters.
--
-- Each user can save up to ~3 characters (free) / unlimited (paid). One row
-- is marked active and used everywhere MirrorAvatar renders. The schema
-- column holds the typed MirrorCharacter JSON (see lib/character/types.ts);
-- we keep it as jsonb so we can extend attributes without DDL churn.

create table if not exists public.mirror_characters (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.users(id) on delete cascade,
  name         text not null,
  schema       jsonb not null,
  is_active    boolean not null default false,
  created_at   timestamptz not null default now()
);

-- Enforce at-most-one active character per user. Partial unique index lets
-- ALL inactive rows coexist while gating only the active flag.
create unique index if not exists mc_one_active_per_user
  on public.mirror_characters (user_id)
  where is_active;

create index if not exists mc_user_recent_idx
  on public.mirror_characters (user_id, created_at desc);

alter table public.mirror_characters enable row level security;

drop policy if exists "mc_read_own" on public.mirror_characters;
create policy "mc_read_own"
  on public.mirror_characters for select
  using (auth.uid() = user_id);

drop policy if exists "mc_write_own" on public.mirror_characters;
create policy "mc_write_own"
  on public.mirror_characters for insert
  with check (auth.uid() = user_id);

drop policy if exists "mc_update_own" on public.mirror_characters;
create policy "mc_update_own"
  on public.mirror_characters for update
  using (auth.uid() = user_id);

drop policy if exists "mc_delete_own" on public.mirror_characters;
create policy "mc_delete_own"
  on public.mirror_characters for delete
  using (auth.uid() = user_id);
