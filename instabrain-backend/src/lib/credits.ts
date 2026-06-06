/**
 * Credit system — unified ledger replacing the per-pipeline cost-guard.
 *
 * 1 credit = $0.001 underlying cost. Default monthly allowance: 2000 credits
 * ($1.00/mo/user). Atomic deduction via `deduct_credits_atomic` RPC (migration
 * 20260417_memory_and_credits). Individual 30-day cycle per user (no global
 * cron reset — auto-refill when RPC sees `resets_at <= now()`).
 *
 * Usage in a route:
 *
 *   try {
 *     const { balance_after } = await chargeCredits({
 *       userId, operation: 'caption_flash', amount: COST.caption_flash,
 *     });
 *     // ... do the work
 *     return NextResponse.json(payload, {
 *       headers: { 'X-Credits-Remaining': String(balance_after) },
 *     });
 *   } catch (e) {
 *     if (e instanceof InsufficientCreditsError) {
 *       return NextResponse.json(
 *         { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
 *         { status: 402 },
 *       );
 *     }
 *     throw e;
 *   }
 */

import { createApiSupabase, createServiceSupabase } from '@/lib/supabase-api';

/** Operation → credit cost map. Keep in sync with mirror-app/lib/voice.ts. */
export const CREDIT_COST = {
  caption_flash: 6,        // Gemini 2.5 Flash audio caption
  caption_pro: 17,         // Gemini 2.5 Pro audio caption (cold-start)
  memory_extract: 1,       // Layer-3 → Layer-2 extraction
  memory_recall: 1,        // pgvector + Gemini selector (rounded up from 0.1)
  kg_update: 6,            // persona_knowledge_graph + Big Five refresh
  tts_per_1k_chars: 10,    // Fish Audio S2 playback (bill ceil(chars/1000))
  voice_clone: 50,         // Fish Audio voice clone retrain
  scenario_optimize: 8,    // L1 rewrite + L2 bracket tag injection
  profile_parse: 4,        // Gemini Flash parses NL "面試目標" → structured profile
  resume_parse: 4,         // Gemini Flash parses pasted resume / LinkedIn → summary + skills
  draft_generate: 4,       // Gemini Flash drafts a 60-90s answer from interview profile
  followup_question: 2,    // Gemini Flash generates a single follow-up question
  interview_compare: 2,    // Compare two takes for delta tips (v3 critique mode)
  interview_report: 4,     // Generate end-of-session report (v3)
  interview_playback: 1,   // Classify "hear advice vs optimized + language" and prep spoken text
  character_generate: 5,   // v4.10: Gemini Flash → MirrorCharacter schema (avatar customization)
  report_page_process: 3, // v4.11: Gemini Flash optimize + translate one report page
} as const;

export type CreditOperation = keyof typeof CREDIT_COST;

export class InsufficientCreditsError extends Error {
  constructor(
    public readonly balance: number,
    public readonly resets_at: string,
    public readonly required: number,
  ) {
    super(`INSUFFICIENT_CREDITS (balance=${balance}, required=${required})`);
    this.name = 'InsufficientCreditsError';
  }
}

export interface ChargeResult {
  balance_after: number;
  resets_at: string;
}

export async function chargeCredits(opts: {
  userId: string;
  operation: string;       // accepts CreditOperation or free-form for ad hoc ops
  amount: number;
  metadata?: Record<string, unknown>;
}): Promise<ChargeResult> {
  const supabase = createApiSupabase();
  const { data, error } = await supabase.rpc('deduct_credits_atomic', {
    p_user_id: opts.userId,
    p_operation: opts.operation,
    p_amount: opts.amount,
    p_metadata: opts.metadata ?? {},
  });

  if (error) {
    // Postgres RAISE EXCEPTION 'INSUFFICIENT_CREDITS' surfaces as error with
    // message containing that token and detail containing {balance, resets_at}.
    if (/INSUFFICIENT_CREDITS/.test(error.message)) {
      const detail = parseDetail(error.details ?? error.message);
      throw new InsufficientCreditsError(
        detail?.balance ?? 0,
        detail?.resets_at ?? new Date().toISOString(),
        opts.amount,
      );
    }
    throw new Error(`chargeCredits RPC failed: ${error.message}`);
  }

  const row = Array.isArray(data) ? data[0] : data;
  return {
    balance_after: row.balance_after as number,
    resets_at: row.resets_at as string,
  };
}

function parseDetail(raw: string): { balance?: number; resets_at?: string } | null {
  // Postgres attaches JSON via USING DETAIL = ...
  // Supabase surfaces it in error.details on newer versions; fall back to
  // regex-extract from message for older deployments.
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{.*\}/);
    if (!match) return null;
    try { return JSON.parse(match[0]); } catch { return null; }
  }
}

/**
 * Refund a previously-charged operation when downstream work failed (Gemini
 * timed out, storage write blew up, etc). Best-effort: no atomic guard since
 * refunds are rare and the worst-case race only adds at most one duplicate
 * credit, which we'd rather suffer than charge a user for nothing.
 *
 * Always writes an audit row to credit_ledger so the refund is traceable
 * (operation prefixed `refund:` + negative credits_charged).
 */
export async function refundCredits(opts: {
  userId: string;
  operation: string;
  amount: number;
  reason: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const supabase = createServiceSupabase();
  const { data: row, error: readErr } = await supabase
    .from('user_credits')
    .select('balance')
    .eq('user_id', opts.userId)
    .single();
  if (readErr || !row) {
    console.warn('[refundCredits] could not read balance:', readErr?.message);
    return;
  }
  const newBalance = (row.balance as number) + opts.amount;
  const { error: updErr } = await supabase
    .from('user_credits')
    .update({ balance: newBalance })
    .eq('user_id', opts.userId);
  if (updErr) {
    console.warn('[refundCredits] balance update failed:', updErr.message);
    return;
  }
  await supabase.from('credit_ledger').insert({
    user_id: opts.userId,
    operation: `refund:${opts.operation}`,
    credits_charged: -opts.amount,
    balance_after: newBalance,
    metadata: { ...(opts.metadata ?? {}), reason: opts.reason },
  });
}

export async function getCreditBalance(userId: string): Promise<{
  balance: number;
  monthly_allowance: number;
  resets_at: string;
  plan: 'free' | 'pro' | 'unlimited';
}> {
  // Service-role: bypass RLS. Caller must have authenticated via getAuthedUser.
  const supabase = createServiceSupabase();

  // Ensure a row exists (idempotent; matches RPC behavior).
  await supabase
    .from('user_credits')
    .upsert(
      // v4.12: cycle length 30d → 14d to match deduct_credits_atomic + the
      // grant_feedback_survey_reward RPC. If you bump this back up, also
      // update the two `interval '14 days'` sites in those RPCs or balances
      // will refill on inconsistent schedules.
      { user_id: userId, resets_at: new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString() },
      { onConflict: 'user_id', ignoreDuplicates: true },
    );

  const { data, error } = await supabase
    .from('user_credits')
    .select('balance, monthly_allowance, resets_at, plan')
    .eq('user_id', userId)
    .single();

  if (error || !data) {
    throw new Error(`getCreditBalance failed: ${error?.message ?? 'no row'}`);
  }
  return {
    balance: data.balance as number,
    monthly_allowance: data.monthly_allowance as number,
    resets_at: data.resets_at as string,
    plan: data.plan as 'free' | 'pro' | 'unlimited',
  };
}
