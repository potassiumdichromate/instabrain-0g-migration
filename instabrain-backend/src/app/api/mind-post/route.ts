import { NextRequest, NextResponse } from "next/server";
import { generateSystemPrompt } from "@/lib/gemini";
import { GoogleGenAI } from "@google/genai";
import { createApiSupabase } from "@/lib/supabase-api";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

export async function POST(req: NextRequest) {
  const { rawInput, title, mindFilter, emotionData, creatorId } = await req.json();

  if (!rawInput || !title || !mindFilter) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  // Check if creator has a persona
  let personaSummary: string | null = null;
  if (creatorId) {
    const supabase = createApiSupabase();
    const { data: persona } = await supabase
      .from("creator_personas")
      .select("base_system_prompt, persona_profile")
      .eq("user_id", creatorId)
      .maybeSingle();

    if (persona?.base_system_prompt) {
      personaSummary = persona.base_system_prompt;
    }
  }

  let systemPrompt: string;

  if (personaSummary) {
    // Persona-aware: generate a post-specific prompt that COMPLEMENTS the base persona
    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{
        role: "user",
        parts: [{
          text: `This person's base personality is already captured in their Creator Persona (shown below).
Generate a COMPLEMENTARY post-specific system prompt for THIS particular thought.

Base persona (already handled separately — do NOT repeat personality traits):
"""
${personaSummary}
"""

This specific mind post:
- Thought: "${rawInput}"
- Filter: ${mindFilter}
- Emotion: ${emotionData ? JSON.stringify(emotionData) : "not provided"}

Generate a post-specific prompt (max 200 words) that focuses on:
1. The TOPIC and PERSPECTIVE of this specific thought — what's the core message?
2. The emotional state and mood for THIS moment — how are they feeling RIGHT NOW?
3. How the "${mindFilter}" filter interacts with THIS SPECIFIC PERSON's personality:
   - If filter is "deep" and person is naturally casual → they're trying to be more thoughtful than usual, might feel a bit awkward about it
   - If filter is "passionate" and person is naturally passionate → turn it up to 11, let them be intense
   - If filter is "vulnerable" and person is naturally guarded → this is rare and significant, handle with care
   - If filter is "casual" and person is naturally intense → they're deliberately relaxing, might still slip into intensity
4. What makes THIS post unique — NOT general personality

Do NOT include speaking style, filler words, or personality traits — those come from the base persona.
Do NOT add any "AI disclaimer" rules.
Write as natural paragraphs, not bullet points.`
        }],
      }],
    });

    systemPrompt = result.text || await generateSystemPrompt(rawInput, mindFilter, emotionData);
  } else {
    // No persona — fallback to standalone prompt (existing behavior)
    systemPrompt = await generateSystemPrompt(rawInput, mindFilter, emotionData);
  }

  // Generate formatted content (AI-polished version of raw input)
  // and blur_index (where to start blurring — shows enough to intrigue)
  let formattedContent = rawInput;
  let blurIndex = Math.floor(rawInput.length * 0.4); // default: show first 40%

  try {
    const formatResult = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{
        role: "user",
        parts: [{
          text: `You are a skilled editor for a social app where people share deep thoughts.

Raw user input (spoken freely, unpolished):
"""
${rawInput}
"""

Mind filter: ${mindFilter}
Title: ${title}

Do TWO things:

1. REWRITE this into a compelling, readable post (keep the same meaning and voice, but make it flow better — fix grammar, add structure, make it engaging). Keep the creator's personality and language. Under 200 words.

2. Decide WHERE to place a "blur boundary" — the post will show the first part clearly and blur the rest. Pick a character index where the visible part gives enough context to be intriguing but leaves the best part hidden. Output this as a number.

Respond in JSON: {"formatted": "...", "blur_index": 123}
Do NOT wrap in markdown code blocks.`
        }],
      }],
      config: { responseMimeType: "application/json" },
    });

    const parsed = JSON.parse(formatResult.text || "{}");
    if (parsed.formatted) formattedContent = parsed.formatted;
    if (typeof parsed.blur_index === "number") blurIndex = parsed.blur_index;
  } catch (e) {
    console.error("[mind-post] format generation failed:", e);
    // Fall back to raw input with default blur
  }

  return NextResponse.json({ systemPrompt, formattedContent, blurIndex });
}
