-- v4.12 (2026-04-30) — Referral invite rewards.
--
-- Goal:
--   Give users a low-friction way to invite friends while keeping credits hard
--   to farm. Sharing alone does not mint credits. A reward is granted only
--   after the invited user accepts a valid code and completes onboarding.
--
-- Reward policy:
--   - Inviter: +500 credits
--   - Invitee: +200 credits
--   - One reward per invitee account
--   - Max 50 rewarded invites per inviter per calendar month (was 10 →
--     999999 on 2026-05-01 morning → dialed back to 50 on 2026-05-01
--     afternoon; see migration 20260501_referral_monthly_cap_50)

create extension if not exists pgcrypto;

create table if not exists public.referral_codes (
  user_id uuid primary key references public.users(id) on delete cascade,
  code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.referral_invites (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  inviter_user_id uuid not null references public.users(id) on delete cascade,
  invitee_user_id uuid not null unique references public.users(id) on delete cascade,
  status text not null default 'accepted'
    check (status in ('accepted', 'rewarded', 'rejected')),
  accepted_at timestamptz not null default now(),
  activated_at timestamptz,
  rewarded_at timestamptz,
  activation_source text,
  inviter_credit_awarded int not null default 0,
  invitee_credit_awarded int not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint referral_invites_not_self check (inviter_user_id <> invitee_user_id)
);

create table if not exists public.referral_share_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  referral_code text not null,
  channel text not null default 'native_share',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists referral_invites_inviter_recent_idx
  on public.referral_invites (inviter_user_id, created_at desc);

create index if not exists referral_invites_rewarded_idx
  on public.referral_invites (inviter_user_id, rewarded_at desc)
  where rewarded_at is not null;

create index if not exists referral_share_events_user_recent_idx
  on public.referral_share_events (user_id, created_at desc);

alter table public.referral_codes enable row level security;
alter table public.referral_invites enable row level security;
alter table public.referral_share_events enable row level security;

drop policy if exists "referral_codes_read_own" on public.referral_codes;
create policy "referral_codes_read_own"
  on public.referral_codes for select
  using (auth.uid() = user_id);

drop policy if exists "referral_invites_read_related" on public.referral_invites;
create policy "referral_invites_read_related"
  on public.referral_invites for select
  using (auth.uid() = inviter_user_id or auth.uid() = invitee_user_id);

drop policy if exists "referral_share_events_read_own" on public.referral_share_events;
create policy "referral_share_events_read_own"
  on public.referral_share_events for select
  using (auth.uid() = user_id);

create or replace function public.ensure_referral_code(
  p_user_id uuid
) returns text as $$
declare
  v_code text;
  v_existing text;
  v_try int := 0;
begin
  select code into v_existing
    from public.referral_codes
    where user_id = p_user_id;
  if v_existing is not null then
    return v_existing;
  end if;

  loop
    v_try := v_try + 1;
    v_code := 'M' || upper(substr(regexp_replace(encode(gen_random_bytes(7), 'base64'), '[^a-zA-Z0-9]', '', 'g'), 1, 8));

    begin
      insert into public.referral_codes (user_id, code)
      values (p_user_id, v_code);
      return v_code;
    exception when unique_violation then
      if v_try >= 12 then
        raise exception 'REFERRAL_CODE_GENERATION_FAILED';
      end if;
    end;
  end loop;
end;
$$ language plpgsql security definer;

create or replace function public.accept_referral_invite(
  p_invitee_user_id uuid,
  p_code text,
  p_metadata jsonb default '{}'::jsonb
) returns table (
  invite_id uuid,
  accepted boolean,
  already_accepted boolean,
  inviter_user_id uuid,
  status text
) as $$
declare
  v_code text;
  v_inviter uuid;
  v_existing public.referral_invites%rowtype;
  v_invite_id uuid;
begin
  v_code := upper(trim(coalesce(p_code, '')));
  if v_code = '' then
    raise exception 'REFERRAL_CODE_REQUIRED';
  end if;

  select user_id into v_inviter
    from public.referral_codes
    where code = v_code;
  if v_inviter is null then
    raise exception 'REFERRAL_CODE_NOT_FOUND';
  end if;
  if v_inviter = p_invitee_user_id then
    raise exception 'SELF_REFERRAL_NOT_ALLOWED';
  end if;

  select * into v_existing
    from public.referral_invites
    where invitee_user_id = p_invitee_user_id;

  if v_existing.id is not null then
    return query select
      v_existing.id,
      v_existing.inviter_user_id = v_inviter,
      true,
      v_existing.inviter_user_id,
      v_existing.status;
    return;
  end if;

  insert into public.referral_invites (
    code,
    inviter_user_id,
    invitee_user_id,
    metadata
  ) values (
    v_code,
    v_inviter,
    p_invitee_user_id,
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_invite_id;

  return query select v_invite_id, true, false, v_inviter, 'accepted'::text;
end;
$$ language plpgsql security definer;

create or replace function public.reward_referral_activation(
  p_invitee_user_id uuid,
  p_activation_source text default 'onboarding_complete',
  p_metadata jsonb default '{}'::jsonb
) returns table (
  status text,
  inviter_credits_awarded int,
  invitee_credits_awarded int,
  invitee_balance_after int,
  inviter_balance_after int
) as $$
declare
  v_invite public.referral_invites%rowtype;
  v_inviter_reward int := 500;
  v_invitee_reward int := 200;
  v_monthly_cap int := 50;  -- 2026-05-01: 10 → 999999 → 50 (final)
  v_monthly_count int := 0;
  v_inviter_balance int := 0;
  v_invitee_balance int := 0;
  v_resets_at timestamptz;
begin
  select * into v_invite
    from public.referral_invites
    where invitee_user_id = p_invitee_user_id
    for update;

  if v_invite.id is null then
    return query select 'no_referral'::text, 0, 0, 0, 0;
    return;
  end if;

  if v_invite.rewarded_at is not null then
    select balance into v_invitee_balance
      from public.user_credits
      where user_id = p_invitee_user_id;
    select balance into v_inviter_balance
      from public.user_credits
      where user_id = v_invite.inviter_user_id;
    return query select 'already_rewarded'::text, 0, 0, coalesce(v_invitee_balance, 0), coalesce(v_inviter_balance, 0);
    return;
  end if;

  select count(*) into v_monthly_count
    from public.referral_invites
    where inviter_user_id = v_invite.inviter_user_id
      and rewarded_at >= date_trunc('month', now());

  if v_monthly_count >= v_monthly_cap then
    update public.referral_invites
      set status = 'rejected',
          activation_source = p_activation_source,
          activated_at = coalesce(activated_at, now()),
          updated_at = now(),
          metadata = metadata || jsonb_build_object('rejection_reason', 'monthly_cap_reached')
      where id = v_invite.id;

    return query select 'monthly_cap_reached'::text, 0, 0, 0, 0;
    return;
  end if;

  insert into public.user_credits (user_id, resets_at)
  values
    (v_invite.inviter_user_id, now() + interval '14 days'),
    (p_invitee_user_id, now() + interval '14 days')
  on conflict (user_id) do nothing;

  select balance into v_inviter_balance
    from public.user_credits
    where user_id = v_invite.inviter_user_id
    for update;

  select balance, resets_at into v_invitee_balance, v_resets_at
    from public.user_credits
    where user_id = p_invitee_user_id
    for update;

  v_inviter_balance := coalesce(v_inviter_balance, 0) + v_inviter_reward;
  v_invitee_balance := coalesce(v_invitee_balance, 0) + v_invitee_reward;

  update public.user_credits
    set balance = v_inviter_balance,
        updated_at = now()
    where user_id = v_invite.inviter_user_id;

  update public.user_credits
    set balance = v_invitee_balance,
        updated_at = now()
    where user_id = p_invitee_user_id;

  insert into public.credit_ledger (user_id, operation, credits_charged, balance_after, metadata)
  values
    (
      v_invite.inviter_user_id,
      'referral_reward_inviter',
      -v_inviter_reward,
      v_inviter_balance,
      jsonb_build_object('invite_id', v_invite.id, 'invitee_user_id', p_invitee_user_id, 'activation_source', p_activation_source)
        || coalesce(p_metadata, '{}'::jsonb)
    ),
    (
      p_invitee_user_id,
      'referral_reward_invitee',
      -v_invitee_reward,
      v_invitee_balance,
      jsonb_build_object('invite_id', v_invite.id, 'inviter_user_id', v_invite.inviter_user_id, 'activation_source', p_activation_source)
        || coalesce(p_metadata, '{}'::jsonb)
    );

  update public.referral_invites
    set status = 'rewarded',
        activated_at = coalesce(activated_at, now()),
        rewarded_at = now(),
        activation_source = p_activation_source,
        inviter_credit_awarded = v_inviter_reward,
        invitee_credit_awarded = v_invitee_reward,
        updated_at = now(),
        metadata = metadata || coalesce(p_metadata, '{}'::jsonb)
    where id = v_invite.id;

  return query select 'rewarded'::text, v_inviter_reward, v_invitee_reward, v_invitee_balance, v_inviter_balance;
end;
$$ language plpgsql security definer;

revoke all on function public.ensure_referral_code(uuid) from public, anon, authenticated;
revoke all on function public.accept_referral_invite(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.reward_referral_activation(uuid, text, jsonb) from public, anon, authenticated;

grant execute on function public.ensure_referral_code(uuid) to service_role;
grant execute on function public.accept_referral_invite(uuid, text, jsonb) to service_role;
grant execute on function public.reward_referral_activation(uuid, text, jsonb) to service_role;
