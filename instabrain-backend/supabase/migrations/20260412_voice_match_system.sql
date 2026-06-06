-- ==================== VOICE MATCH SYSTEM ====================
-- Part B: Tables for user-to-user Voice Match feature.
-- Applied via Supabase MCP on 2026-04-12.
--
-- profile_cards  — one card per user, shown in Shuffle
-- voice_matches  — tracks the full A→B match lifecycle
-- voice_rounds   — each recorded round (up to 8 per speaker)
-- voice_notes    — optional 30-second direct voice note after sealing

-- ==================== PROFILE CARDS ====================
CREATE TABLE IF NOT EXISTS profile_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  voice_intro_url_1 TEXT,
  voice_intro_url_2 TEXT,
  voice_intro_transcript_1 TEXT,
  voice_intro_transcript_2 TEXT,
  system_prompt TEXT NOT NULL DEFAULT '',
  mind_filter TEXT NOT NULL DEFAULT 'custom'
    CHECK (mind_filter IN ('deep','casual','passionate','vulnerable','storytelling','custom')),
  fish_audio_voice_id TEXT,
  bio TEXT,
  age INTEGER,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

-- ==================== VOICE MATCHES ====================
CREATE TABLE IF NOT EXISTS voice_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiator_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'initiator_recording'
    CHECK (status IN (
      'initiator_recording',
      'pending_review',
      'responder_recording',
      'pending_final',
      'matched',
      'closed_by_timeout',
      'closed_no_match'
    )),
  initiator_sealed_at TIMESTAMPTZ,
  target_opened_at TIMESTAMPTZ,
  target_responded_at TIMESTAMPTZ,
  responder_sealed_at TIMESTAMPTZ,
  matched_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(initiator_id, target_id)
);

-- ==================== VOICE ROUNDS ====================
CREATE TABLE IF NOT EXISTS voice_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES voice_matches(id) ON DELETE CASCADE,
  speaker_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number BETWEEN 1 AND 8),
  user_audio_url TEXT NOT NULL,
  user_audio_duration_sec FLOAT,
  user_transcript TEXT,
  ai_audio_url TEXT NOT NULL,
  ai_audio_duration_sec FLOAT,
  ai_transcript TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(match_id, speaker_id, round_number)
);

-- ==================== VOICE NOTES ====================
CREATE TABLE IF NOT EXISTS voice_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES voice_matches(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  audio_url TEXT NOT NULL,
  audio_duration_sec FLOAT,
  transcript TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(match_id, sender_id)
);

-- ==================== INDEXES ====================
CREATE INDEX IF NOT EXISTS idx_voice_matches_initiator ON voice_matches(initiator_id);
CREATE INDEX IF NOT EXISTS idx_voice_matches_target ON voice_matches(target_id);
CREATE INDEX IF NOT EXISTS idx_voice_matches_status ON voice_matches(status);
CREATE INDEX IF NOT EXISTS idx_voice_rounds_match ON voice_rounds(match_id);
CREATE INDEX IF NOT EXISTS idx_voice_rounds_speaker ON voice_rounds(speaker_id);
CREATE INDEX IF NOT EXISTS idx_profile_cards_user ON profile_cards(user_id);

-- ==================== RLS ====================
ALTER TABLE profile_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profile_cards_read"  ON profile_cards FOR SELECT TO authenticated USING (true);
CREATE POLICY "profile_cards_write" ON profile_cards FOR ALL    TO authenticated USING (auth.uid() = user_id);

CREATE POLICY "voice_matches_read"   ON voice_matches FOR SELECT TO authenticated
  USING (auth.uid() = initiator_id OR auth.uid() = target_id);
CREATE POLICY "voice_matches_insert" ON voice_matches FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = initiator_id);
CREATE POLICY "voice_matches_update" ON voice_matches FOR UPDATE TO authenticated
  USING (auth.uid() = initiator_id OR auth.uid() = target_id);

CREATE POLICY "voice_rounds_read"   ON voice_rounds FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM voice_matches vm
    WHERE vm.id = voice_rounds.match_id
      AND (vm.initiator_id = auth.uid() OR vm.target_id = auth.uid())
  ));
CREATE POLICY "voice_rounds_insert" ON voice_rounds FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = speaker_id);

CREATE POLICY "voice_notes_read"   ON voice_notes FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM voice_matches vm
    WHERE vm.id = voice_notes.match_id
      AND (vm.initiator_id = auth.uid() OR vm.target_id = auth.uid())
  ));
CREATE POLICY "voice_notes_insert" ON voice_notes FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = sender_id);
