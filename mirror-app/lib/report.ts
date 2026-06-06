import { authedFetch } from './api';
import { supabase } from './supabase';

export type ReportLang = 'zh-TW' | 'en' | 'ja';

export type ReportPageStatus =
  | 'empty'
  | 'input_ready'
  | 'processing'
  | 'text_ready'
  | 'audio_ready';

export interface ReportPage {
  page_num: number;
  original: string;
  optimized: string | null;
  translated: string | null;
  /** Final text confirmed by user — sent to TTS. */
  tts_text: string | null;
  /** Local expo-file-system URI after TTS audio is written to disk. */
  local_audio_path: string | null;
  status: ReportPageStatus;
  source: 'typed' | 'spoken';
  updated_at: string;
}

export interface ReportSession {
  id: string;
  user_id: string;
  title: string | null;
  source_lang: ReportLang;
  target_lang: ReportLang;
  pages: ReportPage[];
  status: 'active' | 'completed';
  total_credits_spent: number;
  created_at: string;
  completed_at: string | null;
  saved_to_profile: boolean;
}

// ─── API wrappers ─────────────────────────────────────────────────────────────

export async function startReportSession(args: {
  title?: string;
  source_lang: ReportLang;
  target_lang: ReportLang;
}) {
  return authedFetch<{ sessionId: string }>({
    path: '/api/report/session/start',
    body: args,
  });
}

export interface ProcessPageResult {
  optimized: string;
  translated: string | null;
  /** Recommended text to pass to speak() / TTS — translated if langs differ. */
  tts_text: string;
  creditsRemaining: number | null;
}

export async function processReportPage(args: {
  sessionId: string;
  pageNum: number;
  original: string;
  source_lang: ReportLang;
  target_lang: ReportLang;
}) {
  return authedFetch<ProcessPageResult>({
    path: '/api/report/page/process',
    body: args,
  });
}

export async function saveReportPage(args: {
  sessionId: string;
  page: Omit<ReportPage, 'local_audio_path' | 'updated_at'>;
}) {
  return authedFetch<{ ok: boolean }>({
    path: '/api/report/session/save-page',
    method: 'PATCH',
    body: args,
  });
}

export async function completeReportSession(args: {
  sessionId: string;
  save?: boolean;
}) {
  return authedFetch<{ ok: boolean }>({
    path: '/api/report/session/complete',
    body: args,
  });
}

export async function fetchSavedReportSessions(): Promise<ReportSession[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];
  const { data } = await supabase
    .from('report_sessions')
    .select('*')
    .eq('user_id', session.user.id)
    .eq('saved_to_profile', true)
    .order('completed_at', { ascending: false })
    .limit(10);
  return (data ?? []) as ReportSession[];
}
