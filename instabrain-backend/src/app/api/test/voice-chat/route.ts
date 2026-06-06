import { NextRequest } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { fullVADPipeline, type PersonaDimensions } from '@/lib/vad';
import { bigFiveToDimensions, type BigFiveInput } from '@/lib/voice/big-five-mapping';

const MIND_FILTER_PROMPTS: Record<string, string> = {
  deep: 'Respond with philosophical depth, nuance, and intellectual rigor. Ask probing follow-up questions. Speak slowly and thoughtfully.',
  casual: 'Respond in a relaxed, friendly tone. Keep things light but genuine. Use everyday language.',
  passionate: 'Respond with energy, enthusiasm, and conviction. Show excitement about the topic.',
  vulnerable: 'Respond with honesty and emotional openness. Share doubts and uncertainties. Be gentle.',
  storytelling: 'Respond through narratives, anecdotes, and vivid imagery. Make ideas come alive through stories.',
  custom: 'Respond naturally, adapting tone to the content.',
};

// Fish Audio S2-Pro supported bracket tags (open-domain, but these are well-tested)
// Reference: https://docs.fish.audio/developer-guide/core-features/emotions
const MIND_FILTER_EMOTION_GUIDE: Record<string, string> = {
  deep: 'Use: [pause] for thoughtful breaks, [whisper] for profound truths, [sigh] for contemplation.',
  casual: '[laugh] for fun moments, [excited] when enthusiastic. Keep it natural.',
  passionate: '[excited] for energy, [emphasis] for conviction, [laugh] for joy.',
  vulnerable: '[whisper] for vulnerability, [sigh] before hard truths, [voice breaking] for emotional moments.',
  storytelling: 'Match mood: [excited] for happy, [whisper] for suspense, [sigh] for melancholy, [laugh] for comedy, [pause] for drama.',
  custom: 'Adapt freely to the emotional content of the conversation.',
};

// Default emotion tag prepended to first TTS chunk if Gemini didn't add one
const MIND_FILTER_DEFAULT_TAG: Record<string, string> = {
  deep: '[sigh]',
  casual: '[laugh]',
  passionate: '[excited]',
  vulnerable: '[whisper]',
  storytelling: '[pause]',
  custom: '',
};

// Characters that signal a sentence boundary
const SENTENCE_DELIMITERS = /[。？！，.?!,]/;

/**
 * Call Fish Audio TTS for a single sentence and return base64-encoded mp3.
 * Returns empty string on error so a single TTS failure is non-fatal.
 */
async function callFishTTSBase64(
  text: string,
  voiceId?: string | null,
): Promise<string> {
  const apiKey = process.env.FISH_AUDIO_API_KEY;
  if (!apiKey || !text.trim()) return '';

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
      return '';
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    // Efficient base64 encoding in chunks to avoid stack overflow on large buffers
    const chunkSize = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  } catch (err) {
    console.error('Fish TTS fetch error:', err);
    return '';
  }
}

export async function POST(request: NextRequest) {
  let transcript: string;
  let mindFilter: string;
  let conversationHistory: { role: string; content: string }[];
  let systemPrompt: string | undefined;
  let personaDimensions: Record<string, number> | undefined;
  let bigFive: BigFiveInput | null;
  let emotionData: Record<string, number> | null;
  let voiceStyleSamples: string[] | null;
  let voiceId: string | null;

  try {
    const body = await request.json();
    transcript = body.transcript;
    mindFilter = body.mindFilter ?? 'deep';
    conversationHistory = body.conversationHistory ?? [];
    systemPrompt = body.systemPrompt;
    personaDimensions = body.personaDimensions;
    bigFive = body.bigFive ?? null;
    emotionData = body.emotionData ?? null;
    voiceStyleSamples = body.voiceStyleSamples ?? null;
    voiceId = body.voiceId ?? null;
  } catch {
    return new Response(
      `data: ${JSON.stringify({ isDone: true, error: 'Invalid request body', fullResponseText: '' })}\n\n`,
      { status: 400, headers: { 'Content-Type': 'text/event-stream' } },
    );
  }

  if (!transcript) {
    return new Response(
      `data: ${JSON.stringify({ isDone: true, error: 'No transcript provided', fullResponseText: '' })}\n\n`,
      { status: 400, headers: { 'Content-Type': 'text/event-stream' } },
    );
  }

  // ── Build system prompt ────────────────────────────────────────────────────

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const emotionGuide = MIND_FILTER_EMOTION_GUIDE[mindFilter] || MIND_FILTER_EMOTION_GUIDE.custom;

  const basePersonality = systemPrompt
    ? `${systemPrompt}\n\nVoice style overlay: ${MIND_FILTER_PROMPTS[mindFilter] || MIND_FILTER_PROMPTS.custom}`
    : `You embody a specific thought and mindset that someone wanted to share.\nVoice style: ${MIND_FILTER_PROMPTS[mindFilter] || MIND_FILTER_PROMPTS.custom}`;

  let vadContext = '';
  const resolvedDimensions: PersonaDimensions | null = bigFive
    ? (bigFiveToDimensions(bigFive as BigFiveInput) as unknown as PersonaDimensions)
    : (personaDimensions as unknown as PersonaDimensions) ?? null;

  if (resolvedDimensions) {
    const dims = resolvedDimensions;
    const { vad, tags } = fullVADPipeline(dims, mindFilter, emotionData);
    vadContext = `
## Voice Emotion Target (VAD vector):
Valence: ${vad.valence.toFixed(2)} (${vad.valence > 0 ? 'positive' : 'negative'})
Arousal: ${vad.arousal.toFixed(2)} (${vad.arousal > 0 ? 'energetic' : 'calm'})
Dominance: ${vad.dominance.toFixed(2)} (${vad.dominance > 0 ? 'assertive' : 'gentle'})

Suggested primary tags: ${tags.join(', ')}
Prioritize these tags but adapt to specific content. You may use other tags when the content demands it.

## Creator's Personality Profile:
- Expressiveness: ${dims.expressiveness}/10 — ${dims.expressiveness > 7 ? 'Very expressive, use more emotion tags' : dims.expressiveness > 4 ? 'Moderately expressive' : 'Reserved, use fewer tags'}
- Warmth: ${dims.warmth}/10 — ${dims.warmth > 7 ? 'Warm and empathetic' : dims.warmth < 4 ? 'Cool and distant' : 'Balanced warmth'}
- Humor: ${dims.humor}/10 — ${dims.humor > 7 ? 'Frequently funny, use [laugh] naturally' : dims.humor < 4 ? 'Serious, avoid humor tags' : 'Occasional humor'}
- Directness: ${dims.directness}/10 — ${dims.directness > 7 ? 'Blunt and direct, shorter sentences, [emphasis] for key points' : 'Thoughtful and nuanced'}
- Emotional Depth: ${dims.emotional_depth}/10 — ${dims.emotional_depth > 7 ? 'Deeply emotional, comfortable with [whisper], [voice breaking], [sigh]' : 'Emotionally guarded'}
`;
  }

  const fullSystemPrompt = `${basePersonality}

Your response will be converted to speech via Fish Audio S2-Pro TTS.
You can embed emotion tags using [bracket] syntax. The TTS engine will interpret these as prosody directions.

## Supported tags (use lowercase, short English words):
[laugh], [sigh], [pause], [whisper], [excited], [emphasis], [voice breaking], [cough]
${vadContext}
## Emotion guide for "${mindFilter}" style:
${emotionGuide}

## Tag placement rules:
- Place tags BEFORE the word/phrase they affect: "[whisper] 我好想你" NOT "我好想你 [whisper]"
- Use 2-3 tags per response, naturally distributed
- Tags must be in English inside brackets even when the spoken text is Chinese

## Rules:
- Keep responses to 2-3 sentences, under 80 characters — this will be spoken aloud. Brevity is critical.
- Respond in the SAME LANGUAGE the user speaks (Chinese → Chinese, English → English).
- Plain spoken text with optional [tags] only. No markdown, no bullet points, no emojis.
- Do NOT mention that you are an AI. You are just a person sharing thoughts.
- Follow the user's emotional direction precisely.

## ${Array.isArray(voiceStyleSamples) && voiceStyleSamples.length > 0
    ? `Voice style reference — this is how the creator ACTUALLY speaks (from recorded clips). Match this style closely:
${voiceStyleSamples.slice(0, 3).map((s: string, i: number) => `Sample ${i + 1}: "${s}"`).join('\n')}`
    : `Example:
"[laugh] 你知道嗎那天真的超好笑 [pause] 但後來想想 [sigh] 那竟然是我們最後一次見面"`}`;

  const contents = [
    ...conversationHistory.map((msg) => ({
      role: msg.role === 'user' ? 'user' : 'model',
      parts: [{ text: msg.content }],
    })),
    { role: 'user', parts: [{ text: transcript }] },
  ];

  // ── SSE stream ─────────────────────────────────────────────────────────────

  const encoder = new TextEncoder();
  const defaultTag = MIND_FILTER_DEFAULT_TAG[mindFilter] || '';

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

      try {
        const result = await genai.models.generateContentStream({
          model: 'gemini-2.5-flash',
          contents,
          config: {
            systemInstruction: fullSystemPrompt,
            maxOutputTokens: 2048,
            thinkingConfig: { thinkingBudget: 128 },
          },
        });

        let tokenBuffer = '';
        let chunkIndex = 0;
        let fullResponseText = '';
        let isFirstChunk = true;

        const flushSentence = async (rawSentence: string) => {
          // Clean display text: strip all emotion tags
          const cleanText = rawSentence.replace(/\[[a-zA-Z_ ]+\]\s*/g, '').trim();
          if (!cleanText) return;

          // TTS text: use raw tagged sentence; prepend default tag on first chunk
          // only if Gemini didn't already open with a tag
          let ttsText = rawSentence.trim();
          if (isFirstChunk && defaultTag && !ttsText.match(/^\[[a-zA-Z_ ]+\]/)) {
            ttsText = `${defaultTag} ${ttsText}`;
          }
          isFirstChunk = false;

          fullResponseText += (fullResponseText ? ' ' : '') + cleanText;

          const audioBase64 = await callFishTTSBase64(ttsText, voiceId);

          send({
            chunkText: cleanText,
            chunkAudioBase64: audioBase64,
            chunkIndex,
            isDone: false,
          });
          chunkIndex++;
        };

        for await (const chunk of result) {
          const token = chunk.text || '';
          if (!token) continue;
          tokenBuffer += token;

          // Find the last sentence boundary in the accumulated buffer
          let lastDelimIdx = -1;
          for (let i = tokenBuffer.length - 1; i >= 0; i--) {
            if (SENTENCE_DELIMITERS.test(tokenBuffer[i])) {
              lastDelimIdx = i;
              break;
            }
          }

          if (lastDelimIdx >= 0) {
            const sentence = tokenBuffer.slice(0, lastDelimIdx + 1);
            tokenBuffer = tokenBuffer.slice(lastDelimIdx + 1);
            await flushSentence(sentence);
          }
        }

        // Flush any remaining text after stream ends
        if (tokenBuffer.trim()) {
          await flushSentence(tokenBuffer.trim());
        }

        // Signal completion with full clean transcript
        send({ chunkText: '', chunkAudioBase64: '', chunkIndex: -1, isDone: true, fullResponseText });
        controller.close();
      } catch (error) {
        console.error('SSE voice chat error:', error);
        send({ isDone: true, error: 'Generation failed', fullResponseText: '' });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
