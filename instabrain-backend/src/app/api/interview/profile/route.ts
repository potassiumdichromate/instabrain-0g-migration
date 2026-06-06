/**
 * GET  /api/interview/profile          → MRU profile (or 204 if none)
 * PUT  /api/interview/profile          → upsert profile (chip mode)
 *
 * Chip mode: caller supplies subtype + label + (optional org/role/level/domain).
 * NL mode: see /api/interview/profile/parse — that route returns the parsed
 * payload which the client then PUTs here.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import { INTERVIEW_SUBTYPES, type InterviewSubtype } from '@/lib/coaching/subtypes';

export const maxDuration = 15;

const VALID_SUBTYPES = Object.keys(INTERVIEW_SUBTYPES) as InterviewSubtype[];

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = createServiceSupabase();
  const { data, error } = await supabase
    .from('interview_profiles')
    .select('id, subtype, label, target_org, target_role, target_level, target_domain, signals, raw_input, last_used_at, resume_summary, target_skills, target_qualifications, practice_lang')
    .eq('creator_id', user.id)
    .order('last_used_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return new NextResponse(null, { status: 204 });

  return NextResponse.json(data);
}

export async function PUT(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    id?: string;
    subtype?: string;
    label?: string;
    target_org?: string | null;
    target_role?: string | null;
    target_level?: string | null;
    target_domain?: string | null;
    signals?: string[];
    raw_input?: string | null;
    resume_summary?: string | null;
    target_skills?: string[] | null;
    target_qualifications?: string | null;
    practice_lang?: 'en' | 'zh-TW' | 'ja' | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const subtype = body.subtype && (VALID_SUBTYPES as string[]).includes(body.subtype)
    ? (body.subtype as InterviewSubtype)
    : null;
  if (!subtype) return NextResponse.json({ error: 'Invalid subtype' }, { status: 400 });
  if (!body.label || body.label.trim().length === 0) {
    return NextResponse.json({ error: 'Missing label' }, { status: 400 });
  }

  // If signals empty, fall back to subtype defaults so the optimizer always
  // has something to bias toward.
  const signals = (Array.isArray(body.signals) && body.signals.length > 0)
    ? body.signals.slice(0, 12).map(String)
    : INTERVIEW_SUBTYPES[subtype].signals;

  const supabase = createServiceSupabase();
  const row = {
    creator_id: user.id,
    subtype,
    label: body.label.trim().slice(0, 80),
    target_org: body.target_org?.trim() || null,
    target_role: body.target_role?.trim() || null,
    target_level: body.target_level?.trim() || null,
    target_domain: body.target_domain?.trim() || null,
    signals,
    raw_input: body.raw_input ?? null,
    resume_summary: body.resume_summary?.trim() || null,
    target_skills: Array.isArray(body.target_skills) ? body.target_skills.slice(0, 20).map(String) : null,
    target_qualifications: body.target_qualifications?.trim() || null,
    practice_lang: body.practice_lang === 'en' || body.practice_lang === 'ja' || body.practice_lang === 'zh-TW' ? body.practice_lang : null,
    last_used_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  let result;
  if (body.id) {
    result = await supabase
      .from('interview_profiles')
      .update(row)
      .eq('id', body.id)
      .eq('creator_id', user.id)
      .select()
      .single();
  } else {
    result = await supabase
      .from('interview_profiles')
      .insert(row)
      .select()
      .single();
  }

  if (result.error) return NextResponse.json({ error: result.error.message }, { status: 500 });
  return NextResponse.json(result.data);
}
