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

export async function POST(req: NextRequest) {
  try {
    const { testMessage, baseSystemPrompt, tempProfile } = await req.json();

    let systemPrompt = baseSystemPrompt || "";

    // If tempProfile provided, regenerate system prompt from it
    if (tempProfile) {
      const langMap: Record<string, string> = {
        "zh-TW": "繁體中文",
        "zh-CN": "简体中文",
        "en": "English",
        "ja": "日本語",
      };
      const language = langMap[tempProfile.detected_language] || "English";

      const promptGeneration = SYSTEM_PROMPT_GENERATION
        .replace("{PROFILE}", JSON.stringify(tempProfile, null, 2))
        .replace("{LANGUAGE}", language);

      const promptResult = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{ role: "user", parts: [{ text: promptGeneration }] }],
      });

      systemPrompt = promptResult.text || "";
    }

    const userMessage = testMessage || "Hey, tell me something interesting about yourself";

    const previewResult = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      config: {
        systemInstruction: systemPrompt,
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userMessage }],
        },
      ],
    });

    return NextResponse.json({
      previewResponse: previewResult.text || "",
    });
  } catch (error) {
    console.error("Preview error:", error);
    return NextResponse.json({ error: "Preview failed" }, { status: 500 });
  }
}
