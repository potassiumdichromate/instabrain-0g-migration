import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

export async function POST(req: NextRequest) {
  const { messages, title } = await req.json();

  if (!messages || messages.length < 2) {
    return NextResponse.json({ error: "Need at least 2 messages" }, { status: 400 });
  }

  const conversation = messages
    .map((m: { role: string; content: string }) =>
      `${m.role === "user" ? "Visitor" : "Mind Post"}: ${m.content}`
    )
    .join("\n");

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Summarize this Deep Dive conversation with the Mind Post "${title}" in 2-3 sentences. Focus on the most interesting insight or exchange. Write in an engaging way that would make others want to have their own conversation with this Mind Post.

Conversation:
${conversation}

Summary:`,
          },
        ],
      },
    ],
  });

  return NextResponse.json({ highlight: response.text });
}
