# Mirror App — Friends Feature 開發計劃書

> **版本**：v1.0  
> **日期**：2026-05-05  
> **作者**：Ray Rick（Solo Founder）+ Claude Code (Sonnet 4.6)  
> **狀態**：計劃中（尚未實作）

---

## 一、需求摘要

### 核心目標
讓 Mirror 用戶能在「好友」情境底下與特定人物的 AI 模型對話 —— 包含創辦人 Ray 的模型（分享建 App 的心路歷程），以及未來合作 KOL 的模型。

### 三階段藍圖

| 階段 | 目標 | 時間 | 對外開放 |
|------|------|------|---------|
| Phase 1 — Internal Alpha | Ray 的模型可讓受邀用戶聊天 | 1–2 天 | ❌ 僅限 flag 開啟的帳號 |
| Phase 2 — KOL 整合 | KOL 角色上線，多角色選擇器 | KOL 合約簽訂後 | ⚠️ 邀請制 Beta |
| Phase 3 — P2P 好友系統 | 用戶互相新增好友、與對方模型聊 | 未來 | ✅ 全體用戶 |

---

## 二、現有基礎設施（已完成）

| 項目 | 路徑 | 狀態 |
|------|------|------|
| Demo Friend 後端 API | `instabrain-backend/.../api/voice/demo-friend/route.ts` | ✅ 已部署 |
| fetchDemoFriendProfile() | `mirror-app/lib/voice.ts:260` | ✅ 已存在 |
| i18n 翻譯鍵 | `scenarios.friends.*`（zh-TW, en, ja） | ✅ 已存在 |
| ScenarioId type | `constants/scenarios.ts` | ❌ 未含 'friends' |
| 好友 Chat 後端 | `/api/chat/friend-reply` | ❌ 未建立 |
| Feature Flag | Supabase `users.show_friends_tab` | ❌ 未建立 |
| 前端 Friends UI | ScenarioDial + 聊天流程 | ❌ 未串接 |

---

## 三、Phase 1：Internal Alpha 詳細設計

### 3.1 Feature Flag：Supabase Migration

```sql
-- Migration: add show_friends_tab column
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS show_friends_tab BOOLEAN DEFAULT false;

-- Enable for founder account manually
UPDATE users
  SET show_friends_tab = true
  WHERE id = (
    SELECT id FROM auth.users WHERE email = 'allcare.rickray@gmail.com'
  );
```

前端查詢方式：
```ts
// lib/voice.ts — fetchFriendsFlag()
export async function fetchFriendsFlag(): Promise<boolean> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data } = await supabase
    .from('users')
    .select('show_friends_tab')
    .eq('id', user.id)
    .maybeSingle();
  return (data as any)?.show_friends_tab === true;
}
```

### 3.2 後端：`/api/chat/friend-reply`

**路徑**：`instabrain-backend/src/app/api/chat/friend-reply/route.ts`

**邏輯**：
1. Auth 呼叫方（Bearer token）
2. 解析 `{ captionId?, plainText?, history, locale }` — 與 `/api/chat/reply` 相同 interface
3. 載入 Demo Friend（Ray）的資料：
   - `voice_signatures`（top-5 quality）
   - `creator_personas`（Ray 的 persona）
   - 最相關的 5 條 memories（由 Ray 的 episodic store 召回）
4. 使用「創辦人角色 Prompt」生成 Gemini 回覆：
   - Ray 的角色設定：真實的人，建 App 的過程、挑戰、願景
   - 不使用日誌夥伴 prompt — 改用「創辦人心路歷程」風格 prompt
5. 從 `user_credits` 扣除呼叫方的 credits
6. 回傳 `{ reply, reply_display }`

**創辦人角色 Prompt 草稿（繁中版）**：
```
你是 Ray，Mirror App 的創辦人。
你在和一個 Mirror 的真實用戶對話 — 他想了解你建這個 App 的過程。

你的身份背景：
- 台灣學生，在 NTU CS 念 AI，獨立開發 Mirror
- 靈感來自「想讓人更了解自己的聲音和表達方式」
- 用 Claude Code + Supabase + Expo 建 MVP，花了大約兩個月
- 最難的部分：讓 AI 聲音聽起來真的像在說話，不是機器讀稿

回答風格：
- 直接、真誠、有點 nerdy
- 可以說不知道、可以說「這部分還在想」
- 不要假裝很厲害；分享真實的掙扎和決定過程
- 用繁體中文（除非對方說英文）

只輸出 JSON：{ "reply": "你的口語回覆，可以帶 [pause] [laugh] [sigh] 等 Fish TTS 標籤" }
```

### 3.3 前端串接

#### constants/scenarios.ts — 新增 `friends`

```ts
export type ScenarioId = 'general' | 'interview' | 'report' | 'friends';

// 在 SCENARIOS 陣列新增：
{
  id: 'friends',
  mode: 'chat',
  nameKey: 'scenarios.friends.name',
  promptKey: 'scenarios.friends.prompt',
  sliderDelta: {},
  unlockAtLv: 0,
  hiddenFromPublic: true,  // 新 field
}
```

新增欄位到 `ScenarioDef`：
```ts
hiddenFromPublic?: boolean;
```

#### ScenarioDial — 接受 visibleScenarios prop

ScenarioDial 加上 `scenarios?: ScenarioDef[]` prop，預設使用 `SCENARIOS`：

```tsx
export function ScenarioDial({ value, onChange, userLv = 99, scenarios = SCENARIOS }: ScenarioDialProps)
```

#### index.tsx — 主要串接點

```ts
// Mount 時載入 flag
const [showFriends, setShowFriends] = useState(false);
useEffect(() => {
  fetchFriendsFlag().then(setShowFriends).catch(() => {});
}, []);

// 可見情境列表
const visibleScenarios = useMemo(
  () => showFriends ? SCENARIOS : SCENARIOS.filter(s => !s.hiddenFromPublic),
  [showFriends]
);

// Friends 模式：voice_id 用 demo-friend，chat 用 friend-reply
const friendVoiceId = useRef<string | null>(null);
useEffect(() => {
  if (scenarioId === 'friends' && !friendVoiceId.current) {
    fetchDemoFriendProfile().then(p => { friendVoiceId.current = p.voiceId; });
  }
}, [scenarioId]);

// activeVoiceId 邏輯
const activeVoiceId = scenarioId === 'friends' ? friendVoiceId.current : voiceId;

// chat reply 邏輯（現有的 chatReply / chatReplyWithText 加條件）
const chatFn = scenarioId === 'friends' ? friendChatReply : chatReply;
```

#### lib/chat.ts — 新增 `friendChatReply`

```ts
export async function friendChatReply(
  captionId: string,
  history: ChatHistoryTurn[] = [],
  locale?: 'en' | 'zh-TW' | 'ja',
) {
  return authedFetch<ChatReplyResult>({
    path: '/api/chat/friend-reply',
    body: { captionId, history, locale },
  });
}
export async function friendChatReplyWithText(
  plainText: string,
  history: ChatHistoryTurn[] = [],
  locale?: 'en' | 'zh-TW' | 'ja',
) {
  return authedFetch<ChatReplyResult>({
    path: '/api/chat/friend-reply',
    body: { plainText, history, locale },
  });
}
```

### 3.4 發布流程（Phase 1）

1. Supabase migration → 手動在 dashboard 執行
2. Backend: `git push` → Vercel 自動部署
3. Frontend: `eas update --channel production --platform ios`
4. 測試：用 Ray 的帳號（`show_friends_tab = true`）確認看到 FRIENDS 選項
5. 邀請 2-3 位測試者：在 Supabase 手動 `UPDATE users SET show_friends_tab = true WHERE id = ...`

---

## 四、Phase 2：KOL 整合設計

### 4.1 新增 Supabase Table：`featured_characters`

```sql
CREATE TABLE featured_characters (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text UNIQUE NOT NULL,          -- 'ray', 'kol_<name>'
  display_name text NOT NULL,
  avatar_url text,
  bio        text,
  owner_user_id uuid REFERENCES users(id),  -- 用於動態載入 persona
  custom_system_prompt text,                -- 可選覆蓋 prompt
  sort_order int DEFAULT 0,
  is_active  boolean DEFAULT true,
  created_at timestamptz DEFAULT now()
);

-- Row Level Security
ALTER TABLE featured_characters ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read active characters"
  ON featured_characters FOR SELECT
  USING (is_active = true);
```

初始資料：
```sql
INSERT INTO featured_characters (slug, display_name, bio, sort_order)
VALUES 
  ('ray', 'Ray', 'Mirror 的創辦人 — 聊聊建這個 App 的故事', 0),
  ('kol_placeholder', 'KOL 合作中', '敬請期待', 1);  -- 合約簽訂後填入
```

### 4.2 新增後端 API：`/api/voice/featured-characters`

回傳所有 `is_active = true` 的角色清單，包含 voice_id（從 owner_user 的 users 表取）。

### 4.3 前端：角色選擇器 UI

Friends 模式啟動時，先顯示角色選擇器 modal：
- 每個角色顯示：名稱、大頭照、簡介
- 選擇後進入對話，使用該角色的 voice_id + persona

後端 `/api/chat/friend-reply` 接受 `targetCharacterSlug` 參數，根據 slug 載入對應角色的 persona。

---

## 五、Phase 3：P2P 好友系統（規劃備用）

> **注意**：此階段暫不實作，僅供未來參考。

### 所需資料表

```sql
-- 好友關係
CREATE TABLE friendships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid REFERENCES users(id),
  friend_id  uuid REFERENCES users(id),
  status     text DEFAULT 'pending',  -- pending, accepted, blocked
  created_at timestamptz DEFAULT now(),
  UNIQUE(user_id, friend_id)
);

-- 好友聊天 session
CREATE TABLE friend_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id   uuid REFERENCES users(id),   -- 發起聊天的人
  host_id      uuid REFERENCES users(id),   -- 被聊天的人（模型 owner）
  created_at   timestamptz DEFAULT now()
);
```

---

## 六、發布隱藏策略總結

| 機制 | 說明 |
|------|------|
| `show_friends_tab` flag | Supabase 欄位，預設 false |
| ScenarioDial filter | `hiddenFromPublic` 場景不在 visibleScenarios 裡 |
| OTA 可控 | 前端 flag 邏輯透過 EAS Update 即時更新 |
| 後端存取控制 | `/api/chat/friend-reply` 任何人都可呼叫（用 credits 計費），但前端不顯示入口 |

---

## 七、技術風險與對策

| 風險 | 對策 |
|------|------|
| Ray 的 memories 被外人的對話汙染 | `friend-reply` 只讀取 Ray 的 memories，不寫入 |
| KOL 模型被濫用 | Rate limit + 每次呼叫扣 caller 的 credits |
| Voice model 授權問題 | KOL 須主動同意並完成 voice calibration 流程 |
| P2P 階段隱私風險 | User-to-user session 加入明確的隱私設定與同意機制 |

---

## 八、工作項目 Checklist

### Phase 1 — Internal Alpha
- [ ] Supabase migration: `ALTER TABLE users ADD COLUMN show_friends_tab BOOLEAN DEFAULT false`
- [ ] 後端: 新增 `/api/chat/friend-reply/route.ts`（Creator 角色 prompt）
- [ ] 後端: deploy to Vercel
- [ ] 前端: `ScenarioId` 加入 `'friends'`
- [ ] 前端: `ScenarioDef` 加入 `hiddenFromPublic?: boolean`
- [ ] 前端: `SCENARIOS` 加入 friends 定義
- [ ] 前端: `ScenarioDial` 接受 `scenarios` prop
- [ ] 前端: `lib/voice.ts` 加入 `fetchFriendsFlag()`
- [ ] 前端: `lib/chat.ts` 加入 `friendChatReply / friendChatReplyWithText`
- [ ] 前端: `index.tsx` 串接 flag + friend voice_id + friend chat fn
- [ ] OTA: `eas update --channel production --platform ios`
- [ ] 測試: 用 Ray 帳號確認 Friends 情境正常對話

### Phase 2 — KOL 整合（KOL 合約後）
- [ ] 取得 KOL voice calibration samples
- [ ] Supabase migration: 建立 `featured_characters` table
- [ ] 後端: 新增 `/api/voice/featured-characters`
- [ ] 後端: 擴充 `/api/chat/friend-reply` 支援 `targetCharacterSlug`
- [ ] 前端: 角色選擇器 UI（modal 或 inline picker）
- [ ] OTA 發布

### Phase 3 — P2P（未來）
- [ ] 待設計

---

*文件最後更新：2026-05-05*
