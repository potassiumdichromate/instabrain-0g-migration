/**
 * POST /api/voice/signature/refresh
 *
 * Source plan: ../../../../../../instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §5.2
 *
 * Refresh logic:
 *   1. Auth via Bearer (or accept service-role key for cron — see below).
 *   2. Fetch the last 7 voice_captions rows for the creator.
 *   3. Aggregate into pace_profile / energy_arc / canonical_tag_distribution.
 *   4. Concatenate tagged transcripts and run Big Five scoring (Phase 1:
 *      single Gemini Flash call. Phase 4: ensemble of 3 LLMs).
 *   5. Upsert into voice_signatures.
 *
 * Cron will call this with `force: true` for any creator who has ≥1 new
 * caption since last_refreshed_at. The cron route is created in Phase 3
 * (vercel.json + app/api/cron/voice-signature-refresh).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';
import { aggregateCaptions, concatTaggedTranscripts, type CaptionRow } from '@/lib/voice/aggregate';
import { scoreBigFive } from '@/lib/voice/big-five';
import { generatePersonaPrompt } from '@/lib/coaching/personaPrompt';

// Big Five scoring via Gemini can take 15-30s on top of DB reads.
export const maxDuration = 60;

const REFRESH_WINDOW = 7;

export async function POST(req: NextRequest) {
  // 1. Auth — accept either Bearer (creator self-refresh) or service role (cron).
  const authedUser = await getAuthedUser(req);

  let body: { creator_id?: string; force?: boolean };
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  // Cron path: pass `creator_id` + service role header
  const isCronCall = isServiceRoleCall(req);
  const targetCreatorId =
    isCronCall && typeof body.creator_id === 'string'
      ? body.creator_id
      : authedUser?.id;

  if (!targetCreatorId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  // 1.5 Evidence gate (added 2026-04-23) — when called with force=false
  // (the auto fire-and-forget path from each chat caption), short-circuit
  // and return cached signature unless the creator has accumulated enough
  // NEW captions since the last refresh to warrant rerunning the
  // expensive Big Five inference. Prevents burning credits on every
  // caption while still letting signature drift naturally over time.
  const EVIDENCE_THRESHOLD_NEW_CAPTIONS = 5;
  if (body.force !== true) {
    const { data: existingSig } = await supabase
      .from('voice_signatures')
      .select('*, last_refreshed_at')
      .eq('creator_id', targetCreatorId)
      .maybeSingle();
    if (existingSig?.last_refreshed_at) {
      const { count: newCaptionCount } = await supabase
        .from('voice_captions')
        .select('*', { count: 'exact', head: true })
        .eq('creator_id', targetCreatorId)
        // Fast transcript rows are for latency only; they intentionally lack
        // acoustic tags, so counting them would trigger low-quality signature
        // refreshes and slowly dilute the user's personality profile.
        .not('prompt_version', 'like', 'fast-transcript%')
        .gt('created_at', existingSig.last_refreshed_at);
      if ((newCaptionCount ?? 0) < EVIDENCE_THRESHOLD_NEW_CAPTIONS) {
        // Cache hit — signature still fresh enough.
        return NextResponse.json({
          ...existingSig,
          _cache: {
            served_from_cache: true,
            new_captions_since_refresh: newCaptionCount ?? 0,
            threshold: EVIDENCE_THRESHOLD_NEW_CAPTIONS,
          },
        });
      }
    }
  }

  // 2. Fetch last N captions, filtering out garbage (< 5s clips or near-empty
  // transcripts that would just dilute the aggregate stats).
  const { data: rows, error: fetchError } = await supabase
    .from('voice_captions')
    .select(
      'audio_duration_sec, canonical_tags, events, style_signature, tagged_transcript, plain_transcript'
    )
    .eq('creator_id', targetCreatorId)
    .not('prompt_version', 'like', 'fast-transcript%')
    .gte('audio_duration_sec', 5)
    .order('created_at', { ascending: false })
    .limit(REFRESH_WINDOW);

  if (fetchError) {
    return NextResponse.json(
      { error: `Caption fetch failed: ${fetchError.message}` },
      { status: 500 }
    );
  }
  if (!rows || rows.length === 0) {
    return NextResponse.json(
      { error: 'No captions to aggregate yet' },
      { status: 404 }
    );
  }

  // 3. Aggregate (pure)
  const captionRows: CaptionRow[] = rows.map((r) => ({
    creator_id: targetCreatorId,
    audio_duration_sec: Number(r.audio_duration_sec) || 0,
    canonical_tags: (r.canonical_tags as Record<string, number>) ?? {},
    events: (r.events as CaptionRow['events']) ?? [],
    style_signature: (r.style_signature as CaptionRow['style_signature']) ?? null,
    tagged_transcript: (r.tagged_transcript as string) ?? '',
    plain_transcript: (r.plain_transcript as string) ?? '',
  }));

  const aggregated = aggregateCaptions(targetCreatorId, captionRows);

  // 4. Big Five — Phase 1 single Gemini Flash call.
  //    Phase 4 swap: replace `scoreBigFive` with `scoreBigFiveEnsemble`.
  const transcripts = concatTaggedTranscripts(captionRows);
  let bigFive;
  try {
    bigFive = await scoreBigFive(transcripts);
  } catch (e) {
    console.error('[voice/signature/refresh] Big Five scoring failed:', e);
    return NextResponse.json(
      { error: `Big Five scoring failed: ${(e as Error).message}` },
      { status: 500 }
    );
  }

  // 5. Upsert
  const upsertPayload = {
    ...aggregated,
    big_five: bigFive.big_five,
    big_five_rationale: bigFive.big_five_rationale,
    big_five_convergence: bigFive.big_five_convergence,
    big_five_models: bigFive.big_five_models,
    last_refreshed_at: new Date().toISOString(),
  };

  const { error: upsertError } = await supabase
    .from('voice_signatures')
    .upsert(upsertPayload, { onConflict: 'creator_id' });

  if (upsertError) {
    return NextResponse.json(
      { error: `Signature upsert failed: ${upsertError.message}` },
      { status: 500 }
    );
  }

  // 6. Auto-clone voice if creator doesn't have one yet
  let voiceId: string | null = null;
  const { data: userRow } = await supabase
    .from('users')
    .select('voice_id')
    .eq('id', targetCreatorId)
    .single();

  if (!userRow?.voice_id) {
    try {
      // Multi-sample clone: Fish trains better on 3-5 reference clips than
      // on a single longest one. The previous "pick longest" approach was
      // throwing away 4 of 5 calibration recordings and producing weaker
      // (more Mainland-biased) voice clones because Fish only had one
      // accent data-point to anchor on. Now we pull the top 5 clips that
      // are ≥5s long, attach matching transcripts (Fish docs: passing
      // texts[] alongside voices[] improves pronunciation learning), and
      // turn on enhance_audio_quality so iPhone room noise gets denoised
      // before training. Net effect: clone keeps Taiwan register more
      // reliably across formal/casual text.
      const { data: clips } = await supabase
        .from('voice_captions')
        .select('audio_url, audio_duration_sec, plain_transcript')
        .eq('creator_id', targetCreatorId)
        .gte('audio_duration_sec', 5)
        .order('audio_duration_sec', { ascending: false })
        .limit(5);

      const usableClips = (clips ?? []).filter((c) => c.audio_url);
      if (usableClips.length > 0) {
        const fishApiKey = process.env.FISH_AUDIO_API_KEY;
        if (fishApiKey) {
          const fishForm = new FormData();
          // Append each clip + its transcript as a parallel pair. FormData
          // supports duplicate keys (multipart array semantics).
          let appended = 0;
          for (const clip of usableClips) {
            const { data: audioFile } = await supabase.storage
              .from('voice-captions')
              .download(clip.audio_url);
            if (!audioFile) continue;
            fishForm.append(
              'voices',
              new Blob([await audioFile.arrayBuffer()], { type: 'audio/mp4' }),
              `voice_sample_${appended}.m4a`,
            );
            // Transcripts are best-effort — empty string if missing keeps
            // the index alignment voices[i] ↔ texts[i] intact.
            fishForm.append('texts', (clip.plain_transcript ?? '').slice(0, 2000));
            appended++;
          }
          fishForm.append('title', `Instabrain Creator ${targetCreatorId.slice(0, 8)}`);
          fishForm.append('visibility', 'private');
          fishForm.append('type', 'tts');
          fishForm.append('train_mode', 'fast');
          fishForm.append('enhance_audio_quality', 'true');

          if (appended > 0) {
            const fishRes = await fetch('https://api.fish.audio/model', {
              method: 'POST',
              headers: { Authorization: `Bearer ${fishApiKey}` },
              body: fishForm,
            });
            if (fishRes.ok) {
              const fishResult = await fishRes.json();
              voiceId = fishResult._id || fishResult.id;
              await supabase
                .from('users')
                .update({ voice_id: voiceId })
                .eq('id', targetCreatorId);
            } else {
              const errText = await fishRes.text().catch(() => '');
              console.warn('[voice/signature/refresh] Fish clone failed:', fishRes.status, errText);
            }
          }
        }
      }
    } catch (e) {
      // Voice clone is best-effort — don't fail the signature refresh
      console.error('[voice/signature/refresh] auto-clone failed:', e);
    }
  } else {
    voiceId = userRow.voice_id;
  }

  // Auto-regenerate persona prompt so Mirror's personality understanding
  // stays in sync with the freshly updated voice signature + any new memories.
  // Best-effort: a failure here must not block the signature response.
  try {
    const [{ data: userProfile }, { data: memories }] = await Promise.all([
      supabase.from('users').select('display_name, interests').eq('id', targetCreatorId).single(),
      supabase
        .from('mind_post_memories')
        .select('memory_type, content, importance')
        .eq('user_id', targetCreatorId)
        .order('importance', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(10),
    ]);

    const personaPrompt = await generatePersonaPrompt({
      displayName: (userProfile?.display_name as string) ?? null,
      interests: (userProfile?.interests as string[]) ?? null,
      bigFive: bigFive.big_five,
      paceProfile: (aggregated.pace_profile as string) ?? null,
      energyArc: (aggregated.energy_arc as string) ?? null,
      topMemories: (memories ?? []).map((m) => ({
        type: m.memory_type as string,
        content: m.content as string,
        importance: Number(m.importance) || 0,
      })),
    });

    if (personaPrompt) {
      const { data: existing } = await supabase
        .from('creator_personas')
        .select('id')
        .eq('user_id', targetCreatorId)
        .maybeSingle();

      const now = new Date().toISOString();
      const personaMeta = {
        base_system_prompt: personaPrompt,
        source: 'auto_signature_refresh',
        confidence: 0.6,
        last_tuned_at: now,
        last_updated_at: now,
        updated_at: now,
      };

      if (existing) {
        await supabase.from('creator_personas').update(personaMeta).eq('user_id', targetCreatorId);
      } else {
        await supabase.from('creator_personas').insert({
          user_id: targetCreatorId,
          persona_profile: {},
          ...personaMeta,
        });
      }
    }
  } catch (e) {
    console.error('[voice/signature/refresh] auto-persona-regen failed:', e);
  }

  return NextResponse.json({
    creator_id: targetCreatorId,
    sample_count: aggregated.sample_count,
    pace_profile: aggregated.pace_profile,
    energy_arc: aggregated.energy_arc,
    big_five: bigFive.big_five,
    voice_id: voiceId,
    refreshed_at: upsertPayload.last_refreshed_at,
  });
}

/**
 * Detect cron / service-role calls. The cron route (Phase 3) will pass the
 * service role key as a Bearer token; we cross-check it against the env var
 * before honouring `creator_id` from the body.
 */
function isServiceRoleCall(req: Request): boolean {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization');
  if (!header || !header.toLowerCase().startsWith('bearer ')) return false;
  const token = header.slice(7).trim();
  return Boolean(token) && token === process.env.SUPABASE_SERVICE_ROLE_KEY;
}
