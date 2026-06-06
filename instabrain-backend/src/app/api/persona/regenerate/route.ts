/**
 * POST /api/persona/regenerate
 *
 * Regenerate creator_personas.base_system_prompt from the user's CURRENT
 * voice_signature + memories + profile, without forcing a recalibration.
 *
 * Use cases:
 *   • User already calibrated under the old instabrain prompt; just refresh.
 *   • Memories grew significantly — re-derive recall hooks.
 *   • Manual "重訓 persona" button in Profile.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';
import { generatePersonaPrompt } from '@/lib/coaching/personaPrompt';

export const maxDuration = 30;

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = getServiceClient();

  const [
    { data: userProfile },
    { data: signature },
    { data: memories },
  ] = await Promise.all([
    supabase.from('users').select('display_name, interests').eq('id', user.id).single(),
    supabase.from('voice_signatures').select('*').eq('creator_id', user.id).maybeSingle(),
    supabase
      .from('mind_post_memories')
      .select('memory_type, content, importance')
      .eq('user_id', user.id)
      .order('importance', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  if (!signature) {
    return NextResponse.json(
      { error: 'No voice signature yet. Run calibration first.' },
      { status: 400 },
    );
  }

  const personaPrompt = await generatePersonaPrompt({
    displayName: (userProfile?.display_name as string) ?? null,
    interests: (userProfile?.interests as string[]) ?? null,
    bigFive: signature.big_five ?? null,
    paceProfile: signature.pace_profile ?? null,
    energyArc: signature.energy_arc ?? null,
    topMemories: (memories ?? []).map((m) => ({
      type: m.memory_type as string,
      content: m.content as string,
      importance: Number(m.importance) || 0,
    })),
  });

  if (!personaPrompt) {
    return NextResponse.json({ error: 'Persona generation failed' }, { status: 500 });
  }

  // creator_personas.persona_profile is NOT NULL with no default. Plain
  // upsert validates NOT NULL during INSERT before ON CONFLICT can fire,
  // so we must check-then-write: UPDATE if row exists (preserves the
  // legacy persona_profile blob), INSERT with `{}` if it doesn't.
  const { data: existing } = await supabase
    .from('creator_personas')
    .select('id')
    .eq('user_id', user.id)
    .maybeSingle();

  const now = new Date().toISOString();
  const meta = {
    base_system_prompt: personaPrompt,
    source: 'mirror_regenerate',
    confidence: 0.6,
    last_tuned_at: now,
    last_updated_at: now,
    updated_at: now,
  };

  const { error: writeErr } = existing
    ? await supabase.from('creator_personas').update(meta).eq('user_id', user.id)
    : await supabase.from('creator_personas').insert({
        user_id: user.id,
        persona_profile: {},
        ...meta,
      });

  if (writeErr) {
    return NextResponse.json({ error: writeErr.message }, { status: 500 });
  }

  return NextResponse.json({ persona_prompt: personaPrompt });
}
