import { NextRequest, NextResponse } from 'next/server';

/**
 * POST /api/voice-clone
 * Accepts an audio file, uploads to Fish Audio to create a voice model.
 * Returns the model/voice ID for use in TTS calls.
 */
export async function POST(request: NextRequest) {
  try {
    const apiKey = process.env.FISH_AUDIO_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'Fish Audio API key not configured' }, { status: 500 });
    }

    const formData = await request.formData();
    const audioFile = formData.get('audio') as File | null;
    const title = (formData.get('title') as string) || 'Instabrain Voice Clone';

    if (!audioFile) {
      return NextResponse.json({ error: 'No audio file provided' }, { status: 400 });
    }

    console.log('Voice clone request:', {
      fileName: audioFile.name,
      fileSize: audioFile.size,
      fileType: audioFile.type,
      title,
    });

    // Preserve original audio format — do NOT retype as mpeg (M4A ≠ MP3)
    const audioBuffer = await audioFile.arrayBuffer();
    const originalType = audioFile.type || 'audio/mp4';
    const ext = originalType.includes('mp4') || originalType.includes('m4a') ? 'm4a'
               : originalType.includes('wav') ? 'wav'
               : originalType.includes('ogg') ? 'ogg'
               : 'mp3';
    const audioBlob = new Blob([audioBuffer], { type: originalType });

    // Build form data for Fish Audio
    const fishFormData = new FormData();
    fishFormData.append('voices', audioBlob, `voice_sample.${ext}`);
    fishFormData.append('title', title);
    fishFormData.append('visibility', 'private');
    fishFormData.append('type', 'tts');
    fishFormData.append('train_mode', 'fast');

    const response = await fetch('https://api.fish.audio/model', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: fishFormData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Fish Audio error:', response.status, errorText);
      return NextResponse.json(
        { error: `Fish Audio error: ${response.status}`, details: errorText },
        { status: response.status }
      );
    }

    const result = await response.json();
    console.log('Fish Audio model created:', result);

    return NextResponse.json({
      voiceId: result._id || result.id,
      title: result.title,
      status: 'created',
    });
  } catch (error: any) {
    console.error('Voice clone error:', error);
    return NextResponse.json({ error: error.message || 'Voice clone failed' }, { status: 500 });
  }
}
