/**
 * POST /api/account/delete
 *
 * App Store/TestFlight readiness: apps that support account creation must let
 * users initiate account deletion in-app. This route validates the caller via
 * Supabase bearer token, removes Mirror-owned rows/storage, then deletes the
 * Supabase Auth user.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import { VOICE_BUCKET } from '@/lib/voice/storage';

export const maxDuration = 60;

type ServiceSupabase = ReturnType<typeof createServiceSupabase>;

const IGNORABLE_DB_CODES = new Set([
  '42P01', // undefined_table
  '42703', // undefined_column
]);

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { confirm?: boolean };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  if (body.confirm !== true) {
    return NextResponse.json({ error: 'Missing deletion confirmation' }, { status: 400 });
  }

  const supabase = createServiceSupabase();
  const warnings: string[] = [];
  let removedVoiceObjects = 0;

  try {
    removedVoiceObjects = await removeUserVoiceObjects(supabase, user.id, warnings);

    await deleteMirrorRows(supabase, user.id);

    const { error: publicUserError } = await supabase
      .from('users')
      .delete()
      .eq('id', user.id);
    if (publicUserError && !IGNORABLE_DB_CODES.has(publicUserError.code ?? '')) {
      return NextResponse.json({ error: publicUserError.message }, { status: 500 });
    }

    const { error: authDeleteError } = await supabase.auth.admin.deleteUser(user.id);
    if (authDeleteError) {
      return NextResponse.json({ error: authDeleteError.message }, { status: 500 });
    }

    return NextResponse.json({
      deleted: true,
      removedVoiceObjects,
      warnings,
    });
  } catch (e) {
    console.error('[account/delete] failed:', e);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

async function deleteMirrorRows(
  supabase: ServiceSupabase,
  userId: string,
) {
  const deleteSteps: { table: string; column: string }[] = [
    { table: 'profile_saves', column: 'saver_id' },
    { table: 'profile_saves', column: 'saved_id' },
    { table: 'voice_notes', column: 'sender_id' },
    { table: 'voice_rounds', column: 'speaker_id' },
    { table: 'voice_matches', column: 'initiator_id' },
    { table: 'voice_matches', column: 'target_id' },
    { table: 'profile_cards', column: 'user_id' },
    { table: 'interview_sessions', column: 'user_id' },
    { table: 'interview_profiles', column: 'creator_id' },
    { table: 'user_feedback_surveys', column: 'user_id' },
    { table: 'referral_share_events', column: 'user_id' },
    { table: 'referral_invites', column: 'invitee_user_id' },
    { table: 'referral_invites', column: 'inviter_user_id' },
    { table: 'referral_codes', column: 'user_id' },
    { table: 'persona_knowledge_graph', column: 'creator_id' },
    { table: 'creator_personas', column: 'user_id' },
    { table: 'mind_post_memories', column: 'user_id' },
    { table: 'voice_signatures', column: 'creator_id' },
    { table: 'voice_captions', column: 'creator_id' },
    { table: 'credit_ledger', column: 'user_id' },
    { table: 'user_credits', column: 'user_id' },
    { table: 'follows', column: 'follower_id' },
    { table: 'follows', column: 'following_id' },
    { table: 'invites', column: 'inviter_id' },
    { table: 'invites', column: 'used_by' },
    { table: 'mind_posts', column: 'creator_id' },
    { table: 'conversations', column: 'user_id' },
  ];

  for (const step of deleteSteps) {
    await deleteWhere(supabase, step.table, step.column, userId);
  }
}

async function deleteWhere(
  supabase: ServiceSupabase,
  table: string,
  column: string,
  userId: string,
) {
  const { error } = await supabase.from(table).delete().eq(column, userId);
  if (!error || IGNORABLE_DB_CODES.has(error.code ?? '')) return;
  throw new Error(`${table}.${column}: ${error.message}`);
}

async function removeUserVoiceObjects(
  supabase: ServiceSupabase,
  userId: string,
  warnings: string[],
): Promise<number> {
  const paths = await listStoragePaths(supabase, userId, warnings);
  if (paths.length === 0) return 0;

  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const { error } = await supabase.storage.from(VOICE_BUCKET).remove(batch);
    if (error) {
      warnings.push(`storage.${VOICE_BUCKET}: ${error.message}`);
    } else {
      removed += batch.length;
    }
  }
  return removed;
}

async function listStoragePaths(
  supabase: ServiceSupabase,
  prefix: string,
  warnings: string[],
): Promise<string[]> {
  const paths: string[] = [];
  let offset = 0;
  const limit = 100;

  while (true) {
    const { data, error } = await supabase.storage
      .from(VOICE_BUCKET)
      .list(prefix, { limit, offset, sortBy: { column: 'name', order: 'asc' } });

    if (error) {
      warnings.push(`storage.${VOICE_BUCKET}.list: ${error.message}`);
      return paths;
    }
    if (!data || data.length === 0) return paths;

    for (const item of data) {
      const path = `${prefix}/${item.name}`;
      if (item.id || item.metadata) {
        paths.push(path);
      } else {
        paths.push(...await listStoragePaths(supabase, path, warnings));
      }
    }

    if (data.length < limit) return paths;
    offset += limit;
  }
}
