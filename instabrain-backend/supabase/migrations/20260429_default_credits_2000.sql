-- v4.10 (2026-04-29) — bump default monthly credit allowance from 1000 → 2000.
--
-- Motivation: 1000 credits ≈ 8-12 interview turns (each shadow rewrite is 8c +
-- TTS), which felt tight for users completing a full mock interview + a few
-- followups. 2000 gives a comfortable single-session budget on the free plan.
--
-- Two-part change:
--   (1) Bump column defaults so NEW user_credits rows initialize at 2000.
--   (2) Top up EXISTING free-plan users so balance/allowance >= 2000 (don't
--       lower anyone — paid plans / manual grants stay where they are).

alter table public.user_credits
  alter column balance set default 2000,
  alter column monthly_allowance set default 2000;

-- Bring existing free-tier users up to the new floor without overwriting
-- bigger balances (e.g. paid users, manual grants, refunds).
update public.user_credits
   set balance = greatest(balance, 2000),
       monthly_allowance = greatest(monthly_allowance, 2000),
       updated_at = now()
 where plan = 'free';
