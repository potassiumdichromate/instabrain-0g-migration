function req(key: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `Missing env var: ${key}. Copy .env.example to .env.local and fill it in.`
    );
  }
  return value;
}

export const ENV = {
  SUPABASE_URL: req('EXPO_PUBLIC_SUPABASE_URL', process.env.EXPO_PUBLIC_SUPABASE_URL),
  SUPABASE_ANON_KEY: req('EXPO_PUBLIC_SUPABASE_ANON_KEY', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY),
  API_URL: req('EXPO_PUBLIC_API_URL', process.env.EXPO_PUBLIC_API_URL),
};
