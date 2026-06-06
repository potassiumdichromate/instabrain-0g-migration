-- ==================== 擴充 users 表：交友個人資料欄位 ====================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS age INTEGER CHECK (age >= 18 AND age <= 99),
  ADD COLUMN IF NOT EXISTS gender TEXT CHECK (gender IN ('male', 'female', 'non_binary', 'other')),
  ADD COLUMN IF NOT EXISTS looking_for TEXT[] DEFAULT '{}',
  -- looking_for 值: 'male' | 'female' | 'all'
  ADD COLUMN IF NOT EXISTS university TEXT,
  ADD COLUMN IF NOT EXISTS mbti TEXT CHECK (mbti IN (
    'INTJ','INTP','ENTJ','ENTP',
    'INFJ','INFP','ENFJ','ENFP',
    'ISTJ','ISFJ','ESTJ','ESFJ',
    'ISTP','ISFP','ESTP','ESFP',
    'unknown'
  )),
  ADD COLUMN IF NOT EXISTS interests TEXT[] DEFAULT '{}',
  -- interests 可選值見 lib/onboarding-constants.ts
  ADD COLUMN IF NOT EXISTS relationship_goal TEXT CHECK (relationship_goal IN (
    'deep_connection',   -- 深度靈魂連結
    'take_it_slow',      -- 慢慢認識，順其自然
    'long_term',         -- 尋找長期伴侶
    'friends_first'      -- 先成為朋友
  )),
  ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS onboarding_step INTEGER DEFAULT 0;
  -- onboarding_step: 0=未開始, 1=basic, 2=gender, 3=location,
  --                  4=personality, 5=goal, 6=mind_style, 7=voice_intro, 8=完成

-- ==================== 擴充 profile_cards 表 ====================
-- 加入從 users 表同步的快取欄位（避免每次 JOIN）
ALTER TABLE profile_cards
  ADD COLUMN IF NOT EXISTS age INTEGER,
  ADD COLUMN IF NOT EXISTS gender TEXT,
  ADD COLUMN IF NOT EXISTS university TEXT,
  ADD COLUMN IF NOT EXISTS mbti TEXT,
  ADD COLUMN IF NOT EXISTS interests TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS relationship_goal TEXT;

-- ==================== INDEX ====================
CREATE INDEX IF NOT EXISTS idx_profile_cards_gender ON profile_cards(gender);
CREATE INDEX IF NOT EXISTS idx_profile_cards_looking ON profile_cards(user_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_users_onboarding ON public.users(onboarding_completed);

-- ==================== Shuffle 發現用 VIEW ====================
-- 只顯示完成 onboarding 且有語音介紹的用戶
CREATE OR REPLACE VIEW discoverable_profiles AS
SELECT
  pc.id,
  pc.user_id,
  pc.voice_intro_url_1,
  pc.voice_intro_url_2,
  pc.voice_intro_transcript_1,
  pc.voice_intro_transcript_2,
  pc.mind_filter,
  pc.fish_audio_voice_id,
  pc.bio,
  pc.age,
  pc.gender,
  pc.university,
  pc.mbti,
  pc.interests,
  pc.relationship_goal,
  pc.system_prompt,
  u.display_name
FROM profile_cards pc
JOIN public.users u ON pc.user_id = u.id
WHERE
  pc.is_active = true
  AND u.onboarding_completed = true
  AND pc.voice_intro_url_1 IS NOT NULL;
