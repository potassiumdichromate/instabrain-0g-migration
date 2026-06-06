import { authedFetch } from './api';
import { supabase } from './supabase';
import type { BigFive, VoiceSignature } from './voice';

export interface CalibrationTurn {
  ai: string;
  user: string;
}

export async function fetchCalibrationQuestion(args: {
  topic: string;
  roundIdx: number;
  history: CalibrationTurn[];
  /** UI locale — backend uses this to select ZH / EN / JA prompt template. */
  locale?: 'en' | 'zh-TW' | 'ja';
}) {
  return authedFetch<{ question: string; roundIdx: number; totalRounds: number }>({
    path: '/api/calibration/next-question',
    body: args,
  });
}

/** Regenerate base_system_prompt from current signature + memories,
 *  without forcing a new 5-round calibration. */
export async function regeneratePersona() {
  return authedFetch<{ persona_prompt: string }>({
    path: '/api/persona/regenerate',
    method: 'POST',
    body: {},
  });
}

export async function finalizeCalibration(locale?: 'en' | 'zh-TW' | 'ja') {
  // Body carries locale → drives generated persona prompt language.
  return authedFetch<{
    voice_id: string | null;
    signature: VoiceSignature | null;
    big_five: BigFive | null;
    sample_count: number;
  }>({
    path: '/api/calibration/finalize',
    method: 'POST',
    body: { locale },
  });
}

/** Wipes the user's voice clone + signature so the next visit re-enters calibration. */
export async function resetVoiceSignature() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  // Order matters: drop signature first (FK-free, just a row), then clear voice_id.
  const { error: sigErr } = await supabase
    .from('voice_signatures')
    .delete()
    .eq('creator_id', user.id);
  if (sigErr) throw new Error(`signature delete: ${sigErr.message}`);

  const { error: userErr } = await supabase
    .from('users')
    .update({ voice_id: null })
    .eq('id', user.id);
  if (userErr) throw new Error(`users.voice_id clear: ${userErr.message}`);
}

/** Pull existing cold-start captions to support resume-without-rerecord. */
export async function fetchSavedColdStartCaptions(limit = 5) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase
    .from('voice_captions')
    .select('id, plain_transcript, audio_duration_sec, created_at')
    .eq('creator_id', user.id)
    .in('mode', ['cold-start', 'create'])
    .not('plain_transcript', 'is', null)
    .order('created_at', { ascending: false })
    .limit(limit);
  return (data ?? []).reverse();
}
