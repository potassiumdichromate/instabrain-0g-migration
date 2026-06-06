-- v4.11 (2026-04-29) — in-app user feedback survey + one-time 500 credit reward.
--
-- Competition fit:
--   - Execution/GTM/traction judging needs real user evidence, not only app logs.
--   - This table captures pain severity, value clarity, reuse intent, NPS,
--     willingness-to-pay, sharing channel, and quotable feedback.
--   - Reward is granted atomically through a service-role-only RPC so each user
--     can receive the 500 credit bonus exactly once.

create extension if not exists pgcrypto;

create table if not exists public.user_feedback_surveys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  segment text not null,
  primary_use_case text not null,
  used_features text[] not null default '{}'::text[],
  problem_severity smallint not null check (problem_severity between 1 and 5),
  value_clarity smallint not null check (value_clarity between 1 and 5),
  interview_helpfulness smallint not null check (interview_helpfulness between 1 and 5),
  persona_fit smallint not null check (persona_fit between 1 and 5),
  voice_naturalness smallint not null check (voice_naturalness between 1 and 5),
  latency_acceptability smallint not null check (latency_acceptability between 1 and 5),
  reuse_intent smallint not null check (reuse_intent between 1 and 5),
  nps smallint not null check (nps between 0 and 10),
  willingness_to_pay text not null,
  likely_share_channel text not null,
  most_useful text not null,
  biggest_blocker text not null,
  desired_feature text not null,
  testimonial text,
  consent_to_quote boolean not null default false,
  credit_awarded int not null default 500,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_feedback_surveys_user_once unique (user_id)
);

create index if not exists ufs_created_idx
  on public.user_feedback_surveys (created_at desc);

create index if not exists ufs_wtp_idx
  on public.user_feedback_surveys (willingness_to_pay);

create index if not exists ufs_nps_idx
  on public.user_feedback_surveys (nps desc);

alter table public.user_feedback_surveys enable row level security;

drop policy if exists "ufs_read_own" on public.user_feedback_surveys;
create policy "ufs_read_own"
  on public.user_feedback_surveys for select
  using (auth.uid() = user_id);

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
  values (p_user_id, now() + interval '30 days')
  on conflict (user_id) do nothing;

  insert into public.user_feedback_surveys (
    user_id,
    segment,
    primary_use_case,
    used_features,
    problem_severity,
    value_clarity,
    interview_helpfulness,
    persona_fit,
    voice_naturalness,
    latency_acceptability,
    reuse_intent,
    nps,
    willingness_to_pay,
    likely_share_channel,
    most_useful,
    biggest_blocker,
    desired_feature,
    testimonial,
    consent_to_quote,
    credit_awarded,
    metadata
  ) values (
    p_user_id,
    p_segment,
    p_primary_use_case,
    coalesce(p_used_features, '{}'::text[]),
    p_problem_severity,
    p_value_clarity,
    p_interview_helpfulness,
    p_persona_fit,
    p_voice_naturalness,
    p_latency_acceptability,
    p_reuse_intent,
    p_nps,
    p_willingness_to_pay,
    p_likely_share_channel,
    p_most_useful,
    p_biggest_blocker,
    p_desired_feature,
    nullif(trim(coalesce(p_testimonial, '')), ''),
    coalesce(p_consent_to_quote, false),
    v_reward,
    coalesce(p_metadata, '{}'::jsonb)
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
    v_resets_at := v_resets_at + interval '30 days';
  end loop;

  if v_survey_id is null then
    select id
      into v_survey_id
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
    user_id,
    operation,
    credits_charged,
    balance_after,
    metadata
  ) values (
    p_user_id,
    'feedback_reward',
    -v_reward,
    v_balance,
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
