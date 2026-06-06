/**
 * POST /api/calibration/finalize
 *
 * 對話式校準完成 5 輪後，由 client 觸發。
 * 在這個 endpoint 內順序執行：
 *   1. /api/voice/signature/refresh 內部邏輯（aggregate + Big Five）
 *   2. /api/voice/clone-from-storage 內部邏輯（Fish Audio clone）
 * 然後一次回傳 voice_signature row 給 client 顯示在 result modal。
 *
 * 用 fetch 串接同伺服器內部 endpoint 是最簡單但浪費一次 cold-start；
 * 這邊直接 inline 兩個函數的核心邏輯避免額外 round-trip。
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';
import { aggregateCaptions, concatTaggedTranscripts, type CaptionRow } from '@/lib/voice/aggregate';
import { scoreBigFive } from '@/lib/voice/big-five';
import { generatePersonaPrompt } from '@/lib/coaching/personaPrompt';

export const maxDuration = 60;

const REFRESH_WINDOW = 7;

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

  // Read optional UI locale from body — drives persona prompt language.
  let body: { locale?: 'en' | 'zh-TW' | 'ja' } = {};
  try { body = await req.json(); } catch { /* empty body OK */ }
  const locale: 'en' | 'zh-TW' | 'ja' =
    body.locale === 'en' ? 'en'
    : body.locale === 'ja' ? 'ja'
    : 'zh-TW';

  const supabase = getServiceClient();

  // 1. Pull recent captions for aggregation
  const { data: rows, error: fetchErr } = await supabase
    .from('voice_captions')
    .select('audio_duration_sec, canonical_tags, events, style_signature, tagged_transcript, plain_transcript, audio_url, id')
    .eq('creator_id', user.id)
    .order('created_at', { ascending: false })
    .limit(REFRESH_WINDOW);

  if (fetchErr) {
    return NextResponse.json({ error: `Caption fetch failed: ${fetchErr.message}` }, { status: 500 });
  }
  if (!rows || rows.length === 0) {
    return NextResponse.json({ error: 'No captions to aggregate yet' }, { status: 404 });
  }

  // 2. Aggregate (pure)
  const captionRows: CaptionRow[] = rows.map((r) => ({
    creator_id: user.id,
    audio_duration_sec: Number(r.audio_duration_sec) || 0,
    canonical_tags: (r.canonical_tags as Record<string, number>) ?? {},
    events: (r.events as CaptionRow['events']) ?? [],
    style_signature: (r.style_signature as CaptionRow['style_signature']) ?? null,
    tagged_transcript: (r.tagged_transcript as string) ?? '',
    plain_transcript: (r.plain_transcript as string) ?? '',
  }));
  const aggregated = aggregateCaptions(user.id, captionRows);

  // 3. Big Five — best-effort. If it fails we still upsert pace/arc/tags.
  let bigFive = null as Awaited<ReturnType<typeof scoreBigFive>> | null;
  try {
    const transcripts = concatTaggedTranscripts(captionRows);
    bigFive = await scoreBigFive(transcripts);
  } catch (e) {
    console.error('[calibration/finalize] Big Five failed (non-fatal):', e);
  }

  const upsertPayload = {
    ...aggregated,
    big_five: bigFive?.big_five ?? null,
    big_five_rationale: bigFive?.big_five_rationale ?? null,
    big_five_convergence: bigFive?.big_five_convergence ?? null,
    big_five_models: bigFive?.big_five_models ?? null,
    last_refreshed_at: new Date().toISOString(),
  };

  const { error: sigErr } = await supabase
    .from('voice_signatures')
    .upsert(upsertPayload, { onConflict: 'creator_id' });
  if (sigErr) {
    return NextResponse.json({ error: `Signature upsert failed: ${sigErr.message}` }, { status: 500 });
  }

  // 4. Clone voice if not yet cloned
  const { data: userRow } = await supabase
    .from('users')
    .select('voice_id')
    .eq('id', user.id)
    .single();

  let voiceId: string | null = userRow?.voice_id ?? null;
  if (!voiceId) {
    try {
      const { data: longest } = await supabase
        .from('voice_captions')
        .select('audio_url')
        .eq('creator_id', user.id)
        .order('audio_duration_sec', { ascending: false })
        .limit(1)
        .single();

      if (longest?.audio_url) {
        const { data: file } = await supabase.storage.from('voice-captions').download(longest.audio_url);
        const fishKey = process.env.FISH_AUDIO_API_KEY;
        if (file && fishKey) {
          const fishForm = new FormData();
          fishForm.append('voices', new Blob([await file.arrayBuffer()], { type: 'audio/mp4' }), 'voice_sample.m4a');
          fishForm.append('title', `${user.email?.split('@')[0] ?? 'Mirror'}'s Voice`);
          fishForm.append('visibility', 'private');
          fishForm.append('type', 'tts');
          fishForm.append('train_mode', 'fast');
          const fishRes = await fetch('https://api.fish.audio/model', {
            method: 'POST',
            headers: { Authorization: `Bearer ${fishKey}` },
            body: fishForm,
          });
          if (fishRes.ok) {
            const json = await fishRes.json();
            voiceId = json._id || json.id || null;
            if (voiceId) {
              await supabase.from('users').update({ voice_id: voiceId }).eq('id', user.id);
            }
          }
        }
      }
    } catch (e) {
      console.error('[calibration/finalize] clone failed (non-fatal):', e);
    }
  }

  // 5. Generate Mirror's persona system prompt from voice_signature + memories
  //    + user profile, and write to creator_personas.base_system_prompt.
  //    Best-effort: failing here doesn't fail finalize (signature/clone already
  //    landed). Chat reply has its own fallback when the persona slot is empty.
  let personaPrompt: string | null = null;
  try {
    const [{ data: userProfile }, { data: memories }] = await Promise.all([
      supabase.from('users').select('display_name, interests').eq('id', user.id).single(),
      supabase
        .from('mind_post_memories')
        .select('memory_type, content, importance')
        .eq('user_id', user.id)
        .order('importance', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(10),
    ]);

    personaPrompt = await generatePersonaPrompt({
      displayName: (userProfile?.display_name as string) ?? null,
      interests: (userProfile?.interests as string[]) ?? null,
      bigFive: bigFive?.big_five ?? null,
      paceProfile: aggregated.pace_profile ?? null,
      energyArc: aggregated.energy_arc ?? null,
      topMemories: (memories ?? []).map((m) => ({
        type: m.memory_type as string,
        content: m.content as string,
        importance: Number(m.importance) || 0,
      })),
      locale,
    });

    if (personaPrompt) {
      // creator_personas.persona_profile is NOT NULL with no default —
      // a plain upsert fails NOT NULL validation before ON CONFLICT
      // can fire. Check-then-write so we preserve any legacy
      // persona_profile blob on existing rows.
      const { data: existing } = await supabase
        .from('creator_personas')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();

      const now = new Date().toISOString();
      const meta = {
        base_system_prompt: personaPrompt,
        source: 'mirror_calibration',
        confidence: 0.6,
        last_tuned_at: now,
        last_updated_at: now,
        updated_at: now,
      };

      if (existing) {
        await supabase.from('creator_personas').update(meta).eq('user_id', user.id);
      } else {
        await supabase.from('creator_personas').insert({
          user_id: user.id,
          persona_profile: {},
          ...meta,
        });
      }
    }
  } catch (e) {
    console.error('[calibration/finalize] persona prompt generation failed (non-fatal):', e);
  }

  // 6. Return signature for result modal
  const { data: signature } = await supabase
    .from('voice_signatures')
    .select('*')
    .eq('creator_id', user.id)
    .single();

  return NextResponse.json({
    voice_id: voiceId,
    signature,
    big_five: bigFive?.big_five ?? null,
    sample_count: aggregated.sample_count,
    persona_prompt_generated: Boolean(personaPrompt),
  });
}
