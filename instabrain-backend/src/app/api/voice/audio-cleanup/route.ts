/**
 * POST /api/voice/audio-cleanup — daily cron.
 *
 * Deletes raw audio files from `voice-captions` Storage that are >24h old.
 * Caption metadata (transcript, tags, events) is PRESERVED — those are
 * already a lossless symbolic representation; the original m4a is no longer
 * needed once Gemini has captioned it.
 *
 * Effect: per-user steady-state storage drops from ~10 GB/year to ~3 MB/year.
 *
 * Auth: CRON_SECRET bearer token (Vercel Cron auto-attaches).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 300;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 500;

export async function POST(req: NextRequest) {
  const expected = `Bearer ${process.env.CRON_SECRET ?? ''}`;
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createServiceSupabase();
  const cutoff = new Date(Date.now() - ONE_DAY_MS).toISOString();

  let totalDeleted = 0;
  let totalErrors = 0;
  let offset = 0;

  for (;;) {
    const { data: rows, error } = await supabase
      .from('voice_captions')
      .select('id, audio_url')
      .lt('created_at', cutoff)
      .not('audio_url', 'is', null)
      .range(offset, offset + BATCH_SIZE - 1);

    if (error) {
      return NextResponse.json(
        { error: `Fetch failed: ${error.message}` },
        { status: 500 },
      );
    }
    if (!rows || rows.length === 0) break;

    // Delete files from Storage in one call per batch.
    const paths = rows
      .map((r) => r.audio_url as string)
      .filter((p): p is string => typeof p === 'string' && p.length > 0);

    if (paths.length > 0) {
      const { error: storageErr } = await supabase
        .storage
        .from('voice-captions')
        .remove(paths);
      if (storageErr) {
        console.error('Storage delete failed:', storageErr);
        totalErrors += paths.length;
      } else {
        totalDeleted += paths.length;
      }
    }

    // Null out audio_url so the row is preserved but doesn't claim Storage.
    const ids = rows.map((r) => r.id as string);
    await supabase
      .from('voice_captions')
      .update({ audio_url: null })
      .in('id', ids);

    if (rows.length < BATCH_SIZE) break;
    offset += BATCH_SIZE;
  }

  return NextResponse.json({
    cutoff,
    deleted: totalDeleted,
    errors: totalErrors,
  });
}
