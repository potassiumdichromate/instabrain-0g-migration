import { supabase } from './supabase';
import { ENV } from './env';

export class InsufficientCreditsError extends Error {
  resets_at: string;
  balance: number;
  constructor(resets_at: string, balance: number) {
    super('INSUFFICIENT_CREDITS');
    this.resets_at = resets_at;
    this.balance = balance;
  }
}

interface AuthedRequest {
  path: string;
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  formData?: FormData;
}

export interface AuthedResponse<T> {
  data: T;
  creditsRemaining: number | null;
  creditsResetsAt: string | null;
}

export async function authedFetch<T>(opts: AuthedRequest): Promise<AuthedResponse<T>> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.access_token}`,
  };
  let body: BodyInit | undefined;
  if (opts.formData) {
    body = opts.formData;
    // Let fetch set multipart boundary — DO NOT set Content-Type manually.
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${ENV.API_URL}${opts.path}`, {
    method: opts.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
  });

  if (res.status === 402) {
    const json = await res.json().catch(() => ({}));
    throw new InsufficientCreditsError(json?.resets_at ?? '', json?.balance ?? 0);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const looksHtml = /^\s*<!doctype html|^\s*<html/i.test(text);
    const body = looksHtml
      ? 'route not found on the configured API server'
      : (text || res.statusText).slice(0, 600);
    throw new Error(`${opts.path} failed: ${res.status} ${body}`);
  }

  const creditsRemaining = res.headers.get('X-Credits-Remaining');
  const creditsResetsAt = res.headers.get('X-Credits-Resets-At');

  return {
    data: (await res.json()) as T,
    creditsRemaining: creditsRemaining ? Number(creditsRemaining) : null,
    creditsResetsAt,
  };
}
