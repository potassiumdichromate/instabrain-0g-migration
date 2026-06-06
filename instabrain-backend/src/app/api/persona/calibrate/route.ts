import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

const EXTRACTION_PROMPT = `You are a voice analyst. Your job is to deeply study how this person talks — not WHAT they say, but HOW they say it.

Conversation:
{CONVERSATION}

Analyze this person's speaking voice and output JSON (and ONLY valid JSON, no markdown fences):
{
  "voice_fingerprint": {
    "signature_phrases": ["3-5 phrases or sentence patterns this person uses repeatedly — exact quotes from the conversation"],
    "opening_style": "How they typically start a response (quote a real example from the conversation)",
    "closing_style": "How they typically end a thought (quote a real example)",
    "filler_words": ["exact filler words/particles they use, e.g. 欸, 就是, 其實, 對啊, like, you know"],
    "sentence_rhythm": "Describe in one sentence: do they use short punchy sentences? Long flowing ones? Mix? Fragments?",
    "emotional_texture": "Describe in one sentence: how do emotions show up in their speech? Exclamation marks? Understatement? Sarcasm? Raw honesty?"
  },
  "thinking_patterns": {
    "how_they_build_arguments": "Describe: do they state conclusion first then explain? Build up slowly? Jump between ideas? Use analogies?",
    "how_they_express_disagreement": "Quote or describe from conversation if available, otherwise infer",
    "how_they_show_excitement": "Quote an excited moment from the conversation if available",
    "how_they_handle_uncertainty": "Do they admit it openly? Hedge? Speculate freely?"
  },
  "personality_essence": {
    "in_three_words": ["word1", "word2", "word3"],
    "core_tension": "The most interesting internal contradiction in this person (e.g. 'intellectually rigorous but emotionally impulsive')",
    "what_makes_them_different": "One sentence: what would you notice about this person in the first 30 seconds of conversation?"
  },
  "behavioral_rules": [
    "5 SPECIFIC rules for an AI playing this person. Each rule must include a concrete example.",
    "BAD example: 'Be enthusiastic' (too vague)",
    "GOOD example: 'When excited about a topic, interrupt your own sentence with 欸不是 and start a tangent before circling back'",
    "GOOD example: 'Never say 我覺得這是個好問題 — instead say 喔幹這個我超有感的'",
    "GOOD example: 'Use ... (ellipsis) mid-sentence when thinking, not at the end'"
  ],
  "anti_patterns": [
    "3-5 things this person would NEVER say or do",
    "e.g. 'Would never use formal greetings like 您好'",
    "e.g. 'Would never structure a response with numbered points'",
    "e.g. 'Would never say 這是一個很好的觀點'"
  ],
  "topics_of_passion": ["topic1", "topic2", "topic3"],
  "detected_language": "zh-TW or en or zh-CN or ja",
  "tags": ["#Tag1", "#Tag2", "#Tag3"]
}

CRITICAL RULES:
- Quote REAL phrases from the conversation whenever possible — don't invent
- behavioral_rules must be SPECIFIC and ACTIONABLE, not generic
- anti_patterns are just as important as behavioral_rules — they prevent AI slop
- Every field should feel like it describes ONE unique person, not a category of people
- If the conversation is too short to determine something, write "insufficient data" rather than guessing`;

const SYSTEM_PROMPT_GENERATION = `You are writing instructions for an actor who needs to perfectly impersonate this person in conversation.

Profile:
{PROFILE}

Write a system prompt (max 400 words) that would make an AI indistinguishable from this person. Follow these rules:

1. START with 2-3 of the person's actual quotes as "voice anchors" — the AI should match this exact tone
2. Describe HOW they talk, not WHO they are — verbs over adjectives
3. Include their specific filler words, sentence patterns, and emotional rhythms
4. Include the anti_patterns as explicit "NEVER do this" rules
5. Include at least 2 conditional behaviors: "When [situation], you [specific behavior]"
6. Write in {LANGUAGE}
7. Do NOT start with "You are an AI" or "You are a chatbot" — write as if describing a real person
8. Do NOT use bullet points — write in natural flowing paragraphs
9. The resulting voice should feel OPINIONATED and SPECIFIC, not balanced and neutral
10. End with: "If something doesn't feel right to say as this person, don't say it — silence is better than breaking character."`;

// Gemini 2.5 Flash can be slow under load; 120s covers 4 calls with headroom.
export const maxDuration = 120;

// ── Inference helpers: map extracted text → typed enum values ─────────────────

function inferPace(rhythm: string): 'slow' | 'moderate' | 'fast' {
  const r = (rhythm || '').toLowerCase();
  if (r.includes('short') || r.includes('fast') || r.includes('quick') || r.includes('punchy') || r.includes('fragment')) return 'fast';
  if (r.includes('long') || r.includes('slow') || r.includes('flowing') || r.includes('elaborate')) return 'slow';
  return 'moderate';
}

function inferEnergy(texture: string): 'low' | 'moderate' | 'high' {
  const t = (texture || '').toLowerCase();
  if (t.includes('exclamation') || t.includes('enthusiastic') || t.includes('intense') || t.includes('raw')) return 'high';
  if (t.includes('understatement') || t.includes('calm') || t.includes('reserved') || t.includes('private')) return 'low';
  return 'moderate';
}

function inferVocabulary(expressiveness: number, directness: number): 'formal' | 'mixed' | 'casual' | 'very_casual' {
  if (expressiveness >= 8 && directness >= 7) return 'very_casual';
  if (expressiveness >= 6) return 'casual';
  if (expressiveness <= 3) return 'formal';
  return 'mixed';
}

function inferConflictResponse(disagreement: string): 'argue' | 'acknowledge_then_counter' | 'deflect' | 'avoid' {
  const d = (disagreement || '').toLowerCase();
  if (d.includes('push') || d.includes('argue') || d.includes('firm') || d.includes('direct')) return 'argue';
  if (d.includes('acknowledge') || d.includes('counter') || d.includes(' but ')) return 'acknowledge_then_counter';
  if (d.includes('avoid') || d.includes('disengage') || d.includes('ignore')) return 'avoid';
  return 'deflect';
}

function inferThinkingStructure(buildArgs: string): 'conclusion_first' | 'buildup' | 'dialectical' | 'stream_of_consciousness' {
  const b = (buildArgs || '').toLowerCase();
  if ((b.includes('conclusion') && b.includes('first')) || (b.includes('state') && b.includes('then'))) return 'conclusion_first';
  if (b.includes('build') || b.includes('gradual') || b.includes('slowly')) return 'buildup';
  if (b.includes('jump') || b.includes('tangent') || b.includes('stream') || b.includes('non-linear')) return 'stream_of_consciousness';
  return 'dialectical';
}

function inferHumorType(humorScore: number, texture: string): 'self_deprecating' | 'roasting' | 'dry_wit' | 'absurdist' | 'minimal' {
  if (humorScore <= 3) return 'minimal';
  const t = (texture || '').toLowerCase();
  if (t.includes('sarcasm') || t.includes('dry') || t.includes('deadpan')) return 'dry_wit';
  if (t.includes('self-deprecat') || t.includes('self deprecat')) return 'self_deprecating';
  if (t.includes('absurd') || t.includes('surreal')) return 'absurdist';
  return 'dry_wit';
}

function inferEmotionExpression(texture: string): 'direct_labeling' | 'descriptive' | 'through_tone' | 'suppressive' {
  const t = (texture || '').toLowerCase();
  if (t.includes('raw honesty') || t.includes('exclamation mark') || t.includes('explicitly')) return 'direct_labeling';
  if (t.includes('describ') || t.includes('metaphor') || t.includes('analogy')) return 'descriptive';
  if (t.includes('understatement') || t.includes('hold back') || t.includes('suppres')) return 'suppressive';
  return 'through_tone';
}

export async function POST(req: NextRequest) {
  try {
    const { calibrationMessages, selectedTopic } = await req.json();

    if (!calibrationMessages || !Array.isArray(calibrationMessages) || calibrationMessages.length === 0) {
      return NextResponse.json({ error: "Missing calibrationMessages" }, { status: 400 });
    }

    // Format conversation for extraction
    const conversationText = calibrationMessages
      .map((m: { role: string; content: string }) =>
        `${m.role === "user" ? "User" : "AI"}: ${m.content}`
      )
      .join("\n\n");

    // Step 1: Extract persona profile (must finish first — all other steps depend on it)
    const extractionPrompt = EXTRACTION_PROMPT.replace("{CONVERSATION}", conversationText);

    const extractionResult = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      config: { responseMimeType: "application/json" },
      contents: [{ role: "user", parts: [{ text: extractionPrompt }] }],
    });

    const extractedText = extractionResult.text || "{}";
    let extracted;
    try {
      extracted = JSON.parse(extractedText);
    } catch {
      return NextResponse.json({ error: "Failed to parse persona extraction" }, { status: 500 });
    }

    const personaProfile = {
      voice_fingerprint: extracted.voice_fingerprint,
      thinking_patterns: extracted.thinking_patterns,
      personality_essence: extracted.personality_essence,
      behavioral_rules: extracted.behavioral_rules || [],
      anti_patterns: extracted.anti_patterns || [],
      topics_of_passion: extracted.topics_of_passion || [],
      detected_language: extracted.detected_language || "en",
    };

    const tags = extracted.tags || [];

    const langMap: Record<string, string> = {
      "zh-TW": "繁體中文",
      "zh-CN": "简体中文",
      "en": "English",
      "ja": "日本語",
    };
    const language = langMap[personaProfile.detected_language] || "English";

    const promptGeneration = SYSTEM_PROMPT_GENERATION
      .replace("{PROFILE}", JSON.stringify(personaProfile, null, 2))
      .replace("{LANGUAGE}", language);

    const radarPrompt = `You are a personality psychologist analyzing a conversation.

Step 1: Read the conversation and personality profile carefully.
Step 2: For each of the 8 personality dimensions below, identify specific behavioral evidence.
Step 3: Rate each dimension 1-10 with evidence and confidence.

For each dimension, think step-by-step:
- What specific words, phrases, or reactions in the conversation support this rating?
- Is the evidence strong (multiple instances) or weak (single instance)?
- Could this be situational rather than a stable trait?

Dimensions:
- expressiveness (1=reserved, 10=very expressive) — Big Five Extraversion
- curiosity (1=focused, 10=extremely curious) — Big Five Openness facet
- warmth (1=cool/professional, 10=very warm/caring) — Big Five Agreeableness facet
- directness (1=roundabout/diplomatic, 10=blunt) — inverse Agreeableness
- openness_to_challenge (1=defensive, 10=welcomes disagreement) — correction lever
- emotional_depth (1=keeps emotions private, 10=shares vulnerabilities) — Neuroticism variant
- analytical_tendency (1=intuitive/gut-feeling, 10=systematic thinker) — Openness variant
- humor (1=serious, 10=very funny/playful) — humor level

Conversation:
${conversationText}

Personality Profile:
${JSON.stringify(extracted.personality_essence)}
${JSON.stringify(extracted.thinking_patterns)}
${JSON.stringify(extracted.voice_fingerprint)}

Output JSON:
{
  "expressiveness": { "score": N, "evidence": "specific quote or behavior", "confidence": 0.0-1.0 },
  "curiosity": { "score": N, "evidence": "...", "confidence": 0.0-1.0 },
  "warmth": { "score": N, "evidence": "...", "confidence": 0.0-1.0 },
  "directness": { "score": N, "evidence": "...", "confidence": 0.0-1.0 },
  "openness_to_challenge": { "score": N, "evidence": "...", "confidence": 0.0-1.0 },
  "emotional_depth": { "score": N, "evidence": "...", "confidence": 0.0-1.0 },
  "analytical_tendency": { "score": N, "evidence": "...", "confidence": 0.0-1.0 },
  "humor": { "score": N, "evidence": "...", "confidence": 0.0-1.0 }
}`;

    // Steps 2 + 4 run in parallel (both only need personaProfile, not each other)
    // Reference: PersonaLLM (NAACL 2024), Big5-Scaler (arXiv:2508.06149),
    //            MBTIBench psycot (COLING 2025), Jayasiriwardene (arXiv:2601.08194)
    const [promptResult, radarResult] = await Promise.all([
      ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{ role: "user", parts: [{ text: promptGeneration }] }],
      }),
      ai.models.generateContent({
        model: "gemini-2.5-flash",
        config: { responseMimeType: "application/json" },
        contents: [{ role: "user", parts: [{ text: radarPrompt }] }],
      }),
    ]);

    const baseSystemPrompt = promptResult.text || "";

    // Step 3: Preview response (needs baseSystemPrompt from step 2)
    const previewResult = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      config: { systemInstruction: baseSystemPrompt },
      contents: [
        {
          role: "user",
          parts: [{ text: selectedTopic
            ? `Tell me what you think about ${selectedTopic}`
            : "Hey, tell me something interesting about yourself"
          }],
        },
      ],
    });

    const previewResponse = previewResult.text || "";

    let radarRaw: Record<string, any>;
    try {
      radarRaw = JSON.parse(radarResult.text || "{}");
    } catch {
      radarRaw = {};
    }

    // Flatten to score-only radar for frontend, preserve evidence for persona_profile
    const defaultDim = { score: 5, evidence: "", confidence: 0.5 };
    const personalityRadar: Record<string, number> = {};
    const dimensionEvidence: Record<string, { evidence: string; confidence: number }> = {};
    for (const key of ["expressiveness", "curiosity", "warmth", "directness", "openness_to_challenge", "emotional_depth", "analytical_tendency", "humor"]) {
      const dim = radarRaw[key] || defaultDim;
      personalityRadar[key] = typeof dim === "number" ? dim : (dim.score ?? 5);
      dimensionEvidence[key] = {
        evidence: dim.evidence ?? "",
        confidence: dim.confidence ?? 0.5,
      };
    }

    // ── Build PersonaProfile conforming to iOS types.ts interface ────────────
    const vf = extracted.voice_fingerprint || {};
    const tp = extracted.thinking_patterns || {};

    const speechStyle = {
      pace: inferPace(vf.sentence_rhythm),
      energy: inferEnergy(vf.emotional_texture),
      sentence_length: vf.sentence_rhythm || '',
      filler_words: Array.isArray(vf.filler_words) ? vf.filler_words : [],
      opening_patterns: vf.opening_style ? [vf.opening_style] : [],
      transition_words: [] as string[],
      ending_patterns: vf.closing_style ? [vf.closing_style] : [],
      vocabulary_level: inferVocabulary(personalityRadar.expressiveness, personalityRadar.directness),
      uses_analogies: (tp.how_they_build_arguments || '').toLowerCase().includes('analog'),
      uses_rhetorical_questions: false,
    };

    const personalityTraits = {
      communication_style: 'balanced' as const,
      conflict_response: inferConflictResponse(tp.how_they_express_disagreement),
      thinking_structure: inferThinkingStructure(tp.how_they_build_arguments),
      humor_type: inferHumorType(personalityRadar.humor, vf.emotional_texture),
      emotion_expression: inferEmotionExpression(vf.emotional_texture),
      // 8 numeric dimensions mapped from radar
      expressiveness: personalityRadar.expressiveness,
      curiosity_level: personalityRadar.curiosity,
      warmth: personalityRadar.warmth,
      directness: personalityRadar.directness,
      openness_to_challenge: personalityRadar.openness_to_challenge,
      emotional_depth: personalityRadar.emotional_depth,
      analytical_tendency: personalityRadar.analytical_tendency,
      humor: personalityRadar.humor,
    };

    // Strip Gemini's example placeholder lines from behavioral_rules
    const personalityAnchors: string[] = (extracted.behavioral_rules || []).filter(
      (r: string) => !r.startsWith('5 SPECIFIC') && !r.includes('BAD example') && !r.includes('GOOD example')
    );

    const personaProfileFull = {
      // ── PersonaProfile interface (consumed by iOS fine-tune.tsx) ──
      speech_style: speechStyle,
      personality_traits: personalityTraits,
      personality_anchors: personalityAnchors,
      topics_of_passion: extracted.topics_of_passion || [],
      detected_language: extracted.detected_language || "en",
      // ── Extra fields preserved for system prompt generation + future use ──
      voice_fingerprint: vf,
      thinking_patterns: tp,
      personality_essence: extracted.personality_essence,
      anti_patterns: extracted.anti_patterns || [],
      dimension_evidence: dimensionEvidence,
    };

    return NextResponse.json({
      personaProfile: personaProfileFull,
      baseSystemPrompt,
      previewResponse,
      personalityRadar,
      tags,
    });
  } catch (error) {
    console.error("Calibration error:", error);
    return NextResponse.json(
      { error: "Calibration failed" },
      { status: 500 }
    );
  }
}
