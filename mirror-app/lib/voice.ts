import { authedFetch, InsufficientCreditsError } from './api';
import i18n from './i18n';
import { normaliseLocale, type SupportedLocaleCode } from './locale';
import { supabase } from './supabase';
import { ENV } from './env';

// Re-export for call sites that want to catch it
export { InsufficientCreditsError };

export class TTSRateLimitedError extends Error {
  constructor() {
    super('TTS_RATE_LIMITED');
    this.name = 'TTSRateLimitedError';
  }
}

// ─── Types (mirror backend src/lib/voice/types.ts) ────────────────────────────
export type CaptionMode = 'cold-start' | 'create' | 'refresh';
export type GeminiAudioModel = 'gemini-2.5-pro' | 'gemini-2.5-flash';
export type CaptionLatencyMode = 'full' | 'fast';

export interface VoiceCaptionEvent {
  time: string;
  tag: string;
  text?: string;
  evidence?: string;
}

export interface VoiceCaption {
  id: string;
  mode: CaptionMode;
  model: GeminiAudioModel;
  plain_transcript: string;
  tagged_transcript: string;
  canonical_tags: Record<string, number>;
  events: VoiceCaptionEvent[];
  style_signature: {
    dominant_tags: string[];
    pace: 'slow' | 'measured' | 'brisk' | 'variable' | 'unknown';
    energy_arc: 'rising' | 'falling' | 'flat' | 'oscillating' | 'unknown';
  };
  cost_usd: number;
  prompt_version: string;
}

export interface CreditBalance {
  balance: number;
  monthly_allowance: number;
  resets_at: string;
  plan: 'free' | 'pro' | 'unlimited';
  recent_usage?: { operation: string; credits_charged: number; created_at: string }[];
}

export interface BigFive {
  openness: number;
  conscientiousness: number;
  extraversion: number;
  agreeableness: number;
  neuroticism: number;
}

export interface VoiceSignature {
  creator_id: string;
  sample_count: number;
  total_duration_sec: number;
  canonical_tag_distribution: Record<string, number>;
  pace_profile: string | null;
  energy_arc: string | null;
  big_five: BigFive | null;
  last_refreshed_at: string | null;
}

// ─── Captioning (multipart — uses authedFetch w/ FormData) ────────────────────
export async function captionVoiceClip(
  audioUri: string,
  mode: CaptionMode,
  opts: { scenarioId?: string; durationSec?: number; latencyMode?: CaptionLatencyMode } = {},
): Promise<{ caption: VoiceCaption; creditsRemaining: number | null }> {
  const useFastTranscript = opts.latencyMode === 'fast' && mode !== 'cold-start';

  const buildFormData = () => {
    const formData = new FormData();
    formData.append('audio', {
      uri: audioUri,
      type: 'audio/mp4',
      name: 'clip.m4a',
    } as unknown as Blob);
    formData.append('mode', mode);
    if (opts.scenarioId) formData.append('scenario_id', opts.scenarioId);
    if (typeof opts.durationSec === 'number') {
      formData.append('duration_sec', String(opts.durationSec));
    }
    return formData;
  };

  const postCaption = async (path: '/api/voice/transcript' | '/api/voice/caption') => {
    const { data, creditsRemaining } = await authedFetch<VoiceCaption>({
      path,
      formData: buildFormData(),
    });
    return { caption: data, creditsRemaining };
  };

  if (!useFastTranscript) {
    return postCaption('/api/voice/caption');
  }

  try {
    return await postCaption('/api/voice/transcript');
  } catch (e) {
    // The mobile app may point at a backend that has not been restarted or
    // deployed with /api/voice/transcript yet. Keep the recording flow alive by
    // falling back to the proven full caption route; only credit exhaustion
    // should stop the user immediately.
    if (e instanceof InsufficientCreditsError) throw e;
    const message = e instanceof Error ? e.message : String(e);
    console.warn(
      '[voice] fast transcript unavailable; falling back to full caption:',
      message.replace(/\s+/g, ' ').slice(0, 180),
    );
    return postCaption('/api/voice/caption');
  }
}

// ─── Credits ──────────────────────────────────────────────────────────────────
export async function fetchCreditBalance(): Promise<CreditBalance> {
  const { data } = await authedFetch<CreditBalance>({
    path: '/api/credits/balance',
    method: 'GET',
  });
  return data;
}

// ─── TTS ──────────────────────────────────────────────────────────────────────
export async function synthesizeSpeech(
  text: string,
  opts: { voiceId?: string; format?: 'mp3' | 'wav'; locale?: SupportedLocaleCode } = {},
): Promise<{ localUri: string; creditsRemaining: number | null }> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');

  // Default to current UI locale so JA users get JA TTS even when callers
  // forget to pass `opts.locale` (interview-flow scenarios can override
  // with the session's practice_lang).
  const locale = opts.locale ?? normaliseLocale(i18n.language);

  const res = await fetch(`${ENV.API_URL}/api/voice/tts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      text,
      voiceId: opts.voiceId,
      format: opts.format ?? 'mp3',
      locale,
    }),
  });
  if (res.status === 402) {
    const j = await res.json().catch(() => ({}));
    throw new InsufficientCreditsError(j?.resets_at ?? '', j?.balance ?? 0);
  }
  if (res.status === 429) throw new TTSRateLimitedError();
  if (!res.ok) throw new Error(`TTS failed: ${res.status}`);

  // Convert audio binary to a local file URI so expo-av can play it.
  // The new expo-file-system File.write() in SDK 54 only accepts a single
  // arg (no encoding option), so we go through the legacy namespace which
  // still supports writing base64 directly.
  const arrayBuf = await res.arrayBuffer();
  const b64 = arrayBufferToBase64(arrayBuf);
  const FS = await import('expo-file-system/legacy');
  const ext = opts.format ?? 'mp3';
  const uri = `${FS.cacheDirectory}tts-${Date.now()}.${ext}`;
  await FS.writeAsStringAsync(uri, b64, { encoding: FS.EncodingType.Base64 });
  return {
    localUri: uri,
    creditsRemaining: res.headers.get('X-Credits-Remaining')
      ? Number(res.headers.get('X-Credits-Remaining'))
      : null,
  };
}

// ─── Voice signature + clone (cold-start finalize) ───────────────────────────
/**
 * Refresh the user's voice signature.
 *
 *   - `force: true`  (default; preserves existing call-sites): always
 *     recompute Big Five via Gemini even on tiny new evidence. Used by
 *     the manual "重新計算 persona" button + calibration finalize.
 *   - `force: false`: backend evidence-gates and serves cached signature
 *     if < 5 new captions since last refresh. Used by the chat-caption
 *     fire-and-forget path so signature evolves naturally without
 *     burning credits per recording.
 */
export async function refreshVoiceSignature(force: boolean = true) {
  const { data } = await authedFetch<{
    creator_id: string;
    sample_count: number;
    pace_profile: string;
    energy_arc: string;
    big_five: BigFive | null;
    refreshed_at?: string;
    last_refreshed_at?: string;
    _cache?: { served_from_cache: boolean; new_captions_since_refresh: number; threshold: number };
  }>({
    path: '/api/voice/signature/refresh',
    body: { force },
  });
  return data;
}

// ─── Background enrichment ────────────────────────────────────────────────────
/**
 * Fire-and-forget: re-process a fast-transcript caption through the full
 * Gemini style pipeline so events / canonical_tags get populated.
 * Called after handleCaptionComplete for clips >= 8s.
 */
export async function enrichVoiceCaption(captionId: string) {
  return authedFetch<{
    enriched?: boolean;
    skipped?: boolean;
    reason?: string;
    cached?: boolean;
  }>({
    path: '/api/voice/caption/enrich',
    body: { captionId },
  });
}

export async function cloneVoiceFromStorage() {
  const { data } = await authedFetch<{ voiceId: string }>({
    path: '/api/voice/clone-from-storage',
  });
  return data;
}

export async function fetchVoiceSignature(): Promise<VoiceSignature | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase
    .from('voice_signatures')
    .select('*')
    .eq('creator_id', user.id)
    .maybeSingle();
  if (error) {
    console.warn('[voice] fetchVoiceSignature error:', error.message);
    return null;
  }
  return (data as VoiceSignature) ?? null;
}

/** Returns the user's Fish Audio cloned voice id, or null if none yet. */
export async function fetchUserVoiceId(): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from('users')
    .select('voice_id')
    .eq('id', user.id)
    .maybeSingle();
  return (data?.voice_id as string | undefined) ?? null;
}

export interface DemoFriendProfile {
  voiceId: string | null;
  characterName: string | null;
  characterSchema: unknown | null;
}

export async function fetchDemoFriendProfile(slug = 'ray'): Promise<DemoFriendProfile> {
  const { data } = await authedFetch<{
    voice_id: string | null;
    character_name: string | null;
    character_schema: unknown | null;
  }>({
    path: `/api/voice/demo-friend?slug=${encodeURIComponent(slug)}`,
    method: 'GET',
  });
  return {
    voiceId: data?.voice_id ?? null,
    characterName: data?.character_name ?? null,
    characterSchema: data?.character_schema ?? null,
  };
}

export interface AiFriend {
  slug: string;
  display_name: string;
  tagline: string | null;
  emoji: string;
  avatar_color: string;
  sort_order: number;
  voice_id: string | null;
  avatar_url: string | null;
  character_schema: Record<string, unknown> | null;
}

export async function fetchFriendsList(): Promise<AiFriend[]> {
  try {
    const { data } = await authedFetch<{ friends: AiFriend[] }>({
      path: '/api/friends/list',
      method: 'GET',
    });
    return data?.friends ?? [];
  } catch {
    return [];
  }
}

/**
 * Returns true when the authenticated user has the Friends tab enabled.
 * Defaults to false on any error or when the column doesn't exist yet.
 */
export async function fetchFriendsFlag(): Promise<boolean> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    const { data } = await supabase
      .from('users')
      .select('show_friends_tab')
      .eq('id', user.id)
      .maybeSingle();
    return (data as unknown as { show_friends_tab?: boolean } | null)?.show_friends_tab === true;
  } catch {
    return false;
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  // RN provides btoa via react-native-url-polyfill
  return btoa(binary);
}
