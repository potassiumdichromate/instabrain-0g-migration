/**
 * POST /api/match/round
 *
 * Saves one voice round (user speaks → AI replies) for an active Voice Match.
 *
 * Flow:
 *   1. Auth + match ownership check
 *   2. Decode + upload user audio to Supabase Storage
 *   3. Build conversation history from prior rounds
 *   4. Fetch AI owner's voice signature + persona → VAD pipeline → emotion tags
 *   5. Call Gemini with enriched system_prompt → get AI text
 *   6. Call Fish Audio TTS (with VAD emotion tags) → get AI audio bytes
 *   7. Upload AI audio to Storage
 *   8. INSERT voice_round row
 *   9. Return signed URLs + transcripts
 *
 * A talks to B's AI → uses B's creator_personas + voice_signatures + users.voice_id
 * B talks to A's AI → uses A's creator_personas + voice_signatures + users.voice_id
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { fullVADPipeline, type PersonaDimensions } from '@/lib/vad';

const VOICE_BUCKET = 'voice-captions';

// Fallback filter prompts when persona has no system_prompt
const MIND_FILTER_PROMPTS: Record<string, string> = {
  deep: 'Respond with philosophical depth, nuance, and intellectual rigor. Ask probing follow-up questions.',
  casual: 'Respond in a relaxed, friendly tone. Keep things light but genuine.',
  passionate: 'Respond with energy, enthusiasm, and conviction.',
  vulnerable: 'Respond with honesty and emotional openness. Share doubts and uncertainties.',
  storytelling: 'Respond through narratives, anecdotes, and vivid imagery.',
  custom: 'Respond naturally, adapting tone to the content.',
};

// Map Big Five canonical tags → Fish Audio S2-Pro bracket tags
// Used when VAD pipeline yields no clear tags
const BIG_FIVE_DOMINANT_TAGS: Record<string, string> = {
  chuckle: '[laugh]',
  laugh: '[laugh]',
  sigh: '[sigh]',
  pause: '[pause]',
  whisper: '[whisper]',
  emphasis: '[emphasis]',
  excited: '[excited]',
  voice_breaking: '[voice breaking]',
};

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

async function callFishTTS(text: string, voiceId?: string | null): Promise<Buffer | null> {
  const apiKey = process.env.FISH_AUDIO_API_KEY;
  if (!apiKey || !text.trim()) return null;

  const body: Record<string, unknown> = {
    text,
    format: 'mp3',
    mp3_bitrate: 128,
    latency: 'balanced',
    chunk_length: 200,
  };
  if (voiceId) body.reference_id = voiceId;

  try {
    const response = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'model': 's2-pro',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error('Fish TTS error:', response.status, await response.text().catch(() => ''));
      return null;
    }
    return Buffer.from(await response.arrayBuffer());
  } catch (err) {
    console.error('Fish TTS fetch error:', err);
    return null;
  }
}

// Vercel function timeout: up to 60s to allow Gemini + TTS in sequence
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let matchId: string, roundNumber: number, userAudioBase64: string, userTranscript: string;
  try {
    const body = await req.json();
    matchId = body.matchId;
    roundNumber = Number(body.roundNumber);
    userAudioBase64 = body.userAudioBase64;
    userTranscript = body.userTranscript ?? '';
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!matchId || !roundNumber || !userAudioBase64) {
    return NextResponse.json({ error: 'matchId, roundNumber, userAudioBase64 are required' }, { status: 400 });
  }
  if (roundNumber < 1 || roundNumber > 8) {
    return NextResponse.json({ error: 'roundNumber must be between 1 and 8' }, { status: 400 });
  }

  const supabase = getServiceClient();

  // Fetch match + verify membership
  const { data: match, error: matchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id, target_id, status')
    .eq('id', matchId)
    .single();

  if (matchErr || !match) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  if (match.initiator_id !== user.id && match.target_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (!['initiator_recording', 'responder_recording'].includes(match.status)) {
    return NextResponse.json({ error: 'Match is not in a recording state' }, { status: 400 });
  }

  // A talks to B's AI, B talks to A's AI
  const aiOwnerId = user.id === match.initiator_id ? match.target_id : match.initiator_id;

  // Fetch AI owner's full identity in parallel:
  //   1. creator_personas — base_system_prompt + persona_profile (personality_traits for VAD)
  //   2. voice_signatures — Big Five, pace_profile, canonical_tag_distribution
  //   3. profile_cards — mind_filter (+ fallback system_prompt/voice_id for legacy accounts)
  //   4. users — voice_id (the authoritative Fish Audio clone ID)
  const [
    { data: persona },
    { data: voiceSig },
    { data: profileCard },
    { data: aiUser },
  ] = await Promise.all([
    supabase
      .from('creator_personas')
      .select('base_system_prompt, persona_profile')
      .eq('user_id', aiOwnerId)
      .maybeSingle(),
    supabase
      .from('voice_signatures')
      .select('big_five, pace_profile, energy_arc, canonical_tag_distribution')
      .eq('creator_id', aiOwnerId)
      .maybeSingle(),
    supabase
      .from('profile_cards')
      .select('mind_filter, system_prompt, fish_audio_voice_id')
      .eq('user_id', aiOwnerId)
      .maybeSingle(),
    supabase
      .from('users')
      .select('voice_id')
      .eq('id', aiOwnerId)
      .single(),
  ]);

  if (!profileCard && !persona) {
    return NextResponse.json({ error: "Target's AI profile not found" }, { status: 404 });
  }

  // Authoritative voice ID: users.voice_id > profile_cards.fish_audio_voice_id
  const voiceId = aiUser?.voice_id || profileCard?.fish_audio_voice_id || null;

  // Authoritative system prompt: creator_personas.base_system_prompt > profile_cards.system_prompt
  const rawSystemPrompt = persona?.base_system_prompt || profileCard?.system_prompt || '';
  const mindFilter = profileCard?.mind_filter || 'custom';

  // ── VAD Pipeline: persona dims + mind filter + voice sig → emotion tags ──────
  let emotionTagsLine = '';
  const personalityTraits = (persona?.persona_profile as Record<string, unknown> | null)
    ?.personality_traits as Partial<PersonaDimensions> | undefined;

  if (personalityTraits && Object.keys(personalityTraits).length > 0) {
    // Use full VAD pipeline when we have calibrated personality dimensions
    const dims: PersonaDimensions = {
      expressiveness: Number(personalityTraits.expressiveness) || 5,
      curiosity_level: Number(personalityTraits.curiosity_level) || 5,
      warmth: Number(personalityTraits.warmth) || 5,
      directness: Number(personalityTraits.directness) || 5,
      openness_to_challenge: Number(personalityTraits.openness_to_challenge) || 5,
      emotional_depth: Number(personalityTraits.emotional_depth) || 5,
      analytical_tendency: Number(personalityTraits.analytical_tendency) || 5,
      humor: Number(personalityTraits.humor) || 5,
    };
    const { tags } = fullVADPipeline(dims, mindFilter, null);
    if (tags.length > 0) {
      emotionTagsLine = `Preferred emotion tags for this persona: ${tags.join(' ')}`;
    }
  } else if (voiceSig?.canonical_tag_distribution) {
    // Fallback: derive tags from voice signature canonical tag distribution
    const dist = voiceSig.canonical_tag_distribution as Record<string, number>;
    const topTags = Object.entries(dist)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 3)
      .map(([tag]) => BIG_FIVE_DOMINANT_TAGS[tag] || `[${tag}]`);
    if (topTags.length > 0) {
      emotionTagsLine = `Preferred emotion tags (derived from voice style): ${topTags.join(' ')}`;
    }
  }

  // ── Voice Signature personality hints ──────────────────────────────────────
  let voiceSigHints = '';
  if (voiceSig) {
    const hints: string[] = [];
    if (voiceSig.pace_profile && voiceSig.pace_profile !== 'unknown') {
      const paceLabel: Record<string, string> = {
        'slow-measured': 'speaks slowly and deliberately',
        brisk: 'speaks at a brisk, energetic pace',
        variable: 'varies pace depending on emotion',
      };
      hints.push(paceLabel[voiceSig.pace_profile] || voiceSig.pace_profile);
    }
    if (voiceSig.big_five) {
      const b5 = voiceSig.big_five as Record<string, number>;
      if (b5.extraversion > 0.65) hints.push('naturally expressive and outgoing');
      else if (b5.extraversion < 0.35) hints.push('reserved and thoughtful');
      if (b5.agreeableness > 0.65) hints.push('warm and empathetic in tone');
      if (b5.openness > 0.65) hints.push('intellectually curious and creative');
      if (b5.neuroticism > 0.65) hints.push('emotionally expressive');
    }
    if (hints.length > 0) {
      voiceSigHints = `\n\nVoice personality (from acoustic analysis): This person ${hints.join(', ')}.`;
    }
  }

  // ── Build full system prompt ──────────────────────────────────────────────
  const filterStyle = MIND_FILTER_PROMPTS[mindFilter] || MIND_FILTER_PROMPTS.custom;

  const fullSystemPrompt = [
    rawSystemPrompt || `You are a thoughtful person sharing your genuine perspective. ${filterStyle}`,
    voiceSigHints,
    `\nVoice style overlay: ${filterStyle}`,
    `\nYour response will be converted to speech via Fish Audio S2-Pro TTS.`,
    `Embed emotion tags using [bracket] syntax before the word/phrase they affect.`,
    emotionTagsLine ? `\n${emotionTagsLine}` : '',
    `\n## Rules:`,
    `- Keep responses to 2-3 sentences, under 80 characters — spoken aloud, brevity is critical.`,
    `- Respond in the SAME LANGUAGE the user speaks (Chinese → Chinese, English → English).`,
    `- Plain spoken text with optional [bracket tags] only. No markdown, no emojis.`,
    `- Do NOT mention that you are an AI. You are a person sharing thoughts.`,
    `- Allowed tags: [laugh] [sigh] [pause] [whisper] [excited] [emphasis] [voice breaking] [cough]`,
  ].filter(Boolean).join('');

  // Upload user audio
  const userAudioBytes = Buffer.from(userAudioBase64, 'base64');
  const userAudioPath = `voice-rounds/${matchId}/${user.id}/${roundNumber}_user.mp3`;

  const { error: userUploadErr } = await supabase.storage
    .from(VOICE_BUCKET)
    .upload(userAudioPath, userAudioBytes, { contentType: 'audio/mpeg', upsert: true });

  if (userUploadErr) {
    return NextResponse.json({ error: `User audio upload failed: ${userUploadErr.message}` }, { status: 500 });
  }

  // Build conversation history from prior rounds for this speaker
  const { data: priorRounds } = await supabase
    .from('voice_rounds')
    .select('round_number, user_transcript, ai_transcript')
    .eq('match_id', matchId)
    .eq('speaker_id', user.id)
    .order('round_number', { ascending: true });

  const conversationHistory = (priorRounds ?? []).flatMap((r) => {
    const msgs: { role: string; content: string }[] = [];
    if (r.user_transcript) msgs.push({ role: 'user', content: r.user_transcript });
    if (r.ai_transcript) msgs.push({ role: 'assistant', content: r.ai_transcript });
    return msgs;
  });

  // Call Gemini (non-streaming — full text needed before TTS + storage)
  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

  let aiRawText = '';
  try {
    const contents = [
      ...conversationHistory.map((msg) => ({
        role: msg.role === 'user' ? 'user' : 'model',
        parts: [{ text: msg.content }],
      })),
      { role: 'user', parts: [{ text: userTranscript }] },
    ];

    const result = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents,
      config: {
        systemInstruction: fullSystemPrompt,
        maxOutputTokens: 512,
        thinkingConfig: { thinkingBudget: 64 },
      },
    });

    aiRawText = result.text ?? '';
  } catch (err) {
    console.error('Gemini error in match/round:', err);
    return NextResponse.json({ error: 'AI generation failed' }, { status: 500 });
  }

  // Clean text for storage (strip emotion tags) and TTS text (keep tags)
  const aiCleanText = aiRawText.replace(/\[[a-zA-Z_ ]+\]\s*/g, '').trim();
  const ttsText = aiRawText.trim();

  // Call Fish TTS with the AI owner's cloned voice
  const aiAudioBytes = await callFishTTS(ttsText, voiceId);
  let aiAudioPath = '';

  if (aiAudioBytes) {
    aiAudioPath = `voice-rounds/${matchId}/${user.id}/${roundNumber}_ai.mp3`;
    const { error: aiUploadErr } = await supabase.storage
      .from(VOICE_BUCKET)
      .upload(aiAudioPath, aiAudioBytes, { contentType: 'audio/mpeg', upsert: true });
    if (aiUploadErr) {
      console.error('AI audio upload failed:', aiUploadErr.message);
      aiAudioPath = '';
    }
  }

  // INSERT voice_round
  const { error: insertErr } = await supabase.from('voice_rounds').insert({
    match_id: matchId,
    speaker_id: user.id,
    round_number: roundNumber,
    user_audio_url: userAudioPath,
    user_transcript: userTranscript,
    ai_audio_url: aiAudioPath || 'pending',
    ai_transcript: aiCleanText,
  });

  if (insertErr) {
    return NextResponse.json({ error: `DB insert failed: ${insertErr.message}` }, { status: 500 });
  }

  // Generate 7-day signed URL for AI audio
  let aiAudioSignedUrl: string | null = null;
  if (aiAudioPath) {
    const { data: signed } = await supabase.storage
      .from(VOICE_BUCKET)
      .createSignedUrl(aiAudioPath, 3600 * 24 * 7);
    aiAudioSignedUrl = signed?.signedUrl ?? null;
  }

  return NextResponse.json({
    roundNumber,
    aiTranscript: aiCleanText,
    aiAudioUrl: aiAudioSignedUrl ?? aiAudioPath,
  });
}
