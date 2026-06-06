/**
 * POST /api/character/generate
 *
 * v4.10 (2026-04-29): given a free-form description (and optionally a base
 * MirrorCharacter to refine), Gemini 2.5 Flash returns a strictly-typed
 * MirrorCharacter JSON the Skia avatar renderer can consume directly.
 *
 * Auth:   Bearer JWT
 * Cost:   character_generate (5 credits)
 * Body:   { description: string, base?: MirrorCharacter }
 * Return: { character: MirrorCharacter }
 *
 * Why a tiny dedicated endpoint instead of reusing optimize-text:
 *   • Different output schema (closed-enum attributes, not freeform prose).
 *   • Validation matters more — an unknown enum value would crash the Skia
 *     renderer mid-frame. We validate server-side and refund on failure.
 *   • Different latency profile (no streaming TTS handoff).
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
  refundCredits,
} from '@/lib/credits';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 30;

// Closed enums — must match mirror-app/lib/character/types.ts exactly.
// If you add a value here, add it there (and the renderer) at the same time.
const SKIN = ['light', 'medium', 'tan', 'deep'] as const;
const HAIR_STYLE = ['short', 'long', 'buzz', 'curly', 'bun', 'mohawk', 'bald'] as const;
const HAIR_COLOR = ['black', 'brown', 'blonde', 'red', 'gray', 'purple', 'pink', 'blue'] as const;
const EYE_SHAPE = ['round', 'almond', 'sleepy', 'wide'] as const;
const EYE_COLOR = ['brown', 'black', 'blue', 'green', 'gray'] as const;
const BROWS = ['flat', 'arched', 'thick', 'thin'] as const;
const GLASSES = ['none', 'round', 'square', 'sunglasses'] as const;
const FACIAL_HAIR = ['none', 'mustache', 'goatee', 'full_beard'] as const;
const OUTFIT_STYLE = ['tee', 'hoodie', 'suit', 'jacket', 'turtleneck'] as const;
const OUTFIT_COLOR = ['black', 'white', 'navy', 'red', 'olive', 'beige', 'pink'] as const;
const ACCESSORY = ['none', 'earring', 'headphones', 'cap', 'bowtie'] as const;
const EXPRESSION = ['neutral', 'cool', 'cheerful', 'serious'] as const;
const TIE_STYLE = ['tie', 'bowtie', 'scarf', 'none'] as const;

const CHARACTER_CAP = 3;

type MirrorCharacter = {
  skin: typeof SKIN[number];
  hair: { style: typeof HAIR_STYLE[number]; color: typeof HAIR_COLOR[number] };
  eyes: { shape: typeof EYE_SHAPE[number]; color: typeof EYE_COLOR[number] };
  brows: typeof BROWS[number];
  glasses: typeof GLASSES[number];
  facial_hair: typeof FACIAL_HAIR[number];
  outfit: { style: typeof OUTFIT_STYLE[number]; color: typeof OUTFIT_COLOR[number] };
  accessory: typeof ACCESSORY[number];
  expression_bias: typeof EXPRESSION[number];
  tie: { style: typeof TIE_STYLE[number]; color: string };
};

function inEnum<T extends readonly string[]>(arr: T, v: unknown): v is T[number] {
  return typeof v === 'string' && (arr as readonly string[]).includes(v);
}

function validateCharacter(c: unknown): c is MirrorCharacter {
  if (!c || typeof c !== 'object') return false;
  const o = c as Record<string, unknown>;
  const hair = o.hair as Record<string, unknown> | undefined;
  const eyes = o.eyes as Record<string, unknown> | undefined;
  const outfit = o.outfit as Record<string, unknown> | undefined;
  const tie = o.tie as Record<string, unknown> | undefined;
  return (
    inEnum(SKIN, o.skin) &&
    !!hair && inEnum(HAIR_STYLE, hair.style) && inEnum(HAIR_COLOR, hair.color) &&
    !!eyes && inEnum(EYE_SHAPE, eyes.shape) && inEnum(EYE_COLOR, eyes.color) &&
    inEnum(BROWS, o.brows) &&
    inEnum(GLASSES, o.glasses) &&
    inEnum(FACIAL_HAIR, o.facial_hair) &&
    !!outfit && inEnum(OUTFIT_STYLE, outfit.style) && inEnum(OUTFIT_COLOR, outfit.color) &&
    inEnum(ACCESSORY, o.accessory) &&
    inEnum(EXPRESSION, o.expression_bias) &&
    !!tie && inEnum(TIE_STYLE, tie.style) &&
    typeof tie.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(tie.color as string)
  );
}

function buildPrompt(description: string, base?: MirrorCharacter): string {
  const baseBlock = base
    ? `\nThe user is REFINING an existing character. Here's the current schema — return a NEW schema that applies their edit minimally; keep all fields they didn't mention identical:\n${JSON.stringify(base, null, 2)}\n`
    : '';
  return `You are designing a 16x20 pixel-art avatar for a voice-AI app called Mirror.

USER DESCRIPTION:
"""
${description}
"""${baseBlock}

Return a JSON character schema. Every field MUST be one of the closed enum
values. Do not invent new values. Pick the option that best fits the user's
description; when ambiguous, default to neutral/short/black/none rather than
flashy choices. The character will be rendered as 8-bit pixel art, so
choose attributes that read well at low resolution (e.g. avoid 'thin' brows
unless explicitly asked — they barely render).

Personality cues in the description map to expression_bias:
  • "cool / aloof / mysterious" → cool
  • "friendly / cheerful / smiling" → cheerful
  • "serious / professional / focused" → serious
  • everything else → neutral

If the description specifies a job (e.g. "engineer", "tech bro", "executive",
"musician", "student"), translate it into outfit + accessory:
  • engineer / tech / startup → hoodie or tee + headphones
  • executive / banker / lawyer → suit
  • student → tee or hoodie + cap or earring
  • musician → jacket + earring or headphones
  • casual → tee + earring/none

The "tie" field controls the accent stripe / collar piece:
  • style: "tie" (slim vertical stripe, default), "bowtie" (bow at collar),
    "scarf" (wider wrap), "none" (hidden — good for turtleneck or casual)
  • color: a 6-digit hex (e.g. "#E45A2C" orange, "#1F3354" navy, "#A82424" red)
  • Pick a color that contrasts the outfit; when unsure use "#E45A2C"
  • suit → tie or bowtie; hoodie/tee → scarf or none; turtleneck → none`;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { description?: string; base?: MirrorCharacter };
  try { body = await req.json(); } catch { body = {}; }

  const description = (body.description ?? '').trim();
  if (description.length < 2) {
    return NextResponse.json(
      { error: 'description too short', code: 'TOO_SHORT' },
      { status: 400 },
    );
  }
  if (description.length > 800) {
    return NextResponse.json(
      { error: 'description too long', code: 'TOO_LONG' },
      { status: 400 },
    );
  }

  // Cap: max CHARACTER_CAP characters per user — check before charging credits.
  const supa = createServiceSupabase();
  const { count, error: cntErr } = await supa
    .from('mirror_characters')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', user.id);
  if (cntErr) console.warn('[character/generate] count check failed:', cntErr.message);
  if ((count ?? 0) >= CHARACTER_CAP) {
    return NextResponse.json(
      { error: `Character cap reached (max ${CHARACTER_CAP})`, code: 'CAP_REACHED' },
      { status: 409 },
    );
  }

  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'character_generate',
      amount: CREDIT_COST.character_generate,
      metadata: { has_base: !!body.base, desc_len: description.length },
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

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let character: MirrorCharacter | null = null;
  let lastError: string | null = null;
  try {
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [{ text: buildPrompt(description, body.base) }],
      }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            skin: { type: Type.STRING, enum: [...SKIN] },
            hair: {
              type: Type.OBJECT,
              properties: {
                style: { type: Type.STRING, enum: [...HAIR_STYLE] },
                color: { type: Type.STRING, enum: [...HAIR_COLOR] },
              },
              required: ['style', 'color'],
            },
            eyes: {
              type: Type.OBJECT,
              properties: {
                shape: { type: Type.STRING, enum: [...EYE_SHAPE] },
                color: { type: Type.STRING, enum: [...EYE_COLOR] },
              },
              required: ['shape', 'color'],
            },
            brows: { type: Type.STRING, enum: [...BROWS] },
            glasses: { type: Type.STRING, enum: [...GLASSES] },
            facial_hair: { type: Type.STRING, enum: [...FACIAL_HAIR] },
            outfit: {
              type: Type.OBJECT,
              properties: {
                style: { type: Type.STRING, enum: [...OUTFIT_STYLE] },
                color: { type: Type.STRING, enum: [...OUTFIT_COLOR] },
              },
              required: ['style', 'color'],
            },
            accessory: { type: Type.STRING, enum: [...ACCESSORY] },
            expression_bias: { type: Type.STRING, enum: [...EXPRESSION] },
            tie: {
              type: Type.OBJECT,
              properties: {
                style: { type: Type.STRING, enum: [...TIE_STYLE] },
                color: { type: Type.STRING },
              },
              required: ['style', 'color'],
            },
          },
          required: ['skin', 'hair', 'eyes', 'brows', 'glasses', 'facial_hair', 'outfit', 'accessory', 'expression_bias', 'tie'],
        },
        // Latency-sensitive UI surface; disable hidden reasoning so the
        // first response lands fast and the JSON budget isn't burned on
        // chain-of-thought tokens.
        thinkingConfig: { thinkingBudget: 0 },
        temperature: 0.5,
        maxOutputTokens: 600,
      },
    });
    const parsed = JSON.parse((response.text || '').trim());
    if (validateCharacter(parsed)) {
      character = parsed;
    } else {
      lastError = 'gemini returned invalid character schema';
    }
  } catch (e) {
    lastError = (e as Error).message;
  }

  if (!character) {
    await refundCredits({
      userId: user.id,
      operation: 'character_generate',
      amount: CREDIT_COST.character_generate,
      reason: lastError ?? 'unknown',
      metadata: { desc_len: description.length },
    }).catch((err) => console.warn('[character/generate] refund failed:', err?.message));
    return NextResponse.json(
      { error: lastError ?? 'character generation failed', code: 'GEN_FAILED' },
      { status: 422 },
    );
  }

  return NextResponse.json(
    { character },
    {
      headers: {
        'X-Credits-Remaining': String(charge.balance_after),
        'X-Credits-Resets-At': charge.resets_at,
      },
    },
  );
}
