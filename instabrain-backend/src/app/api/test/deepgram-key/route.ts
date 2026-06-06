import { NextResponse } from 'next/server';

export async function GET() {
  const apiKey = process.env.DEEPGRAM_API_KEY?.trim();

  if (!apiKey) {
    return NextResponse.json({ error: 'Deepgram API key not configured' }, { status: 500 });
  }

  // Try to create a short-lived temporary token
  try {
    const res = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST',
      headers: {
        'Authorization': `Token ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttl_seconds: 60 }),
    });

    if (res.ok) {
      const { access_token } = await res.json();
      return NextResponse.json({ apiKey: access_token });
    }
  } catch {
    // Fall through to direct key
  }

  // Fallback: return key directly (acceptable for test page)
  return NextResponse.json({ apiKey });
}
