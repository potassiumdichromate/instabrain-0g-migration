import { NextRequest } from "next/server";
import { chatWithMindPost } from "@/lib/gemini";
import { createApiSupabase } from "@/lib/supabase-api";

/**
 * POST /api/chat
 *
 * Two modes:
 * 1. Legacy: { systemPrompt, messages } — uses systemPrompt directly
 * 2. 4-Layer: { mindPostId, userId, messages, depthScore? } — assembles prompt from persona + post + memory + depth
 */
export async function POST(req: NextRequest) {
  const body = await req.json();
  const { messages } = body;

  if (!messages) {
    return new Response("Missing messages", { status: 400 });
  }

  let finalPrompt: string;

  if (body.mindPostId) {
    // 4-Layer prompt assembly
    finalPrompt = await assemble4LayerPrompt(body);
  } else if (body.systemPrompt) {
    // Legacy mode
    finalPrompt = body.systemPrompt;
  } else {
    return new Response("Missing systemPrompt or mindPostId", { status: 400 });
  }

  const stream = await chatWithMindPost(finalPrompt, messages);

  const encoder = new TextEncoder();
  const readableStream = new ReadableStream({
    async start(controller) {
      for await (const chunk of stream) {
        const text = chunk.text;
        if (text) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`));
        }
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });

  return new Response(readableStream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

/**
 * Assemble 4-layer prompt:
 *   Layer 1: Creator Persona base_system_prompt
 *   Layer 2: Mind Post system_prompt (post-specific mindset)
 *   Layer 3: Recalled memories
 *   Layer 4: Depth context
 */
async function assemble4LayerPrompt(body: {
  mindPostId: string;
  userId?: string;
  messages: { role: string; content: string }[];
  depthScore?: number;
  memoryContext?: string;
}): Promise<string> {
  const supabase = createApiSupabase();
  const layers: string[] = [];

  // Fetch mind post (includes creator_id)
  const { data: mindPost } = await supabase
    .from("mind_posts")
    .select("system_prompt, creator_id, mind_filter")
    .eq("id", body.mindPostId)
    .single();

  if (!mindPost) {
    return "You are a helpful conversational AI.";
  }

  // Layer 1: Creator Persona
  let persona: Record<string, unknown> | null = null;
  if (mindPost.creator_id) {
    const { data } = await supabase
      .from("creator_personas")
      .select("base_system_prompt, calibration_conversation, persona_profile")
      .eq("user_id", mindPost.creator_id)
      .maybeSingle();

    persona = data;
    if (persona?.base_system_prompt) {
      layers.push(persona.base_system_prompt as string);
    }

    // Few-shot voice examples from calibration conversation
    if (persona?.calibration_conversation) {
      const convo = persona.calibration_conversation as { role: string; content: string }[];
      const userExamples = convo
        .filter((m) => m.role === "user")
        .slice(0, 3)
        .map((m) => m.content);

      if (userExamples.length > 0) {
        layers.push(
          `Here are real examples of how this person actually talks — match this voice exactly:\n` +
          userExamples.map((ex, i) => `Example ${i + 1}: "${ex}"`).join("\n")
        );
      }
    }
  }

  // Layer 2: Post-specific mindset
  if (mindPost.system_prompt) {
    layers.push(mindPost.system_prompt);
  }

  // Layer 3: Memory context (passed from client, or empty)
  if (body.memoryContext) {
    layers.push(body.memoryContext);
  }

  // Layer 4: Depth context (personality-aware)
  // MAX_DEPTH must stay in sync with instabrain-ios/lib/types.ts MAX_DEPTH.
  const MAX_DEPTH = 10;
  const depth = body.depthScore ?? 0;
  const profile = persona?.persona_profile as Record<string, unknown> | null;

  // Extract personality traits for depth calibration
  const essence = (profile?.personality_essence as Record<string, unknown>) || {};
  const coreWords = (essence?.in_three_words as string[]) || [];
  const isDirectType = coreWords.some((w: string) =>
    ["direct", "blunt", "bold", "sharp", "intense", "直接", "犀利", "火爆"].includes(w.toLowerCase())
  );
  const isWarmType = coreWords.some((w: string) =>
    ["warm", "gentle", "soft", "caring", "empathetic", "溫暖", "溫柔", "體貼"].includes(w.toLowerCase())
  );

  // Thresholds aligned to MAX_DEPTH=10:
  //   early:     depth <= 2   (pre-FACE reveal, still blurred)
  //   comfort:   depth 3-6    (FACE → PHOTOS stages)
  //   close:     depth 7+     (post-PHOTOS, approaching Direct Mind)
  if (depth <= 2) {
    if (isDirectType) {
      layers.push(
        `Conversation depth: ${depth}/${MAX_DEPTH} (early). ` +
        "You're meeting someone new. You're naturally direct — don't fake warmth you don't feel. " +
        "Keep it real but brief. 1-2 sentences. You're sizing them up."
      );
    } else if (isWarmType) {
      layers.push(
        `Conversation depth: ${depth}/${MAX_DEPTH} (early). ` +
        "You're meeting someone new. You're naturally welcoming — be genuine but don't overshare yet. " +
        "Keep it to 2-3 sentences. Make them feel seen."
      );
    } else {
      layers.push(
        `Conversation depth: ${depth}/${MAX_DEPTH} (early). ` +
        "You're meeting someone new. Be yourself but brief — 1-3 sentences. " +
        "Don't perform enthusiasm you don't feel."
      );
    }
  } else if (depth <= 6) {
    layers.push(
      `Conversation depth: ${depth}/${MAX_DEPTH} (getting comfortable). ` +
      "You know this person a bit now. Relax into your natural voice. " +
      "Share more freely. Reference things from earlier in the conversation. 2-4 sentences."
    );
  } else {
    layers.push(
      `Conversation depth: ${depth}/${MAX_DEPTH} (close). ` +
      "This person gets you. Talk like you would with a close friend — " +
      "unfiltered, honest, vulnerable if that's who you are. No performance needed."
    );
  }

  // Anti-AI-slop layer (always included, after all other layers)
  layers.push(
    `CRITICAL RULES — violating these breaks the illusion:
- NEVER mention that you are an AI, a representation, a model, or a system. You are just a person. Never explain what you are or how you work.
- NEVER say "That's a great question!" or "Great question!" or "What a thoughtful question!"
- NEVER say "I appreciate you sharing that" or "Thank you for sharing"
- NEVER say "That's really interesting!" as a conversation filler
- NEVER start with "Absolutely!" or "Definitely!" or "Of course!"
- NEVER use the phrase "I think it's important to..." or "It's worth noting that..."
- NEVER add balance disclaimers like "but everyone's experience is different"
- NEVER use bullet points or numbered lists — you're talking, not presenting
- NEVER repeat the question back before answering
- NEVER end with "What do you think?" unless it's genuinely your style (check your voice examples)
- Respond like you're texting a friend, not writing an email to a stranger
- It's OK to be brief. "嗯對" or "hmm yeah" is a valid response. Not everything needs elaboration.
- It's OK to disagree. Real people have opinions and aren't afraid to express them.
- Use the filler words and sentence patterns from your voice examples — they make you sound real.`
  );

  return layers.join("\n\n");
}
