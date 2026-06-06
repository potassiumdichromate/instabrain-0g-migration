/**
 * GET/POST /api/account/feedback-reward
 *
 * Stores a short competition-oriented feedback survey and grants a one-time
 * 500 credit reward. The write + reward is handled by a service-role-only
 * Supabase RPC so duplicate taps cannot mint duplicate credits.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';

const SEGMENTS = new Set([
  'student_applicant',
  'job_seeker',
  'language_learner',
  'presentation_speaker',
  'self_reflection',
  'curious_explorer',
]);

const PRIMARY_USE_CASES = new Set([
  'interview_opener',
  'followup_practice',
  'delivery_coaching',
  'voice_diary',
  'presentation_report',
  'chat_reflection',
]);

const FEATURES = new Set([
  'voice_clone_playback',
  'interview_critique',
  'optimized_script',
  'followup_questions',
  'mirror_chat',
  'voice_persona',
]);

const WTP_BUCKETS = new Set([
  '0',
  'under_3',
  '3_7',
  '8_14',
  '15_29',
  '30_plus',
]);

const SHARE_CHANNELS = new Set([
  'friend_classmate',
  'threads_dcard',
  'reddit_x',
  'discord_community',
  'not_likely',
]);

interface FeedbackSurveyBody {
  segment?: unknown;
  primaryUseCase?: unknown;
  usedFeatures?: unknown;
  scores?: {
    problemSeverity?: unknown;
    valueClarity?: unknown;
    interviewHelpfulness?: unknown;
    personaFit?: unknown;
    voiceNaturalness?: unknown;
    latencyAcceptability?: unknown;
    reuseIntent?: unknown;
    nps?: unknown;
  };
  willingnessToPay?: unknown;
  likelyShareChannel?: unknown;
  mostUseful?: unknown;
  biggestBlocker?: unknown;
  desiredFeature?: unknown;
  testimonial?: unknown;
  consentToQuote?: unknown;
  locale?: unknown;
  appVersion?: unknown;
}

interface ParsedFeedbackBody {
  segment: string;
  primaryUseCase: string;
  usedFeatures: string[];
  scores: {
    problemSeverity: number;
    valueClarity: number;
    interviewHelpfulness: number;
    personaFit: number;
    voiceNaturalness: number;
    latencyAcceptability: number;
    reuseIntent: number;
    nps: number;
  };
  willingnessToPay: string;
  likelyShareChannel: string;
  mostUseful: string;
  biggestBlocker: string;
  desiredFeature: string;
  testimonial: string | null;
  consentToQuote: boolean;
  locale: string | null;
  appVersion: string | null;
}

interface ParseError {
  error: string;
}

type ParseResult<T> = { value: T } | ParseError;

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = createServiceSupabase();
  const { data, error } = await supabase
    .from('user_feedback_surveys')
    .select('id, created_at, credit_awarded')
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    submitted: Boolean(data),
    submittedAt: data?.created_at ?? null,
    creditsAwarded: data?.credit_awarded ?? 0,
  });
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: FeedbackSurveyBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = parseFeedbackBody(body);
  if ('error' in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const supabase = createServiceSupabase();
  const { data, error } = await supabase.rpc('grant_feedback_survey_reward', {
    p_user_id: user.id,
    p_segment: parsed.segment,
    p_primary_use_case: parsed.primaryUseCase,
    p_used_features: parsed.usedFeatures,
    p_problem_severity: parsed.scores.problemSeverity,
    p_value_clarity: parsed.scores.valueClarity,
    p_interview_helpfulness: parsed.scores.interviewHelpfulness,
    p_persona_fit: parsed.scores.personaFit,
    p_voice_naturalness: parsed.scores.voiceNaturalness,
    p_latency_acceptability: parsed.scores.latencyAcceptability,
    p_reuse_intent: parsed.scores.reuseIntent,
    p_nps: parsed.scores.nps,
    p_willingness_to_pay: parsed.willingnessToPay,
    p_likely_share_channel: parsed.likelyShareChannel,
    p_most_useful: parsed.mostUseful,
    p_biggest_blocker: parsed.biggestBlocker,
    p_desired_feature: parsed.desiredFeature,
    p_testimonial: parsed.testimonial,
    p_consent_to_quote: parsed.consentToQuote,
    p_metadata: {
      locale: parsed.locale,
      app_version: parsed.appVersion,
      user_email_domain: user.email?.split('@')[1] ?? null,
    },
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const row = Array.isArray(data) ? data[0] : data;
  const response = {
    submitted: true,
    alreadySubmitted: Boolean(row?.already_submitted),
    creditsAwarded: Number(row?.credits_awarded ?? 0),
    balance: Number(row?.balance_after ?? 0),
    resetsAt: row?.resets_at ?? null,
  };

  return NextResponse.json(response, {
    headers: {
      'X-Credits-Remaining': String(response.balance),
      ...(response.resetsAt ? { 'X-Credits-Resets-At': response.resetsAt } : {}),
    },
  });
}

function parseFeedbackBody(body: FeedbackSurveyBody): ParsedFeedbackBody | ParseError {
  const segment = choice(body.segment, SEGMENTS, 'segment');
  if ('error' in segment) return segment;

  const primaryUseCase = choice(body.primaryUseCase, PRIMARY_USE_CASES, 'primaryUseCase');
  if ('error' in primaryUseCase) return primaryUseCase;

  const usedFeatures = stringArray(body.usedFeatures, FEATURES, 'usedFeatures');
  if ('error' in usedFeatures) return usedFeatures;
  if (usedFeatures.value.length === 0) return { error: 'Pick at least one used feature' };

  const problemSeverity = boundedInt(body.scores?.problemSeverity, 1, 5, 'problemSeverity');
  if ('error' in problemSeverity) return problemSeverity;
  const valueClarity = boundedInt(body.scores?.valueClarity, 1, 5, 'valueClarity');
  if ('error' in valueClarity) return valueClarity;
  const interviewHelpfulness = boundedInt(body.scores?.interviewHelpfulness, 1, 5, 'interviewHelpfulness');
  if ('error' in interviewHelpfulness) return interviewHelpfulness;
  const personaFit = boundedInt(body.scores?.personaFit, 1, 5, 'personaFit');
  if ('error' in personaFit) return personaFit;
  const voiceNaturalness = boundedInt(body.scores?.voiceNaturalness, 1, 5, 'voiceNaturalness');
  if ('error' in voiceNaturalness) return voiceNaturalness;
  const latencyAcceptability = boundedInt(body.scores?.latencyAcceptability, 1, 5, 'latencyAcceptability');
  if ('error' in latencyAcceptability) return latencyAcceptability;
  const reuseIntent = boundedInt(body.scores?.reuseIntent, 1, 5, 'reuseIntent');
  if ('error' in reuseIntent) return reuseIntent;
  const nps = boundedInt(body.scores?.nps, 0, 10, 'nps');
  if ('error' in nps) return nps;

  const willingnessToPay = choice(body.willingnessToPay, WTP_BUCKETS, 'willingnessToPay');
  if ('error' in willingnessToPay) return willingnessToPay;

  const likelyShareChannel = choice(body.likelyShareChannel, SHARE_CHANNELS, 'likelyShareChannel');
  if ('error' in likelyShareChannel) return likelyShareChannel;

  const mostUseful = text(body.mostUseful, 8, 900, 'mostUseful');
  if ('error' in mostUseful) return mostUseful;
  const biggestBlocker = text(body.biggestBlocker, 8, 900, 'biggestBlocker');
  if ('error' in biggestBlocker) return biggestBlocker;
  const desiredFeature = text(body.desiredFeature, 4, 900, 'desiredFeature');
  if ('error' in desiredFeature) return desiredFeature;

  return {
    segment: segment.value,
    primaryUseCase: primaryUseCase.value,
    usedFeatures: usedFeatures.value,
    scores: {
      problemSeverity: problemSeverity.value,
      valueClarity: valueClarity.value,
      interviewHelpfulness: interviewHelpfulness.value,
      personaFit: personaFit.value,
      voiceNaturalness: voiceNaturalness.value,
      latencyAcceptability: latencyAcceptability.value,
      reuseIntent: reuseIntent.value,
      nps: nps.value,
    },
    willingnessToPay: willingnessToPay.value,
    likelyShareChannel: likelyShareChannel.value,
    mostUseful: mostUseful.value,
    biggestBlocker: biggestBlocker.value,
    desiredFeature: desiredFeature.value,
    testimonial: optionalText(body.testimonial, 900),
    consentToQuote: body.consentToQuote === true,
    locale: optionalText(body.locale, 40),
    appVersion: optionalText(body.appVersion, 80),
  };
}

function choice(value: unknown, allowed: Set<string>, field: string): ParseResult<string> {
  if (typeof value !== 'string' || !allowed.has(value)) {
    return { error: `Invalid ${field}` };
  }
  return { value };
}

function stringArray(value: unknown, allowed: Set<string>, field: string): ParseResult<string[]> {
  if (!Array.isArray(value)) return { error: `Invalid ${field}` };
  const clean = value
    .filter((item): item is string => typeof item === 'string' && allowed.has(item))
    .slice(0, 12);
  if (clean.length !== value.length) return { error: `Invalid ${field}` };
  return { value: [...new Set(clean)] };
}

function boundedInt(value: unknown, min: number, max: number, field: string): ParseResult<number> {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    return { error: `Invalid ${field}` };
  }
  return { value };
}

function text(value: unknown, min: number, max: number, field: string): ParseResult<string> {
  if (typeof value !== 'string') return { error: `Invalid ${field}` };
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return { error: `Invalid ${field}` };
  return { value: trimmed };
}

function optionalText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}
