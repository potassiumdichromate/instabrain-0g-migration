/**
 * Supabase Storage helper for raw voice clips.
 *
 * Bucket: `voice-captions` (created by supabase/migrations/20260409_voice_captions.sql)
 * Path:   `{creator_id}/{caption_id}.{ext}`  — matches the storage RLS policy
 *         in the migration that scopes reads/inserts by `auth.uid() = path[0]`.
 *
 * Uses the service-role key so the server-side route can write before the
 * caption row exists. The bucket is private; signed URLs are minted on read
 * by the iOS client when needed (Phase 2).
 */

import { createClient } from '@supabase/supabase-js';

let serviceClient: ReturnType<typeof createClient> | null = null;

function getServiceClient() {
  if (serviceClient) return serviceClient;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY not configured — required for voice storage uploads'
    );
  }
  serviceClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return serviceClient;
}

export const VOICE_BUCKET = 'voice-captions';

export interface UploadVoiceClipArgs {
  creatorId: string;
  captionId: string;
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

/**
 * Upload raw audio to the voice-captions bucket.
 * Returns the storage path that should be written to `voice_captions.audio_url`.
 */
export async function uploadVoiceClip(args: UploadVoiceClipArgs): Promise<string> {
  const ext = extOf(args.filename) || 'm4a';
  const objectPath = `${args.creatorId}/${args.captionId}.${ext}`;

  const supabase = getServiceClient();
  const { error } = await supabase.storage
    .from(VOICE_BUCKET)
    .upload(objectPath, new Uint8Array(args.bytes), {
      contentType: args.contentType,
      upsert: false,
    });

  if (error) {
    throw new Error(`Voice clip upload failed: ${error.message}`);
  }
  return objectPath;
}

function extOf(filename: string): string {
  const parts = filename.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}
