/**
 * ReportSessionPanel — v1 (2026-05-03)
 *
 * Slide-by-slide presentation coach:
 *   1. User inputs each page's script (type or speak)
 *   2. Gemini optimises + translates (target language set at session start)
 *   3. User edits text if needed, then confirms
 *   4. Mirror speaks the confirmed text; audio cached locally
 *   5. User downloads all pages as individual MP3s via expo-sharing
 *
 * Max 8 pages per session. Pages auto-saved to DB on confirm.
 */

import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Ionicons } from '@expo/vector-icons';
import React, {
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import {
  completeReportSession,
  processReportPage,
  saveReportPage,
  type ReportLang,
  type ReportPage,
} from '@/lib/report';
import type { VoiceCaption } from '@/lib/voice';

const REPORT_LANG_LABEL: Record<ReportLang, string> = {
  'zh-TW': '中文',
  'en':    'EN',
  'ja':    '日文',
};

export const MAX_REPORT_PAGES = 8;

export interface ReportSessionPanelHandle {
  handleCaption: (caption: VoiceCaption) => void;
}

interface Props {
  sessionId: string;
  sourceLang: ReportLang;
  targetLang: ReportLang;
  speak: (text: string) => Promise<void>;
  replay: (text: string) => Promise<void>;
  playLocalFile: (uri: string) => Promise<void>;
  hasCachedAudio: (text: string) => boolean;
  getCachedUri: (text: string) => string | null;
  stopSpeak: () => Promise<void>;
  audioStatus: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  onError: (msg: string) => void;
  onCreditsChanged: (n: number) => void;
  onExit: () => void;
  onStartRecord?: () => void;
  onStopRecord?: () => void;
  recordingPhase?: 'idle' | 'recording' | 'processing';
}

// A page that lives purely in local state — the DB row is written on confirm.
interface LocalPage {
  page_num: number;
  original: string;
  optimized: string | null;
  translated: string | null;
  /** Text currently in the edit box (may differ from confirmed tts_text). */
  editText: string;
  /** Confirmed text sent to TTS. Non-null only after user taps Confirm. */
  tts_text: string | null;
  /** Stable documentDirectory path for the confirmed audio. Used by replay
   *  to play the file directly, bypassing the LRU text-key cache. */
  audioUri: string | null;
  status: ReportPage['status'];
  source: 'typed' | 'spoken';
}

function blankPage(num: number): LocalPage {
  return {
    page_num: num,
    original: '',
    optimized: null,
    translated: null,
    editText: '',
    tts_text: null,
    audioUri: null,
    status: 'empty',
    source: 'typed',
  };
}

const STATUS_DOT: Record<ReportPage['status'], string> = {
  empty:       '○',
  input_ready: '◐',
  processing:  '◑',
  text_ready:  '◕',
  audio_ready: '●',
};

export const ReportSessionPanel = React.forwardRef<ReportSessionPanelHandle, Props>(
  function ReportSessionPanel(
    { sessionId, sourceLang, targetLang, speak, replay, playLocalFile, hasCachedAudio, getCachedUri,
      stopSpeak, audioStatus, onError, onCreditsChanged, onExit,
      onStartRecord, onStopRecord, recordingPhase = 'idle' },
    ref,
  ) {
    const { t } = useTranslation();
    const [pages, setPages] = useState<LocalPage[]>([blankPage(1)]);
    const [currentIdx, setCurrentIdx] = useState(0); // 0-based index
    const [saving, setSaving] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const scrollRef = useRef<ScrollView>(null);

    const currentPage = pages[currentIdx];

    // ── Voice caption → page input ──────────────────────────────────────────
    useImperativeHandle(ref, () => ({
      handleCaption(caption: VoiceCaption) {
        const transcript = caption.plain_transcript ?? '';
        if (!transcript.trim()) return;
        setPages((prev) =>
          prev.map((p, i) =>
            i === currentIdx
              ? { ...p, original: transcript, editText: transcript,
                  status: 'input_ready', source: 'spoken' }
              : p,
          ),
        );
      },
    }));

    // ── Helpers ──────────────────────────────────────────────────────────────
    const updateCurrent = useCallback((patch: Partial<LocalPage>) => {
      setPages((prev) => prev.map((p, i) => i === currentIdx ? { ...p, ...patch } : p));
    }, [currentIdx]);

    const handleTextChange = (text: string) => {
      updateCurrent({
        editText: text,
        original: text,
        status: text.trim() ? 'input_ready' : 'empty',
        source: 'typed',
      });
    };

    // ── Process (Gemini optimise + translate) ────────────────────────────────
    const handleProcess = async () => {
      if (!currentPage.original.trim()) return;
      updateCurrent({ status: 'processing' });
      try {
        const r = await processReportPage({
          sessionId,
          pageNum: currentPage.page_num,
          original: currentPage.original.trim(),
          source_lang: sourceLang,
          target_lang: targetLang,
        });
        if (r.creditsRemaining !== null) onCreditsChanged(r.creditsRemaining);
        const displayText = r.data.tts_text || r.data.optimized;
        updateCurrent({
          optimized: r.data.optimized,
          translated: r.data.translated,
          editText: displayText,
          status: 'text_ready',
        });
      } catch (e) {
        onError(`report process: ${(e as Error).message}`);
        updateCurrent({ status: 'input_ready' });
      }
    };

    // ── Confirm + Generate Audio ─────────────────────────────────────────────
    const handleConfirmAndSpeak = async () => {
      const text = currentPage.editText.trim();
      if (!text) return;

      setSaving(true);
      try {
        // 1. Persist to DB
        await saveReportPage({
          sessionId,
          page: {
            page_num: currentPage.page_num,
            original: currentPage.original,
            optimized: currentPage.optimized,
            translated: currentPage.translated,
            tts_text: text,
            status: 'text_ready',
            source: currentPage.source,
          },
        });
        updateCurrent({ tts_text: text });

        // 2. Speak (caches audio locally)
        await stopSpeak();
        await speak(text);

        // 3. Copy audio to stable path and store the URI on the page so
        //    handleReplay can play from file directly (bypasses LRU cache).
        const cacheUri = getCachedUri(text);
        let audioUri: string | null = null;
        if (cacheUri) {
          const dir = `${FileSystem.documentDirectory}report/${sessionId}/`;
          await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
          const dest = `${dir}p${String(currentPage.page_num).padStart(2, '0')}.mp3`;
          await FileSystem.copyAsync({ from: cacheUri, to: dest }).catch(() => {});
          audioUri = dest;
          await saveReportPage({
            sessionId,
            page: {
              page_num: currentPage.page_num,
              original: currentPage.original,
              optimized: currentPage.optimized,
              translated: currentPage.translated,
              tts_text: text,
              status: 'audio_ready',
              source: currentPage.source,
            },
          });
        }
        updateCurrent({ status: 'audio_ready', audioUri });
      } catch (e) {
        onError(`report confirm: ${(e as Error).message}`);
      } finally {
        setSaving(false);
      }
    };

    // ── Replay page audio ────────────────────────────────────────────────────
    const handleReplay = async () => {
      if (audioStatus === 'playing') { await stopSpeak(); return; }
      await stopSpeak();
      // Prefer playing from the stable documentDirectory copy (zero TTS credits,
      // no text-key cache lookup). Falls back to replay() if the file wasn't
      // copied yet (edge case: cache miss right after speak()).
      if (currentPage.audioUri) {
        await playLocalFile(currentPage.audioUri);
      } else if (currentPage.tts_text) {
        await replay(currentPage.tts_text);
      }
    };

    // ── Add page ─────────────────────────────────────────────────────────────
    const handleAddPage = () => {
      if (pages.length >= MAX_REPORT_PAGES) return;
      const newPage = blankPage(pages.length + 1);
      setPages((prev) => [...prev, newPage]);
      setCurrentIdx(pages.length);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    };

    // ── Download all ─────────────────────────────────────────────────────────
    const handleDownloadAll = async () => {
      const audioPages = pages.filter((p) => p.status === 'audio_ready' && p.tts_text);
      if (!audioPages.length) return;

      setDownloading(true);
      try {
        const canShare = await Sharing.isAvailableAsync();
        if (!canShare) { onError(t('report.sharingUnavailable')); return; }

        for (const page of audioPages) {
          const filePath = `${FileSystem.documentDirectory}report/${sessionId}/p${String(page.page_num).padStart(2, '0')}.mp3`;
          const info = await FileSystem.getInfoAsync(filePath);
          if (!info.exists && page.tts_text) {
            // Fallback: try cached URI from TTS hook
            const uri = getCachedUri(page.tts_text);
            if (uri) {
              const dir = `${FileSystem.documentDirectory}report/${sessionId}/`;
              await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
              await FileSystem.copyAsync({ from: uri, to: filePath }).catch(() => {});
            }
          }
          const finalInfo = await FileSystem.getInfoAsync(filePath);
          if (finalInfo.exists) {
            await Sharing.shareAsync(filePath, {
              mimeType: 'audio/mpeg',
              dialogTitle: `${t('report.pageLabel')} ${page.page_num}`,
              UTI: 'public.mp3',
            });
          }
        }
      } catch (e) {
        onError(`download: ${(e as Error).message}`);
      } finally {
        setDownloading(false);
      }
    };

    // ── Complete + exit ───────────────────────────────────────────────────────
    const handleComplete = async (save: boolean) => {
      try {
        await completeReportSession({ sessionId, save });
      } catch {
        // non-fatal
      }
      onExit();
    };

    // ── Render ────────────────────────────────────────────────────────────────
    const audioReady = pages.some((p) => p.status === 'audio_ready');

    return (
      <View style={styles.root}>

        {/* Page tab rail */}
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabRail}
          contentContainerStyle={styles.tabRailContent}
        >
          {pages.map((p, i) => (
            <Pressable
              key={p.page_num}
              onPress={() => setCurrentIdx(i)}
              style={[styles.tab, i === currentIdx && styles.tabActive]}
            >
              <PixelText variant="caption" style={[styles.tabText, i === currentIdx && styles.tabTextActive]}>
                {STATUS_DOT[p.status]} {p.page_num}
              </PixelText>
            </Pressable>
          ))}
          {pages.length < MAX_REPORT_PAGES && (
            <Pressable onPress={handleAddPage} style={styles.addTab}>
              <PixelText variant="caption" style={styles.addTabText}>+ {t('report.addPage')}</PixelText>
            </Pressable>
          )}
        </ScrollView>

        {/* Current page body */}
        <View style={styles.pageBody}>
          <PixelText variant="caption" style={styles.pageKicker}>
            {t('report.pageLabel')} {currentPage.page_num} / {pages.length}
            {'  '}
            {REPORT_LANG_LABEL[sourceLang]} → {REPORT_LANG_LABEL[targetLang]}
          </PixelText>

          {/* Input area — shown when empty or input_ready */}
          {(currentPage.status === 'empty' || currentPage.status === 'input_ready') && (
            <View style={styles.inputBlock}>
              <TextInput
                style={styles.input}
                value={currentPage.editText}
                onChangeText={handleTextChange}
                placeholder={t('report.inputPlaceholder')}
                placeholderTextColor="#00000055"
                multiline
                editable={!saving}
              />
              <View style={styles.inputBtnRow}>
                <Pressable
                  onPress={handleProcess}
                  disabled={!currentPage.original.trim() || saving || recordingPhase === 'recording'}
                  style={[styles.btn, styles.btnPrimary, { flex: 1 },
                    (!currentPage.original.trim() || saving || recordingPhase === 'recording') && styles.btnDisabled]}
                >
                  <PixelText variant="caption" style={styles.btnTextLight} numberOfLines={1}>
                    ▶ {t('report.processBtn')}
                  </PixelText>
                </Pressable>
                <Pressable
                  onPress={() => {
                    if (recordingPhase === 'recording') {
                      onStopRecord?.();
                    } else {
                      onStartRecord?.();
                    }
                  }}
                  disabled={saving || recordingPhase === 'processing'}
                  style={[
                    styles.btn,
                    recordingPhase === 'recording' ? styles.btnRecording : styles.btnOutline,
                    { flex: 1 },
                    (saving || recordingPhase === 'processing') && styles.btnDisabled,
                  ]}
                >
                  {recordingPhase === 'recording'
                    ? <View style={styles.stopSquare} />
                    : <Ionicons name="mic" size={20} color={M.ink} />
                  }
                </Pressable>
              </View>
            </View>
          )}

          {/* Processing spinner */}
          {currentPage.status === 'processing' && (
            <View style={styles.centered}>
              <ActivityIndicator color={M.accent} />
              <PixelText variant="caption" style={styles.processingText}>
                {t('report.processing')}
              </PixelText>
            </View>
          )}

          {/* Text ready — show editable result */}
          {(currentPage.status === 'text_ready' || currentPage.status === 'audio_ready') && (
            <View style={styles.resultBlock}>
              {sourceLang !== targetLang && currentPage.translated && (
                <View style={styles.langBadge}>
                  <PixelText variant="caption" style={styles.langBadgeText}>
                    {REPORT_LANG_LABEL[targetLang]}
                  </PixelText>
                </View>
              )}

              <TextInput
                style={styles.resultInput}
                value={currentPage.editText}
                onChangeText={(v) => updateCurrent({ editText: v, status: 'text_ready', tts_text: null, audioUri: null })}
                multiline
                editable={!saving}
                placeholder={t('report.editPlaceholder')}
                placeholderTextColor="#00000055"
              />

              {/* Back to original toggle */}
              <Pressable
                onPress={() => updateCurrent({
                  editText: currentPage.original,
                  status: 'input_ready',
                  optimized: null,
                  translated: null,
                  tts_text: null,
                  audioUri: null,
                })}
                style={styles.resetBtn}
              >
                <PixelText variant="caption" style={styles.resetBtnText}>
                  ↩ {t('report.resetToOriginal')}
                </PixelText>
              </Pressable>

              {/* Confirm + Generate Audio */}
              {currentPage.status === 'text_ready' && (
                <Pressable
                  onPress={handleConfirmAndSpeak}
                  disabled={!currentPage.editText.trim() || saving || audioStatus === 'loading'}
                  style={[styles.btn, styles.btnAccent,
                    (!currentPage.editText.trim() || saving || audioStatus === 'loading') && styles.btnDisabled]}
                >
                  {saving || audioStatus === 'loading'
                    ? <ActivityIndicator color={M.paper} size="small" />
                    : <PixelText variant="caption" style={styles.btnTextLight}>
                        ✅ {t('report.confirmBtn')}
                      </PixelText>
                  }
                </Pressable>
              )}

              {/* Audio ready controls */}
              {currentPage.status === 'audio_ready' && (
                <View style={styles.audioRow}>
                  <Pressable
                    onPress={handleReplay}
                    disabled={audioStatus === 'loading'}
                    style={[styles.btn, styles.btnInk, audioStatus === 'loading' && styles.btnDisabled]}
                  >
                    <PixelText variant="caption" style={styles.btnTextLight}>
                      {audioStatus === 'playing' ? `■ ${t('report.stopBtn')}` : `🔊 ${t('report.replayBtn')}`}
                    </PixelText>
                  </Pressable>
                  <Pressable
                    onPress={() => updateCurrent({ status: 'text_ready', tts_text: null, audioUri: null })}
                    style={[styles.btn, styles.btnOutline]}
                  >
                    <PixelText variant="caption" style={styles.btnTextDark}>
                      ✏️ {t('report.editBtn')}
                    </PixelText>
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </View>

        {/* Footer actions */}
        <View style={styles.footer}>
          {audioReady && (
            <Pressable
              onPress={handleDownloadAll}
              disabled={downloading}
              style={[styles.btn, styles.btnAccent, downloading && styles.btnDisabled, styles.footerBtn]}
            >
              {downloading
                ? <ActivityIndicator color={M.paper} size="small" />
                : <PixelText variant="caption" style={styles.btnTextLight}>
                    {t('report.downloadAll')}
                  </PixelText>
              }
            </Pressable>
          )}
        </View>
      </View>
    );
  },
);

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: {
    marginHorizontal: 16,
    marginTop: 12,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  tabRail: {
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
    maxHeight: 40,
  },
  tabRailContent: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  tab: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRightWidth: BORDER,
    borderRightColor: M.ink,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
  },
  tabActive: {
    backgroundColor: M.ink,
  },
  tabText: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
  },
  tabTextActive: {
    color: M.paper,
  },
  addTab: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: M.accent,
    marginVertical: 5,
    marginHorizontal: 6,
  },
  addTabText: {
    color: M.accent,
    fontSize: 12,
    letterSpacing: 1,
  },
  pageBody: {
    padding: 14,
    gap: 10,
    minHeight: 180,
  },
  pageKicker: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 2,
  },
  inputBlock: {
    gap: 10,
  },
  inputBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    padding: 10,
    fontFamily: 'monospace',
    fontSize: 13,
    color: M.ink,
    minHeight: 80,
    lineHeight: 19,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 24,
    gap: 10,
  },
  processingText: {
    color: M.inkHalf,
    letterSpacing: 2,
    fontSize: 11,
  },
  resultBlock: {
    gap: 10,
  },
  langBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF1ED',
  },
  langBadgeText: {
    color: M.accent,
    fontSize: 10,
    letterSpacing: 2,
  },
  resultInput: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    padding: 10,
    fontFamily: 'monospace',
    fontSize: 13,
    color: M.ink,
    minHeight: 80,
    lineHeight: 19,
  },
  resetBtn: {
    alignSelf: 'flex-start',
  },
  resetBtnText: {
    color: M.inkHalf,
    fontSize: 11,
    letterSpacing: 1,
  },
  audioRow: {
    flexDirection: 'row',
    gap: 8,
  },
  footer: {
    borderTopWidth: BORDER,
    borderTopColor: M.ink,
    padding: 12,
    gap: 8,
  },
  footerBtn: {
    marginBottom: 4,
  },
  exitRow: {
    flexDirection: 'row',
    gap: 8,
  },
  btn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
  },
  btnPrimary: {
    borderColor: M.ink,
    backgroundColor: M.ink,
  },
  btnRecording: {
    borderColor: M.accent,
    backgroundColor: M.accent,
  },
  stopSquare: {
    width: 14,
    height: 14,
    backgroundColor: M.paper,
  },
  btnAccent: {
    borderColor: M.accent,
    backgroundColor: M.accent,
  },
  btnInk: {
    borderColor: M.ink,
    backgroundColor: M.ink,
  },
  btnOutline: {
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  btnDisabled: {
    opacity: 0.35,
  },
  btnTextLight: {
    color: M.paper,
    fontSize: 12,
    letterSpacing: 1,
  },
  btnTextDark: {
    color: M.ink,
    fontSize: 12,
    letterSpacing: 1,
  },
});
