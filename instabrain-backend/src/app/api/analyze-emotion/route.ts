import { NextRequest, NextResponse } from "next/server";
import { analyzeEmotion } from "@/lib/hume";

export async function POST(req: NextRequest) {
  if (!process.env.HUME_API_KEY) {
    return NextResponse.json({ error: "Hume API not configured" }, { status: 503 });
  }

  const { audioBase64 } = await req.json();

  if (!audioBase64) {
    return NextResponse.json({ error: "Missing audio data" }, { status: 400 });
  }

  try {
    const emotions = await analyzeEmotion(audioBase64);
    return NextResponse.json({ emotions });
  } catch (err) {
    console.error("Hume analysis error:", err);
    return NextResponse.json({ error: "Emotion analysis failed" }, { status: 500 });
  }
}
