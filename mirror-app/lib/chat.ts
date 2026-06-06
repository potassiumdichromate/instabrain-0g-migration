import { authedFetch } from './api';

export interface ChatHistoryTurn {
  user: string;
  mirror: string;
}

export interface ChatReplyResult {
  /** Reply WITH Fish S2-Pro [bracket] tags — pass to speak() for prosody. */
  reply: string;
  /** Same reply with tags stripped — show in chat bubble. */
  reply_display: string;
  memories_used: number;
  /** When backend fell back to the canned line, this explains why
   *  ('ok' = real Gemini reply; otherwise finishReason / safety / parse error). */
  _debug?: string;
}

/**
 * Pass `history` (oldest → newest) so Mirror remembers prior turns. Backend
 * caps at 8; sending more is a no-op. `locale` is the UI language —
 * backend uses it as a hard override so reply language matches user intent
 * (otherwise Chinese persona/voice samples can drag English replies into
 * Chinese mid-conversation).
 */
export async function chatReply(
  captionId: string,
  history: ChatHistoryTurn[] = [],
  locale?: 'en' | 'zh-TW' | 'ja',
) {
  return authedFetch<ChatReplyResult>({
    path: '/api/chat/reply',
    body: { captionId, history, locale },
  });
}

/** Typed-text variant — skips voice caption upload, sends plainText directly. */
export async function chatReplyWithText(
  plainText: string,
  history: ChatHistoryTurn[] = [],
  locale?: 'en' | 'zh-TW' | 'ja',
) {
  return authedFetch<ChatReplyResult>({
    path: '/api/chat/reply',
    body: { plainText, history, locale },
  });
}

/** Friends scenario — reply as an AI friend (Ray by default). */
export async function friendChatReply(
  captionId: string,
  history: ChatHistoryTurn[] = [],
  locale?: 'en' | 'zh-TW' | 'ja',
  friendSlug = 'ray',
) {
  return authedFetch<ChatReplyResult>({
    path: '/api/chat/friend-reply',
    body: { captionId, history, locale, friendSlug },
  });
}

/** Friends scenario typed-text variant. */
export async function friendChatReplyWithText(
  plainText: string,
  history: ChatHistoryTurn[] = [],
  locale?: 'en' | 'zh-TW' | 'ja',
  friendSlug = 'ray',
) {
  return authedFetch<ChatReplyResult>({
    path: '/api/chat/friend-reply',
    body: { plainText, history, locale, friendSlug },
  });
}
