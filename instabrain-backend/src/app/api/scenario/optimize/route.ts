/**
 * POST /api/scenario/optimize
 *
 * Two-axis L1+L2 pipeline (rebuilt 2026-04-19 to match exp-02 efficacy):
 *
 *   AXIS A — framework: how the text is restructured (STAR / Pyramid /
 *            Narrative Arc / Research Fit / Case Narrative / Emotional Pacing)
 *   AXIS B — intensity (0..10): how hard we push toward "strong + concise"
 *            vs "soft + hedged". Drives BOTH the L1 prompt block AND the
 *            L2 prosody-tag camp (assertive / neutral / hesitant).
 *
 *   L1 — Gemini Flash rewrites the transcript with a tier-specific prompt
 *        block + structural framework spec. Returns optimized prose +
 *        adjustments[] + emphasis_terms[] + optional loud_segment.
 *
 *   L2 — Deterministic prosody injector wraps emphasis_terms with paired
 *        [emphasis]X[/emphasis] tags (Fish S2-Pro syntax), optionally adds
 *        [loud]...[/loud] climax + [measured] opening. Strips banned tags
 *        for the camp so prosody never contradicts intensity intent.
 *
 * Framework selection (in priority order):
 *   1. body.frameworkOverride (caller forces it)
 *   2. scenario=interview AND interview profile exists →
 *        INTERVIEW_SUBTYPES[profile.subtype].framework
 *   3. scenario default mapping
 *
 * Returns: original + optimized + optimized_tagged + adjustments +
 *          intensity profile + scoring + original_audio_url.
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
} from '@/lib/credits';
import { getFramework, type FrameworkId } from '@/lib/coaching/frameworks';
import { getSubtypeConfig } from '@/lib/coaching/subtypes';
import { computeIntensity, intensityProfile, HEDGE_TOKENS } from '@/lib/coaching/intensity';
import { injectProsodyTags } from '@/lib/coaching/tagInjector';

export const maxDuration = 60;

interface SliderDelta {
  confidence?: number;
  warmth?: number;
  humor?: number;
  directness?: number;
  emotionalDepth?: number;
  pace?: number;
}

// Tag weights used to score the *original* recording per scenario.
const SCENARIO_WEIGHTS: Record<string, Record<string, number>> = {
  report:     { measured: 3, emphasis: 2, 'falling-intonation': 2, hesitating: -2, rushed: -1.5, thoughtful: 1 },
  interview:  { emphasis: 2, measured: 2, excited: 1, hesitating: -2, rushed: -1.5 },
  confession: { warm: 3, pause: 2, whisper: 2, rushed: -2, loud: -1 },
  general:    { },
  friends:    { },
};

/**
 * Quick char-level similarity. If two trimmed/whitespace-collapsed strings
 * differ by ≤8% characters, treat the rewrite as effectively a paraphrase.
 * That usually means Gemini was over-cautious or the original was already
 * polished — the user benefits more from a "try saying more" hint than a
 * fake "optimised" badge.
 */
function textTooSimilar(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, '').trim();
  const A = norm(a);
  const B = norm(b);
  if (!A || !B) return false;
  // Length-based shortcut — very different lengths are not a paraphrase.
  const lenRatio = Math.min(A.length, B.length) / Math.max(A.length, B.length);
  if (lenRatio < 0.75) return false;
  // Levenshtein on bounded length to keep cost predictable.
  const maxLen = Math.max(A.length, B.length);
  if (maxLen > 800) return false; // give up on long texts; trust Gemini
  let prev = Array.from({ length: B.length + 1 }, (_, i) => i);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    for (let j = 1; j <= B.length; j++) {
      cur[j] = A[i - 1] === B[j - 1]
        ? prev[j - 1]
        : 1 + Math.min(prev[j - 1], prev[j], cur[j - 1]);
    }
    prev = cur;
  }
  const distance = prev[B.length];
  return distance / maxLen <= 0.08;
}

function scenarioScore(canonical: Record<string, number>, scenarioId: string): number {
  let score = 0;
  for (const [tag, w] of Object.entries(SCENARIO_WEIGHTS[scenarioId] ?? {})) {
    score += (canonical[tag] ?? 0) * w;
  }
  return Math.round(score * 10) / 10;
}

// Default framework per scenario when no profile exists.
const DEFAULT_FRAMEWORK: Record<string, FrameworkId> = {
  interview:  'STAR',
  report:     'PYRAMID_BLUF',
  confession: 'EMOTIONAL_PACING',
  general:    'STAR',
  friends:    'STAR',
};

/**
 * Tier-specific instruction block. Different intensities call for radically
 * different text strategies — we hand Gemini a single block per tier rather
 * than a stack of conditional bullets, mirroring exp-02's `SYS_CONFIDENCE`.
 */
function intensityBlock(level: number): string {
  if (level >= 7) {
    // ASSERTIVE — exp-02 conf=10 strategy
    return `當前 confidence 校準 = ${level} / 10  (強信版)

文字層 L1 規則（必須照做，不是建議）：
  • 完全刪除這些 hedge tokens：${HEDGE_TOKENS.join('、')}
  • 弱動詞「想要 / 希望 / 覺得 / 試試看 / 應該」→ 換成強動詞「是 / 正在 / 負責 / 確信 / 主導 / 推動」
  • 句尾不留尾巴（「吧、啦、之類的」全部刪）
  • 主語明確（不要「我們」稀釋功勞，是「我」就講「我」）
  • 字數控制在原文 ±15%，禁加新事實
  • 結尾要有一句宣告型結論（「正在開發 X」「下一步我會 Y」）`;
  }
  if (level <= 3) {
    // HESITANT — exp-02 conf=0 strategy
    return `當前 confidence 校準 = ${level} / 10  (溫柔版)

文字層 L1 規則：
  • 適度保留 hedge：${HEDGE_TOKENS.slice(0, 6).join('、')}（每段 1-2 個即可，不要刪光）
  • 用試探性動詞：「想要」「覺得」「希望可以」
  • 句尾可留軟尾：「吧」「之類的」
  • 不要過度宣告，給聽眾共同思考的空間
  • 字數可比原文 +10~30%，加 hedge 的緩衝`;
  }
  // NEUTRAL
  return `當前 confidence 校準 = ${level} / 10  (平衡版)

文字層 L1 規則：
  • 刪一半的 hedge（保留少量自然感）：${HEDGE_TOKENS.slice(0, 6).join('、')}
  • 強動詞與軟動詞混用，看情境
  • 字數在原文 ±20% 內`;
}

function buildRewritePrompt(args: {
  transcript: string;
  level: number;
  scenarioId: string;
  frameworkRole: string;
  frameworkBody: string;
  audienceLabel: string | null;
  audienceSignals: string[];
}): string {
  const { transcript, level, scenarioId, frameworkRole, frameworkBody, audienceLabel, audienceSignals } = args;

  const audienceBlock = audienceLabel
    ? `Audience：對方是 ${audienceLabel}。在重寫時自然地帶入這些評估重點：
  ${audienceSignals.map((s) => `• ${s}`).join('\n  ')}`
    : audienceSignals.length
    ? `重點偏向：${audienceSignals.join('、')}。`
    : '';

  const isAssertive = level >= 7;

  return `你是 ${frameworkRole}。使用者正在做 "${scenarioId}" 場景的口語練習。你的工作是依照下面的「強度校準」與「結構框架」**真正改寫**這段話 — 不是換句話講而已。

原文（保持同語言；中文輸入就用中文回）：
"""
${transcript}
"""

${intensityBlock(level)}

結構框架（這是要套的模板，與強度規則並行）：
${frameworkBody}

${audienceBlock}

硬性規則（違反就重做）：
- 保留原本所有事實，不准捏造名字 / 數字 / 公司 / 經歷
- 用同語言回（中文 → 中文）
- 輸出純粹口語散文 — 不要 bullet、不要標題、不要 markdown 符號
- 不要在 "optimized" 裡放任何 bracket tag —  prosody 由後處理階段加
- **台灣國語 register**（極重要 — Fish Audio TTS 是多語模型，如果文字太書面化會
  切到普通話腔。保留 1-2 個台灣口語連接詞「那」「其實」「欸」「蠻」「吧」「啊」
  讓語氣錨定在台灣國語，聽起來像台灣人講話而不是中國新聞主播）
- **字數精煉**：改寫後**不要比原文長**（原文 ±5% 為限，禁止 +15% 膨脹）。
  口語流暢 > 資訊塞滿；多餘的贅字會拖長 Fish TTS 合成時間並稀釋重點

emphasis_terms（重要 — Fish Audio TTS 會用這個加重音）：
  • 抽出 4-6 個你覺得**最該被聽眾記住**的關鍵字，每個 1-6 個字
  • 必須是改寫後 "optimized" 文字裡**確實出現**的字串（逐字相符）
  • 偏好：人名 / 機構名 / 數字 / 動詞短語 / 專有名詞
  ${isAssertive ? '• 這次是強信版 — 多挑些動詞和宣告型短語' : '• 這次是溫和版 — 挑事實名詞為主'}

loud_segment（選填；強信版才填）：
  ${isAssertive
    ? '挑 optimized 裡最重要的一整句宣言（通常是結尾），逐字複製。會被包進 [loud][/loud]'
    : '溫和版請填 null'}

adjustments（4-6 條，使用者會讀）：
  • 必須是針對這次原文的具體編輯，禁止打高空
  • 範例：「刪除 3 處 hedge：『其實』『然後』『可能』」「把『效果還不錯』改成『提升 30%』 — 加量化」「將結論搬到第 1 句」「補入 trade-off 說明 — 顯示權衡思考」
  • 用同語言（中文輸入 → 中文 adjustments）

delivery_tips（3-5 條，使用者會讀）：
  • **針對這段具體錄音**的 delivery 建議 — 哪裡可以更自信、哪些字詞可以換更好、哪些小技巧要注意
  • 每條一句話，動作明確（例：「『主導』這個字要重音，是你的賣點」「結尾少一個『等等』會更乾脆」「開頭『我覺得』可以拿掉 — 已經很明確了」）
  • 不要說 generic 廢話（「保持自信」這種）
  • 用同語言

只輸出 JSON，符合 schema。`;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { captionId?: string; sliderDelta?: SliderDelta; frameworkOverride?: FrameworkId };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const captionId = body.captionId;
  if (!captionId) return NextResponse.json({ error: 'Missing captionId' }, { status: 400 });

  const supabase = createServiceSupabase();
  const { data: caption, error: fetchErr } = await supabase
    .from('voice_captions')
    .select('id, creator_id, plain_transcript, canonical_tags, scenario_id, audio_url')
    .eq('id', captionId)
    .single();

  if (fetchErr || !caption) {
    return NextResponse.json({ error: 'Caption not found' }, { status: 404 });
  }
  if (caption.creator_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const scenarioId: string = caption.scenario_id ?? 'general';
  const delta = body.sliderDelta ?? {};

  // ─── Pick framework + audience signals ─────────────────────────────────────
  let frameworkId: FrameworkId = body.frameworkOverride ?? DEFAULT_FRAMEWORK[scenarioId] ?? 'STAR';
  let audienceLabel: string | null = null;
  let audienceSignals: string[] = [];

  if (scenarioId === 'interview' && !body.frameworkOverride) {
    const { data: profile } = await supabase
      .from('interview_profiles')
      .select('id, subtype, label, signals')
      .eq('creator_id', user.id)
      .order('last_used_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (profile) {
      const cfg = getSubtypeConfig(profile.subtype);
      frameworkId = cfg.framework;
      audienceLabel = profile.label;
      // Profile-specific signals override defaults if present
      const profileSignals = Array.isArray(profile.signals) ? (profile.signals as string[]) : [];
      audienceSignals = profileSignals.length ? profileSignals : cfg.signals;
      // Bump last_used_at so MRU stays accurate
      await supabase
        .from('interview_profiles')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', profile.id);
    } else {
      // No profile → default tech-job signals
      audienceSignals = getSubtypeConfig('tech-job').signals;
    }
  }

  const framework = getFramework(frameworkId);

  // ─── Intensity (0..10) — drives prompt tier + prosody camp ────────────────
  let intensityLevel = computeIntensity(delta);
  // User feedback (2026-04-24): interview TTS sounded "robotic" and "with
  // Mainland accent" vs chat which sounded natural. Root cause was assertive
  // camp → [measured] + [loud] + 4-6 [emphasis] = over-prosodied newscaster
  // vibe. Cap interview at NEUTRAL (level 6) so prosody is light (1-2
  // emphasis only, no measured/loud). Chat + other scenarios still honor
  // assertive when the sliderDelta asks for it.
  if (scenarioId === 'interview' && intensityLevel > 6) {
    intensityLevel = 6;
  }
  const profile = intensityProfile(intensityLevel);

  // ─── Short-lived signed URL for original audio playback ────────────────────
  let originalAudioUrl: string | null = null;
  if (caption.audio_url) {
    const { data: signed } = await supabase
      .storage
      .from('voice-captions')
      .createSignedUrl(caption.audio_url, 60 * 60);
    originalAudioUrl = signed?.signedUrl ?? null;
  }

  // ─── Charge credits ────────────────────────────────────────────────────────
  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'scenario_optimize',
      amount: CREDIT_COST.scenario_optimize,
      metadata: { caption_id: captionId, scenario_id: scenarioId, framework: frameworkId, intensity: intensityLevel },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
        { status: 402 },
      );
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  // ─── L1: Gemini rewrite ────────────────────────────────────────────────────
  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let optimized = '';
  let adjustments: string[] = [];
  let emphasisTerms: string[] = [];
  let loudSegment: string | null = null;
  let deliveryTips: string[] = [];
  let optimizationStatus: 'ok' | 'fallback_original' = 'ok';
  let optimizationWarning: string | null = null;
  try {
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [{
          text: buildRewritePrompt({
            transcript: caption.plain_transcript,
            level: intensityLevel,
            scenarioId,
            frameworkRole: framework.role,
            frameworkBody: framework.framework,
            audienceLabel,
            audienceSignals,
          }),
        }],
      }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            optimized:       { type: Type.STRING },
            adjustments:     { type: Type.ARRAY, items: { type: Type.STRING } },
            emphasis_terms:  { type: Type.ARRAY, items: { type: Type.STRING } },
            loud_segment:    { type: Type.STRING, nullable: true },
            // 3-5 specific delivery tips aimed at THIS recording — e.g.
            // "把『可能』全刪". Distinct from the generic framework
            // coaching_tips. Used by the mock-interview panel to surface
            // actionable feedback after Mirror reads the optimized version.
            delivery_tips:   { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          // delivery_tips MUST be required — without it Gemini quietly
          // skipped the field and the panel ended up showing the bare
          // rubric ("少於 3 個強動詞") with no concrete coaching.
          required: ['optimized', 'adjustments', 'emphasis_terms', 'delivery_tips'],
          propertyOrdering: ['optimized', 'adjustments', 'emphasis_terms', 'loud_segment', 'delivery_tips'],
        },
        // Lower temperature for stricter rule-following on hedge deletion.
        // This is an interactive coach turn, not a deep reasoning task. Keeping
        // Gemini 2.5 thinking enabled adds pre-output latency before the user
        // hears anything, while the schema + prompt already constrain quality.
        thinkingConfig: { thinkingBudget: 0 },
        temperature: 0.3,
        maxOutputTokens: 4096,
      },
    });
    const rawText = (response.text || '').trim();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const m = rawText.match(/"optimized"\s*:\s*"([\s\S]*?)(?:"\s*,|"\s*})/);
      if (m && m[1]) parsed = { optimized: m[1].replace(/\\n/g, '\n'), adjustments: [], emphasis_terms: [] };
      // Bare-text fallback: Gemini 2.5-flash thinkingBudget=0 + responseSchema
      // sometimes returns the optimized text directly without the JSON wrapper.
      else if (!rawText.startsWith('{')) parsed = { optimized: rawText, adjustments: [], emphasis_terms: [] };
      else throw new Error(`Bad JSON; raw head: ${rawText.slice(0, 120)}`);
    }
    optimized = typeof parsed.optimized === 'string' ? parsed.optimized.trim() : '';
    adjustments = Array.isArray(parsed.adjustments) ? parsed.adjustments as string[] : [];
    emphasisTerms = Array.isArray(parsed.emphasis_terms) ? parsed.emphasis_terms as string[] : [];
    loudSegment = typeof parsed.loud_segment === 'string' ? parsed.loud_segment.trim() : null;
    deliveryTips = Array.isArray(parsed.delivery_tips) ? parsed.delivery_tips as string[] : [];

    if (!optimized) {
      optimized = caption.plain_transcript;
      optimizationStatus = 'fallback_original';
      optimizationWarning = '優化結果為空，已退回原文';
    } else if (textTooSimilar(optimized, caption.plain_transcript)) {
      optimizationStatus = 'fallback_original';
      optimizationWarning = '優化版本與原文非常相似 — 試試把錄音講得再隨意一點，Mirror 才有空間幫你重組。';
    }
  } catch (e) {
    console.error('L1 rewrite failed:', e);
    optimized = caption.plain_transcript;
    adjustments = [];
    emphasisTerms = [];
    loudSegment = null;
    optimizationStatus = 'fallback_original';
    optimizationWarning = `優化失敗：${(e as Error).message}`;
  }

  // ─── L2: intensity-aware prosody injection (paired bracket tags) ──────────
  const injectResult = injectProsodyTags({
    text: optimized,
    level: intensityLevel,
    emphasisTerms,
    loudSegment,
  });
  const optimizedTagged = injectResult.tagged;
  const originalScore = scenarioScore(caption.canonical_tags ?? {}, scenarioId);

  // Human-readable tier so the UI doesn't have to surface a raw signed number
  //   ≥  4  : 強  — 你已經很穩
  //   0..4  : 中等 — 還有空間
  //  -4..0  : 弱  — Mirror 教練上場
  //   < -4  : 很需要練 — 多錄幾次
  const scoreTier =
    originalScore >= 4 ? 'strong'
    : originalScore >= 0 ? 'fair'
    : originalScore >= -4 ? 'weak'
    : 'needs-practice';
  const scoreLabel: Record<typeof scoreTier, string> = {
    strong: '原音強度  強',
    fair: '原音強度  中等',
    weak: '原音強度  弱',
    'needs-practice': '原音強度  需多練',
  } as const;

  return NextResponse.json(
    {
      caption_id: captionId,
      scenario_id: scenarioId,
      framework: framework.id,
      framework_label: framework.displayName,
      audience_label: audienceLabel,
      slider_delta: delta,
      original: caption.plain_transcript,
      original_audio_url: originalAudioUrl,
      optimized,
      optimized_tagged: optimizedTagged,
      adjustments,
      coaching_tips: framework.coachingTips,
      delivery_tips: deliveryTips,
      original_score: originalScore,
      score_tier: scoreTier,
      score_label: scoreLabel[scoreTier],
      optimization_status: optimizationStatus,
      optimization_warning: optimizationWarning,
      intensity_level: profile.level,
      intensity_camp: profile.camp,
      intensity_label: profile.label,
      emphasis_terms: emphasisTerms,
      tag_counts: injectResult.counts,
    },
    {
      headers: {
        'X-Credits-Remaining': String(charge.balance_after),
        'X-Credits-Resets-At': charge.resets_at,
      },
    },
  );
}
