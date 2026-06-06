-- v4.12 (2026-04-30) — credit economy retune.
--
--   • Free-tier monthly_allowance: 2000 → 1200 (better aligned with avg usage
--     per active user; gives runway for ~30-60 turns instead of 60-120).
--   • Cycle length: 30 days → 14 days (faster refill cadence).
--   • Apply to ALL existing rows (per request), not just future signups.
--
-- Safety:
--   • `balance` is NOT lowered — users keep whatever they currently have.
--     Lowering allowance only changes the value balance refills TO at the
--     start of each new cycle.
--   • `resets_at` shortened via least(...) so users with <14 days left keep
--     their existing schedule (we never EXTEND a cycle).
--   • All three RPCs that hardcoded `interval '30 days'` are recreated to
--     use `'14 days'`. Replacing functions is non-destructive — Supabase
--     doesn't drop dependent permissions on CREATE OR REPLACE.

-- ─── (1) Column defaults ────────────────────────────────────────────────────
alter table public.user_credits
  alter column balance set default 1200,
  alter column monthly_allowance set default 1200;

-- ─── (2) Existing rows: lower allowance + shorten cycle ─────────────────────
update public.user_credits
   set monthly_allowance = 1200,
       resets_at = least(resets_at, now() + interval '14 days'),
       updated_at = now();

-- ─── (3) Recreate deduct_credits_atomic with 14-day cycle ───────────────────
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
  -- Ensure row exists (individual 14-day cycle starting from first use).
  insert into public.user_credits (user_id, resets_at)
  values (p_user_id, now() + interval '14 days')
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
    v_resets_at := v_resets_at + interval '14 days';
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

-- ─── (4) Recreate grant_feedback_survey_reward with 14-day cycle ────────────
create or replace function public.grant_feedback_survey_reward(
  p_user_id uuid,
  p_segment text,
  p_primary_use_case text,
  p_used_features text[],
  p_problem_severity smallint,
  p_value_clarity smallint,
  p_interview_helpfulness smallint,
  p_persona_fit smallint,
  p_voice_naturalness smallint,
  p_latency_acceptability smallint,
  p_reuse_intent smallint,
  p_nps smallint,
  p_willingness_to_pay text,
  p_likely_share_channel text,
  p_most_useful text,
  p_biggest_blocker text,
  p_desired_feature text,
  p_testimonial text,
  p_consent_to_quote boolean,
  p_metadata jsonb default '{}'::jsonb
) returns table (
  survey_id uuid,
  already_submitted boolean,
  credits_awarded int,
  balance_after int,
  resets_at timestamptz
) as $$
declare
  v_survey_id uuid;
  v_balance int;
  v_allowance int;
  v_resets_at timestamptz;
  v_reward int := 500;
begin
  insert into public.user_credits (user_id, resets_at)
  values (p_user_id, now() + interval '14 days')
  on conflict (user_id) do nothing;

  insert into public.user_feedback_surveys (
    user_id, segment, primary_use_case, used_features,
    problem_severity, value_clarity, interview_helpfulness,
    persona_fit, voice_naturalness, latency_acceptability,
    reuse_intent, nps, willingness_to_pay, likely_share_channel,
    most_useful, biggest_blocker, desired_feature,
    testimonial, consent_to_quote, credit_awarded, metadata
  ) values (
    p_user_id, p_segment, p_primary_use_case,
    coalesce(p_used_features, '{}'::text[]),
    p_problem_severity, p_value_clarity, p_interview_helpfulness,
    p_persona_fit, p_voice_naturalness, p_latency_acceptability,
    p_reuse_intent, p_nps, p_willingness_to_pay, p_likely_share_channel,
    p_most_useful, p_biggest_blocker, p_desired_feature,
    nullif(trim(coalesce(p_testimonial, '')), ''),
    coalesce(p_consent_to_quote, false),
    v_reward, coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (user_id) do nothing
  returning id into v_survey_id;

  select balance, monthly_allowance, user_credits.resets_at
    into v_balance, v_allowance, v_resets_at
    from public.user_credits
    where user_id = p_user_id
    for update;

  while v_resets_at <= now() loop
    v_balance := v_allowance;
    v_resets_at := v_resets_at + interval '14 days';
  end loop;

  if v_survey_id is null then
    select id into v_survey_id
      from public.user_feedback_surveys
      where user_id = p_user_id;
    return query select v_survey_id, true, 0, v_balance, v_resets_at;
    return;
  end if;

  v_balance := v_balance + v_reward;

  update public.user_credits
    set balance = v_balance,
        resets_at = v_resets_at,
        updated_at = now()
    where user_id = p_user_id;

  insert into public.credit_ledger (
    user_id, operation, credits_charged, balance_after, metadata
  ) values (
    p_user_id, 'feedback_reward', -v_reward, v_balance,
    jsonb_build_object(
      'survey_id', v_survey_id,
      'source', 'profile_feedback_form',
      'credits_granted', v_reward
    ) || coalesce(p_metadata, '{}'::jsonb)
  );

  return query select v_survey_id, false, v_reward, v_balance, v_resets_at;
end;
$$ language plpgsql security definer;

revoke all on function public.grant_feedback_survey_reward(
  uuid, text, text, text[], smallint, smallint, smallint, smallint, smallint,
  smallint, smallint, smallint, text, text, text, text, text, text, boolean, jsonb
) from public, anon, authenticated;

grant execute on function public.grant_feedback_survey_reward(
  uuid, text, text, text[], smallint, smallint, smallint, smallint, smallint,
  smallint, smallint, smallint, text, text, text, text, text, text, boolean, jsonb
) to service_role;

-- ─── (5) Recreate reward_referral_activation with 14-day cycle ──────────────
-- Identical body to the original except `interval '30 days'` → `'14 days'`
-- on the two initial-insert lines. The function is security definer; we
-- re-grant service_role at the bottom (CREATE OR REPLACE preserves grants
-- but be explicit to avoid surprises).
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
  v_monthly_cap int := 10;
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

revoke all on function public.reward_referral_activation(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.reward_referral_activation(uuid, text, jsonb) to service_role;
