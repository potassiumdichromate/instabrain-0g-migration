export interface User {
  id: string;
  email: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  plan: "free" | "pro";
  mind_streak: number;
  streak_last_date: string | null;
  daily_deep_dives_used: number;
  invite_code: string | null;
  created_at: string;
}

export interface MindPost {
  id: string;
  creator_id: string;
  title: string;
  raw_input: string;
  voice_url: string | null;
  emotion_data: Record<string, number> | null;
  mind_filter: MindFilter;
  system_prompt: string;
  daily_prompt_id: string | null;
  conversation_count: number;
  is_public: boolean;
  created_at: string;
  // Joined fields
  creator?: User;
}

export type MindFilter =
  | "deep"
  | "casual"
  | "passionate"
  | "vulnerable"
  | "storytelling"
  | "custom";

export interface DailyPrompt {
  id: string;
  prompt_text: string;
  prompt_date: string;
  response_count: number;
  created_at: string;
}

export interface Conversation {
  id: string;
  mind_post_id: string;
  user_id: string;
  message_count: number;
  is_voice: boolean;
  highlight_summary: string | null;
  started_at: string;
  last_message_at: string;
  // Joined fields
  mind_post?: MindPost;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export const MIND_FILTERS: { value: MindFilter; label: string; emoji: string }[] = [
  { value: "deep", label: "Deep", emoji: "🔮" },
  { value: "casual", label: "Casual", emoji: "☕" },
  { value: "passionate", label: "Passionate", emoji: "🔥" },
  { value: "vulnerable", label: "Vulnerable", emoji: "💧" },
  { value: "storytelling", label: "Storytelling", emoji: "📖" },
  { value: "custom", label: "Custom", emoji: "✨" },
];

// Competition period: generous limits
export const FREE_DAILY_DEEP_DIVES = 20;
export const FREE_MONTHLY_MIND_POSTS = 999; // effectively unlimited during competition
