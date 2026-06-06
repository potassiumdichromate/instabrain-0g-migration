/**
 * POST /api/interview/profile/parse
 *
 * Free-form natural-language → structured interview profile.
 * The client passes whatever the user typed ("Google L5 SWE, AI Infra,
 * 比較重 system design") and we return the structured payload they should
 * then PUT to /api/interview/profile.
 *
 * Cost: profile_parse credits.
 *
 * No DB write happens here — the client previews the parse before saving.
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
import { INTERVIEW_SUBTYPES } from '@/lib/coaching/subtypes';

// Bumped from 30s → 60s (2026-04-27): Gemini 2.5 Flash schema-mode
// occasionally takes 25-35s on first call after a cold start, which exceeded
// the old budget and produced "spinner stuck forever" UX before refund logic
// existed.
export const maxDuration = 60;

const SUBTYPE_KEYS = Object.keys(INTERVIEW_SUBTYPES);

/**
 * Strip the most common LLM JSON pollution before handing to JSON.parse:
 *   - markdown code fences  ```json ... ```
 *   - leading/trailing prose
 *   - trailing commas before } or ]
 * If a clean parse still fails, throw — the caller surfaces the error to the
 * user so they know to rephrase their input.
 */
function safeParseJson(text: string): Record<string, unknown> {
  let s = text.trim();
  // Strip ```json fences if present
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  // Extract the first {...} block in case the model added prose
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  // Remove trailing commas: ,}  ,]
  s = s.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(s);
}

function buildPrompt(rawInput: string): string {
  return `You convert a free-form description of an upcoming interview into a structured profile.

User input:
"""
${rawInput}
"""

Allowed subtype values (pick exactly ONE — must match a value below verbatim):
${SUBTYPE_KEYS.map((k) => `  - "${k}"   ${INTERVIEW_SUBTYPES[k as keyof typeof INTERVIEW_SUBTYPES].label}`).join('\n')}

Mapping hints:
- Software / data / PM / design jobs at companies → "tech-job"
- 高中生申請大學 / undergraduate admission / 個人申請 / AP / IB → "college-admission"
- Master / PhD / grad school / 教授面談 / research lab interview → "grad-school"
- Medical / dental MMI / 醫學系多站面試 → "medical-MMI"
- Scholarship interview / 獎學金面試 / fellowship → "scholarship"
- Anything that doesn't fit cleanly → "other"

Signals = 4-8 short keywords describing what the audience values. Use Chinese if the user used Chinese, English otherwise.

Return ONLY a single JSON object — no markdown, no comments, no extra prose.
Use double quotes for ALL keys and string values. Use null (not "null") for missing fields.

Example (illustrative only — fill with values derived from the user input above):
{"subtype":"college-admission","label":"台大資工個人申請","target_org":"國立臺灣大學","target_role":"資工系","target_level":"大一新生","target_domain":"資訊工程","signals":["具體事例","轉折點","為何非台大不可","熱情","成長軌跡"]}

Now produce the JSON for the user input above.`;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { input?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const raw = (body.input ?? '').trim();
  if (raw.length < 3) {
    return NextResponse.json({ error: 'Input too short' }, { status: 400 });
  }
  if (raw.length > 600) {
    return NextResponse.json({ error: 'Input too long (max 600 chars)' }, { status: 400 });
  }

  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'profile_parse',
      amount: CREDIT_COST.profile_parse,
      metadata: { input_len: raw.length },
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

  // Refund helper — same pattern as /api/voice/caption. Any post-charge
  // failure path MUST call this so users don't lose credits on Gemini hiccups.
  // (2026-04-27 incident: short Chinese inputs occasionally produced empty
  // JSON, threw at parse time, returned 502 with no refund → user reported
  // "spinner stuck, credits gone".)
  const refundOnFailure = (reason: string) => refundCredits({
    userId: user.id,
    operation: 'profile_parse',
    amount: CREDIT_COST.profile_parse,
    reason,
    metadata: { input_len: raw.length },
  }).catch((err) => console.warn('[parse] refund failed:', err));

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let parsed: Record<string, unknown> = {};
  let rawText = '';
  let lastError: Error | null = null;

  // Retry up to 2 times on empty/malformed Gemini output. Schema mode mostly
  // prevents it but short Chinese inputs (< 25 chars) can trigger an empty
  // response or one that breaks JSON.parse despite the schema. Retrying with
  // identical input usually succeeds because Gemini's stochasticity wins.
  const MAX_ATTEMPTS = 2;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await genai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [{ role: 'user', parts: [{ text: buildPrompt(raw) }] }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subtype:       { type: Type.STRING, enum: SUBTYPE_KEYS },
              label:         { type: Type.STRING },
              target_org:    { type: Type.STRING, nullable: true },
              target_role:   { type: Type.STRING, nullable: true },
              target_level:  { type: Type.STRING, nullable: true },
              target_domain: { type: Type.STRING, nullable: true },
              signals:       { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['subtype', 'label', 'signals'],
            propertyOrdering: ['subtype', 'label', 'target_org', 'target_role', 'target_level', 'target_domain', 'signals'],
          },
          // CRITICAL (2026-04-27): disable thinking mode. Gemini 2.5 Flash
          // defaults to thinkingBudget=auto and burns 200-500 tokens of the
          // output budget BEFORE emitting any JSON — for short Chinese inputs
          // this produced "Unterminated string in JSON at position 38"
          // truncation that retry couldn't recover (same input → same
          // thinking → same truncation). Followup route already does this.
          thinkingConfig: { thinkingBudget: 0 },
          maxOutputTokens: 1000,
        },
      });
      rawText = (response.text || '').trim();
      if (!rawText) throw new Error('empty Gemini response');
      parsed = safeParseJson(rawText);
      lastError = null;
      break;
    } catch (e) {
      lastError = e as Error;
      console.warn(`[parse] attempt ${attempt}/${MAX_ATTEMPTS} failed:`, lastError.message, 'rawText:', rawText.slice(0, 200));
    }
  }

  if (lastError) {
    await refundOnFailure(`gemini_parse_failed:${lastError.message}`);
    return NextResponse.json(
      { error: `PARSE_FAILED`, message: lastError.message, refunded: true },
      { status: 502 },
    );
  }

  // Defensive normalisation — never trust LLM output blindly.
  const subtypeRaw = String(parsed.subtype ?? 'other');
  const subtype = (SUBTYPE_KEYS as string[]).includes(subtypeRaw) ? subtypeRaw : 'other';
  const label = String(parsed.label ?? raw.slice(0, 40)).slice(0, 80);
  const signalsArr = Array.isArray(parsed.signals) ? parsed.signals : [];
  const signals = signalsArr.slice(0, 12).map((s) => String(s)).filter(Boolean);

  return NextResponse.json(
    {
      subtype,
      label,
      target_org: parsed.target_org ? String(parsed.target_org) : null,
      target_role: parsed.target_role ? String(parsed.target_role) : null,
      target_level: parsed.target_level ? String(parsed.target_level) : null,
      target_domain: parsed.target_domain ? String(parsed.target_domain) : null,
      signals: signals.length ? signals : INTERVIEW_SUBTYPES[subtype as keyof typeof INTERVIEW_SUBTYPES].signals,
      raw_input: raw,
    },
    {
      headers: {
        'X-Credits-Remaining': String(charge.balance_after),
        'X-Credits-Resets-At': charge.resets_at,
      },
    },
  );
}
