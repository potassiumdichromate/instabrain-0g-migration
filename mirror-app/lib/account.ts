import { authedFetch } from './api';

export type FeedbackSegment =
  | 'student_applicant'
  | 'job_seeker'
  | 'language_learner'
  | 'presentation_speaker'
  | 'self_reflection'
  | 'curious_explorer';

export type FeedbackUseCase =
  | 'interview_opener'
  | 'followup_practice'
  | 'delivery_coaching'
  | 'voice_diary'
  | 'presentation_report'
  | 'chat_reflection';

export type FeedbackFeature =
  | 'voice_clone_playback'
  | 'interview_critique'
  | 'optimized_script'
  | 'followup_questions'
  | 'mirror_chat'
  | 'voice_persona';

export type FeedbackWillingnessToPay =
  | '0'
  | 'under_3'
  | '3_7'
  | '8_14'
  | '15_29'
  | '30_plus';

export type FeedbackShareChannel =
  | 'friend_classmate'
  | 'threads_dcard'
  | 'reddit_x'
  | 'discord_community'
  | 'not_likely';

export interface FeedbackScores {
  problemSeverity: number;
  valueClarity: number;
  interviewHelpfulness: number;
  personaFit: number;
  voiceNaturalness: number;
  latencyAcceptability: number;
  reuseIntent: number;
  nps: number;
}

export interface FeedbackSurveyInput {
  segment: FeedbackSegment;
  primaryUseCase: FeedbackUseCase;
  usedFeatures: FeedbackFeature[];
  scores: FeedbackScores;
  willingnessToPay: FeedbackWillingnessToPay;
  likelyShareChannel: FeedbackShareChannel;
  mostUseful: string;
  biggestBlocker: string;
  desiredFeature: string;
  testimonial?: string;
  consentToQuote: boolean;
  locale?: string;
  appVersion?: string;
}

export interface FeedbackRewardStatus {
  submitted: boolean;
  submittedAt: string | null;
  creditsAwarded: number;
}

export interface FeedbackRewardResult {
  submitted: true;
  alreadySubmitted: boolean;
  creditsAwarded: number;
  balance: number;
  resetsAt: string | null;
}

export interface DeleteAccountResult {
  deleted: true;
  removedVoiceObjects: number;
  warnings?: string[];
}

export async function fetchFeedbackRewardStatus(): Promise<FeedbackRewardStatus> {
  const { data } = await authedFetch<FeedbackRewardStatus>({
    path: '/api/account/feedback-reward',
    method: 'GET',
  });
  return data;
}

export async function submitFeedbackSurvey(input: FeedbackSurveyInput): Promise<FeedbackRewardResult> {
  const { data } = await authedFetch<FeedbackRewardResult>({
    path: '/api/account/feedback-reward',
    body: input,
  });
  return data;
}

export async function deleteAccount(): Promise<DeleteAccountResult> {
  const { data } = await authedFetch<DeleteAccountResult>({
    path: '/api/account/delete',
    body: { confirm: true },
  });
  return data;
}
