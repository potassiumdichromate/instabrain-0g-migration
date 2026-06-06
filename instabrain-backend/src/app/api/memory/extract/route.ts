/**
 * POST /api/memory/extract
 *
 * Two input shapes are supported:
 *
 *   A) Conversation-based (legacy instabrain-ios / Mind Post flow)
 *      Body: { conversationId, messages, mindPostId, userId }
 *      Writes memories with mind_post_id + source_conversation_id set.
 *      Also updates conversations.memory_summary.
 *      NO auth check, NO credit charge (legacy contract).
 *
 *   B) Caption-based (mirror-app voice scenarios)
 *      Body: { captionId }
 *      Bearer auth required. Loads voice_captions row, extracts memories
 *      from plain_transcript + events, writes with source_caption_id +
 *      scenario_id. Charges CREDIT_COST.memory_extract.
 *
 * The two paths cleanly coexist because the content sources are disjoint
 * (conversation messages vs single voice caption).
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { createServerSupabase } from '@/lib/supabase-server';
import { createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
} from '@/lib/credits';

const CONVERSATION_PROMPT = `You are a memory extraction engine. Extract information worth remembering long-term from this conversation.

Conversation between a user and an AI Mind Post:
{messages}

Output JSON:
{
  "memories": [
    {
      "type": "fact" | "emotion" | "preference" | "unresolved" | "milestone",
      "content": "specific detail worth remembering",
      "importance": 0.0 to 1.0,
      "emotional_arousal": 0.0 to 1.0
    }
  ]
}

emotional_arousal scoring:
- 1.0 = very emotional moment (crying, anger, excitement, deep vulnerability)
- 0.5 = moderate emotion (interest, mild frustration, casual happiness)
- 0.0 = purely factual, no emotion detected

Rules:
- Only extract information valuable ACROSS conversations (not generic knowledge)
- Prioritize personal facts ("preparing for NTU grad school exam", "favorite drink is latte")
- Capture emotional moments with their triggers
- Note interaction preferences
- Flag unfinished topics that could be revisited
- Mark relationship milestones
- importance: 1.0 = always recall, 0.0 = only recall if directly relevant
- Maximum 10 memories per extraction
- If nothing worth remembering, return {"memories": []}
- Respond in the SAME LANGUAGE as the conversation`;

const CAPTION_PROMPT = `You are a memory extraction engine. The user just recorded a short voice clip in a {scenario} scenario. Extract 0-5 things about THIS USER worth remembering long-term.

Transcript: "{transcript}"

Acoustic events detected (tone/pace/emotion markers):
{events}

Dominant vocal tags: {dominant_tags}

Output strict JSON:
{
  "memories": [
    {
      "type": "fact" | "emotion" | "preference" | "unresolved" | "milestone",
      "content": "specific observation about the user worth remembering",
      "importance": 0.0 to 1.0,
      "emotional_arousal": 0.0 to 1.0,
      "dominant_tag": "the canonical voice tag most associated with this memory (optional)"
    }
  ]
}

Rules:
- Extract about the USER (their facts, feelings, habits, unresolved concerns) — not generic info
- Weight importance higher when the user reveals something personal or emotional
- emotional_arousal should reflect the acoustic events (hesitating/whisper → low-med arousal, emphasis/excited → high)
- If the clip is a rehearsed report with no personal content, return {"memories": []}
- Maximum 5 memories
- Respond in the SAME LANGUAGE as the transcript`;

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // ─── Path B: caption-based (mirror-app) ─────────────────────────────────────
  if (typeof body.captionId === 'string') {
    return extractFromCaption(request, body.captionId);
  }

  // ─── Path A: conversation-based (legacy) ────────────────────────────────────
  const { conversationId, messages, mindPostId, userId } = body as {
    conversationId?: string;
    messages?: { role: string; content: string }[];
    mindPostId?: string;
    userId?: string;
  };

  if (!conversationId || !messages?.length || !mindPostId || !userId) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  const formattedMessages = messages
    .map((m) => `${m.role === 'user' ? 'User' : 'AI'}: ${m.content}`)
    .join('\n');

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

  try {
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [{ text: CONVERSATION_PROMPT.replace('{messages}', formattedMessages) }],
      }],
      config: { responseMimeType: 'application/json', maxOutputTokens: 1000 },
    });

    const result = JSON.parse(response.text || '{"memories": []}');
    if (!result.memories?.length) {
      return NextResponse.json({ extracted: 0 });
    }

    const supabase = await createServerSupabase();
    const memoryRows = result.memories.map((m: {
      type: string; content: string; importance: number; emotional_arousal?: number;
    }) => ({
      mind_post_id: mindPostId,
      user_id: userId,
      memory_type: m.type,
      content: m.content,
      importance: m.importance,
      emotional_arousal: m.emotional_arousal ?? 0.5,
      source_conversation_id: conversationId,
    }));
    await supabase.from('mind_post_memories').insert(memoryRows);

    // Conversation summary (unchanged from legacy)
    const summaryResponse = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [{
          text: `Summarize this conversation concisely.\nConversation:\n${formattedMessages}\n\nOutput JSON:\n{\n  "key_topics": ["topic1", "topic2"],\n  "emotional_arc": "brief description",\n  "last_topic": "what they discussed at the end",\n  "depth_reached": 1-10\n}\nRespond in the same language as the conversation.`,
        }],
      }],
      config: { responseMimeType: 'application/json', maxOutputTokens: 500 },
    });
    const summary = JSON.parse(summaryResponse.text || '{}');
    await supabase.from('conversations').update({ memory_summary: summary }).eq('id', conversationId);

    return NextResponse.json({ extracted: result.memories.length, memories: result.memories, summary });
  } catch (error) {
    console.error('Memory extraction error (conversation path):', error);
    return NextResponse.json({ error: 'Extraction failed' }, { status: 500 });
  }
}

async function extractFromCaption(request: NextRequest, captionId: string) {
  const user = await getAuthedUser(request);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createServiceSupabase();
  const { data: caption, error: fetchErr } = await supabase
    .from('voice_captions')
    .select('id, creator_id, plain_transcript, events, canonical_tags, style_signature, scenario_id')
    .eq('id', captionId)
    .single();

  if (fetchErr || !caption) {
    return NextResponse.json({ error: 'Caption not found' }, { status: 404 });
  }
  if (caption.creator_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Charge credits BEFORE Gemini call — refund on failure would add complexity
  // we don't need for MVP; worst case user loses 1 credit on backend error.
  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'memory_extract',
      amount: CREDIT_COST.memory_extract,
      metadata: { caption_id: captionId },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
        { status: 402 },
      );
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  const eventsList = (caption.events as { time: string; tag: string; text?: string }[] | null ?? [])
    .map((e) => `${e.time} [${e.tag}]${e.text ? ` "${e.text}"` : ''}`)
    .join('; ') || '(none)';
  const dominantTags = (caption.style_signature as { dominant_tags?: string[] } | null)
    ?.dominant_tags?.join(', ') || '(none)';

  const prompt = CAPTION_PROMPT
    .replace('{scenario}', caption.scenario_id ?? 'general')
    .replace('{transcript}', caption.plain_transcript)
    .replace('{events}', eventsList)
    .replace('{dominant_tags}', dominantTags);

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let rawText = '';
  try {
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        responseMimeType: 'application/json',
        // Schema-enforced output — eliminates the "non-JSON / Unexpected end
        // of JSON input" failures we saw when Chinese strings hit the cap.
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            memories: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type:              { type: Type.STRING, enum: ['fact', 'emotion', 'preference', 'unresolved', 'milestone'] },
                  content:           { type: Type.STRING },
                  importance:        { type: Type.NUMBER },
                  emotional_arousal: { type: Type.NUMBER, nullable: true },
                  dominant_tag:      { type: Type.STRING, nullable: true },
                },
                required: ['type', 'content', 'importance'],
                propertyOrdering: ['type', 'content', 'importance', 'emotional_arousal', 'dominant_tag'],
              },
            },
          },
          required: ['memories'],
        },
        maxOutputTokens: 3500,
      },
    });

    rawText = response.text || '';
    let result: { memories?: unknown };
    try {
      result = JSON.parse(rawText || '{"memories": []}');
    } catch (parseErr) {
      console.error('Gemini returned non-JSON:', rawText?.slice(0, 300));
      return NextResponse.json(
        { error: `Gemini returned non-JSON: ${(parseErr as Error).message}`, raw_preview: rawText?.slice(0, 300) },
        { status: 500 },
      );
    }
    const memories = (result.memories ?? []) as {
      type: string; content: string; importance: number; emotional_arousal?: number; dominant_tag?: string;
    }[];

    if (memories.length === 0) {
      return NextResponse.json(
        { extracted: 0, memories: [] },
        { headers: { 'X-Credits-Remaining': String(charge.balance_after) } },
      );
    }

    const rows = memories.slice(0, 5).map((m) => ({
      mind_post_id: null,
      user_id: user.id,
      memory_type: m.type,
      content: m.content,
      importance: Math.max(0, Math.min(1, m.importance)),
      emotional_arousal: Math.max(0, Math.min(1, m.emotional_arousal ?? 0.3)),
      source_caption_id: captionId,
      scenario_id: caption.scenario_id ?? null,
      dominant_tag: m.dominant_tag ?? null,
    }));

    const { data: inserted, error: insertErr } = await supabase
      .from('mind_post_memories')
      .insert(rows)
      .select('id, memory_type, content, importance, emotional_arousal');

    if (insertErr) {
      return NextResponse.json(
        { error: `DB insert failed: ${insertErr.message}` },
        { status: 500 },
      );
    }

    return NextResponse.json(
      { extracted: inserted?.length ?? 0, memories: inserted ?? [] },
      {
        headers: {
          'X-Credits-Remaining': String(charge.balance_after),
          'X-Credits-Resets-At': charge.resets_at,
        },
      },
    );
  } catch (error) {
    console.error('Memory extraction error (caption path):', error, 'rawText=', rawText?.slice(0, 300));
    return NextResponse.json(
      { error: `Extraction failed: ${(error as Error).message}`, raw_preview: rawText?.slice(0, 300) },
      { status: 500 },
    );
  }
}
