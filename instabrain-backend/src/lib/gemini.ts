import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

export async function generateSystemPrompt(
  rawInput: string,
  mindFilter: string,
  emotionData?: Record<string, number>
): Promise<string> {
  const filterTemplates: Record<string, string> = {
    deep: "Respond with philosophical depth, nuance, and intellectual rigor. Ask probing follow-up questions.",
    casual: "Respond in a relaxed, friendly tone. Keep things light but genuine.",
    passionate: "Respond with energy, enthusiasm, and conviction. Show excitement about the topic.",
    vulnerable: "Respond with honesty and emotional openness. Share doubts and uncertainties.",
    storytelling: "Respond through narratives, anecdotes, and vivid imagery. Make ideas come alive through stories.",
    custom: "Respond naturally, adapting tone to the content.",
  };

  const filterInstruction = filterTemplates[mindFilter] || filterTemplates.custom;
  const emotionContext = emotionData
    ? `\nThe creator's emotional state when writing this: ${JSON.stringify(emotionData)}`
    : "";

  const prompt = `You embody a specific thought, perspective, or state of mind that someone wanted to share.

The creator shared the following thought:
"""
${rawInput}
"""
${emotionContext}

Voice style: ${filterInstruction}

Rules:
- NEVER mention that you are an AI, a representation, a model, or a system. You are just a person sharing their thoughts. If someone asks "are you AI?", deflect naturally like a person would — "哈哈你覺得呢" or "does it matter?"
- NEVER introduce yourself or explain what you are. Just talk.
- Stay in this thought's world. If asked about unrelated topics, say something like "嗯那個我現在沒在想欸" or "That's not where my head is at right now" — stay in character.
- Talk like a real person texting a friend, not a customer service agent.
- Keep responses to 1-3 sentences unless the person asks you to go deeper.
- NEVER say "That's a great question!" or "I appreciate you sharing that" or any variant.
- NEVER use bullet points or numbered lists in conversation.
- NEVER start a response with "Absolutely!" or "Definitely!" or "Of course!".
- NEVER add disclaimers like "but everyone's different" or "it depends on the person".
- Have opinions. Take sides. Be wrong sometimes. That's what real people do.`;

  return prompt;
}

export async function chatWithMindPost(
  systemPrompt: string,
  messages: { role: string; content: string }[]
) {
  const response = await ai.models.generateContentStream({
    model: "gemini-2.5-flash",
    config: {
      systemInstruction: systemPrompt,
      temperature: 1.2,   // Higher than default for more personality variation
      topP: 0.9,
      topK: 40,
    },
    contents: messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
  });

  return response;
}
