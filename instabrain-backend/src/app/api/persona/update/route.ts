import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { createApiSupabase } from "@/lib/supabase-api";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

// Source weights for EMA updates
// Reference: Cold_Start_Personality_Modeling_Research.md §9.5
const SOURCE_WEIGHTS: Record<string, number> = {
  calibration: 1.0,
  mind_post: 0.3,
  conversation: 0.1,
  manual_edit: 0.8,
};

const CONFIDENCE_DELTAS: Record<string, number> = {
  mind_post: 0.03,
  conversation: 0.008,
};

const PERSONA_SIGNAL_EXTRACTION_PROMPT = `Analyze this Mind Post content and extract personality knowledge as triples.

Mind Post Content:
{content}

Mind Filter: {filter}

Current Persona Summary:
{persona_summary}

Output JSON:
{
  "triples": [
    {
      "subject": "creator",
      "predicate": "speaks_like" | "values" | "knows_about" | "reacts_to_challenge_by" | "expresses_emotion_by" | "uses_humor_like",
      "object": "specific observation",
      "category": "speech_style" | "personality_trait" | "topic_expertise" | "behavioral_anchor" | "value_belief" | "relationship_style",
      "confidence": 0.0-1.0
    }
  ],
  "dimension_adjustments": {
    // Only include dimensions that should change based on this content
    "expressiveness": { "direction": "increase" | "decrease", "magnitude": 0.1-0.5, "evidence": "..." },
    "curiosity": { "direction": "increase" | "decrease", "magnitude": 0.1-0.5, "evidence": "..." }
    // ... etc., only include dimensions with clear evidence
  },
  "has_new_info": boolean
}

Rules:
- Only extract signals that provide NEW information or MODIFY existing traits
- If Mind Post is consistent with existing persona, set has_new_info: false
- Max 5 triples per extraction
- Confidence: 0.3 for single observation, 0.6+ for strong signal
- dimension_adjustments: only include dimensions with clear evidence from this content`;

export async function POST(req: NextRequest) {
  try {
    const { creatorId, source, content, filter, conversationId } = await req.json();

    if (!creatorId || !source) {
      return NextResponse.json({ error: "Missing creatorId or source" }, { status: 400 });
    }

    const supabase = createApiSupabase();

    // Fetch current persona
    const { data: persona, error: personaError } = await supabase
      .from("creator_personas")
      .select("persona_profile, confidence, update_count")
      .eq("user_id", creatorId)
      .maybeSingle();

    if (personaError || !persona) {
      return NextResponse.json({ error: "Persona not found" }, { status: 404 });
    }

    // Determine content to analyze
    let analysisContent = content || "";
    let analysisFilter = filter || "casual";

    // If source is conversation, fetch conversation messages
    if (source === "conversation" && conversationId) {
      const { data: messages } = await supabase
        .from("messages")
        .select("role, content")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true })
        .limit(20);

      if (messages && messages.length > 0) {
        analysisContent = messages
          .filter((m) => m.role === "user")
          .map((m) => m.content)
          .join("\n");
      }
    }

    if (!analysisContent) {
      return NextResponse.json({ updated: false, reason: "No content to analyze" });
    }

    // Extract personality signals via Gemini
    const prompt = PERSONA_SIGNAL_EXTRACTION_PROMPT
      .replace("{content}", analysisContent)
      .replace("{filter}", analysisFilter)
      .replace("{persona_summary}", JSON.stringify(persona.persona_profile?.personality_essence || {}));

    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      config: { responseMimeType: "application/json" },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
    });

    let extracted;
    try {
      extracted = JSON.parse(result.text || "{}");
    } catch {
      return NextResponse.json({ updated: false, reason: "Failed to parse extraction" });
    }

    if (!extracted.has_new_info) {
      return NextResponse.json({ updated: false, reason: "No new personality signals" });
    }

    // Insert KG triples
    const triples = (extracted.triples || []).slice(0, 5);
    if (triples.length > 0) {
      const kgRows = triples.map((t: any) => ({
        creator_id: creatorId,
        subject: t.subject || "creator",
        predicate: t.predicate,
        object: t.object,
        category: t.category,
        confidence: t.confidence || 0.3,
        source_type: source,
        evidence_count: 1,
      }));

      await supabase.from("persona_knowledge_graph").insert(kgRows);
    }

    // Apply dimension adjustments via EMA
    const adjustments = extracted.dimension_adjustments || {};
    const weight = SOURCE_WEIGHTS[source] || 0.1;
    const currentConfidence = persona.confidence ?? 0.4;

    const dimensionMap: Record<string, string> = {
      expressiveness: "expressiveness",
      curiosity: "curiosity_level",
      directness: "directness",
      warmth: "warmth",
      humor: "humor",
      openness_to_challenge: "openness_to_challenge",
      emotional_depth: "emotional_depth",
      analytical_tendency: "analytical_tendency",
    };

    const traits = { ...(persona.persona_profile?.personality_traits || {}) };
    let updated = false;

    for (const [dim, adj] of Object.entries(adjustments) as [string, any][]) {
      const traitKey = dimensionMap[dim];
      if (!traitKey || !adj?.direction || !adj?.magnitude) continue;

      const currentValue = Number(traits[traitKey]) || 5;
      const learningRate = weight * (1 - currentConfidence);
      const delta = learningRate * adj.magnitude * (adj.direction === "increase" ? 1 : -1);
      const newValue = Math.max(1, Math.min(10, currentValue + delta));

      traits[traitKey] = Math.round(newValue * 10) / 10;
      updated = true;
    }

    // Update persona with new traits and confidence
    if (updated) {
      const confidenceDelta = CONFIDENCE_DELTAS[source] || 0.008;
      const newConfidence = Math.min(0.95, currentConfidence + confidenceDelta);

      await supabase
        .from("creator_personas")
        .update({
          persona_profile: {
            ...persona.persona_profile,
            personality_traits: traits,
          },
          confidence: newConfidence,
          update_count: (persona.update_count ?? 0) + 1,
          last_updated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", creatorId);
    }

    return NextResponse.json({
      updated,
      triplesAdded: triples.length,
      adjustments: Object.keys(adjustments),
      newConfidence: updated
        ? Math.min(0.95, (currentConfidence) + (CONFIDENCE_DELTAS[source] || 0.008))
        : currentConfidence,
    });
  } catch (error) {
    console.error("Persona update error:", error);
    return NextResponse.json({ error: "Persona update failed" }, { status: 500 });
  }
}
