import { NextRequest, NextResponse } from 'next/server';

export async function POST(request: NextRequest) {
  try {
    const { text, voiceId, format = 'mp3' } = await request.json();

    if (!text) {
      return NextResponse.json({ error: 'No text provided' }, { status: 400 });
    }

    const apiKey = process.env.FISH_AUDIO_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'Fish Audio API key not configured' }, { status: 500 });
    }

    // S2-Pro supports [bracket] emotion tags natively in the text field.
    // Tags like [laugh], [whisper], [pause] are interpreted as prosody directions.
    // Reference: https://docs.fish.audio/developer-guide/core-features/emotions
    const body: Record<string, unknown> = {
      text,
      format,
      mp3_bitrate: 128,
      latency: 'balanced',
      chunk_length: 200,
    };

    if (voiceId) {
      body.reference_id = voiceId;
    }

    const response = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'model': 's2-pro',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Fish Audio TTS error:', response.status, errorText);
      return NextResponse.json({ error: `Fish Audio error: ${response.status} — ${errorText}` }, { status: 500 });
    }

    const audioBuffer = await response.arrayBuffer();

    return new NextResponse(audioBuffer, {
      headers: {
        'Content-Type': `audio/${format}`,
        'Content-Length': audioBuffer.byteLength.toString(),
      },
    });
  } catch (error) {
    console.error('Fish TTS error:', error);
    return NextResponse.json({ error: 'TTS failed' }, { status: 500 });
  }
}
