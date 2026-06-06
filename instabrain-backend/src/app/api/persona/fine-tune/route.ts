import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

const SYSTEM_PROMPT_GENERATION = `Based on the following personality profile, write a system prompt (max 300 words)
that would make an AI sound like this person in conversation.

Profile:
{PROFILE}

Rules:
- Write in natural paragraphs, NOT bullet points or lists
- Write as if you're telling an actor "here's how to play this person"
- Include specific examples of what they would say
- Include specific behaviors (when X happens, they do Y)
- Use the person's actual filler words and speech patterns
- The prompt should feel warm and human, not clinical
- Write in {LANGUAGE}
- Do NOT start with "You are an AI..." — just describe the person
- Max 300 words`;

export async function PUT(req: NextRequest) {
  try {
    const { updatedProfile } = await req.json();

    if (!updatedProfile) {
      return NextResponse.json({ error: "Missing updatedProfile" }, { status: 400 });
    }

    // Regenerate base system prompt with Gemini
    const langMap: Record<string, string> = {
      "zh-TW": "繁體中文",
      "zh-CN": "简体中文",
      "en": "English",
      "ja": "日本語",
    };
    const language = langMap[updatedProfile.detected_language] || "English";

    const promptGeneration = SYSTEM_PROMPT_GENERATION
      .replace("{PROFILE}", JSON.stringify(updatedProfile, null, 2))
      .replace("{LANGUAGE}", language);

    const promptResult = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: promptGeneration }] }],
    });

    const newBaseSystemPrompt = promptResult.text || "";

    // Generate preview response with the new prompt
    const previewResult = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      config: {
        systemInstruction: newBaseSystemPrompt,
      },
      contents: [
        {
          role: "user",
          parts: [{ text: "Hey, tell me something interesting about yourself" }],
        },
      ],
    });

    const previewResponse = previewResult.text || "";

    return NextResponse.json({
      updatedProfile,
      newBaseSystemPrompt,
      previewResponse,
    });
  } catch (error) {
    console.error("Fine-tune error:", error);
    return NextResponse.json({ error: "Fine-tune failed" }, { status: 500 });
  }
}
