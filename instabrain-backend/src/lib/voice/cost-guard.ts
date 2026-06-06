/**
 * Per-creator monthly spend cap for the Gemini audio captioning pipeline.
 *
 * Source: ../instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §9
 *
 * Hard cap of $0.50/creator/month → at 1,000 creators that's $500/month
 * worst-case platform spend. The cap is a tripwire, not a budgeting tool —
 * if it ever fires, investigate (rogue client, infinite loop, abuse).
 */

import { createApiSupabase } from '@/lib/supabase-api';
import type { GeminiAudioModel } from './types';

export const PER_CREATOR_MONTHLY_BUDGET_USD = 0.5;

/** Sticker price per audio clip — must match `scripts/validate-gemini-audio-captioning.ts`. */
export const COST_PER_CLIP: Readonly<Record<GeminiAudioModel, number>> = {
  'gemini-2.5-pro': 0.017,
  'gemini-2.5-flash': 0.006,
};

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export class BudgetExceededError extends Error {
  constructor(
    public readonly creatorId: string,
    public readonly currentSpend: number,
    public readonly attempted: number
  ) {
    super(
      `Voice caption monthly budget exceeded for creator ${creatorId}: ` +
        `$${currentSpend.toFixed(4)} spent in last 30d, ` +
        `attempted +$${attempted.toFixed(4)} (cap $${PER_CREATOR_MONTHLY_BUDGET_USD}).`
    );
    this.name = 'BudgetExceededError';
  }
}

/**
 * Throws BudgetExceededError if the creator's last-30-day spend plus the
 * estimated new call would exceed the per-creator monthly cap. Otherwise
 * returns the current spend total so callers can include it in metrics.
 */
export async function assertBudget(
  creatorId: string,
  estimatedCost: number
): Promise<{ currentSpend: number }> {
  const supabase = createApiSupabase();
  const since = new Date(Date.now() - THIRTY_DAYS_MS).toISOString();

  const { data, error } = await supabase
    .from('voice_captions')
    .select('cost_usd')
    .eq('creator_id', creatorId)
    .gte('created_at', since);

  if (error) {
    // Don't fail-open silently — surface the DB error so the route returns 500.
    throw new Error(`Budget query failed: ${error.message}`);
  }

  const currentSpend = (data ?? []).reduce(
    (sum, row) => sum + (Number(row.cost_usd) || 0),
    0
  );
  if (currentSpend + estimatedCost > PER_CREATOR_MONTHLY_BUDGET_USD) {
    throw new BudgetExceededError(creatorId, currentSpend, estimatedCost);
  }
  return { currentSpend };
}
