import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CharacterCard } from '@/components/profile/CharacterCard';
import { CreditsPanel } from '@/components/profile/CreditsPanel';
import { FeedbackCreditForm } from '@/components/profile/FeedbackCreditForm';
import { ModelStrengthBar } from '@/components/profile/ModelStrengthBar';
import { RecentTakesList } from '@/components/profile/RecentTakesList';
import { ReferralCreditCard } from '@/components/profile/ReferralCreditCard';
import { MiniAvatarPreview } from '@/components/stage/MiniAvatarPreview';
import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import {
  deleteCharacter as apiDeleteCharacter,
  listCharacters,
  setActiveCharacter,
  type MirrorCharacterRow,
} from '@/lib/character/api';
import {
  lvFromSeconds,
  lvProgress,
  secondsToNextLv,
} from '@/constants/unlocks';
import { finalizeCalibration, regeneratePersona, resetVoiceSignature } from '@/lib/calibration';
import { fetchSavedSessions, type InterviewSession } from '@/lib/interview';
import { listTakes, totalSeconds, type Take } from '@/lib/storage/takes';
import {
  fetchUserVoiceId,
  fetchVoiceSignature,
  type VoiceSignature,
} from '@/lib/voice';

/**
 * Cheap relative-time formatter for the "voice signature last refreshed"
 * badge. Avoids pulling in date-fns just for one place. Bilingual via t().
 */
function relativeTimeFromNow(iso: string, t: (k: string, opts?: Record<string, unknown>) => string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return t('profile.voiceSignatureJustNow');
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return t('profile.voiceSignatureMinsAgo', { mins });
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return t('profile.voiceSignatureHoursAgo', { hrs });
  const days = Math.round(hrs / 24);
  return t('profile.voiceSignatureDaysAgo', { days });
}

export default function ProfileScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const [takes, setTakes] = useState<Take[]>([]);
  const [total, setTotal] = useState(0);
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [sig, setSig] = useState<VoiceSignature | null>(null);
  const [resetting, setResetting] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [retryingClone, setRetryingClone] = useState(false);
  const [savedSessions, setSavedSessions] = useState<InterviewSession[]>([]);
  const [creditsRefreshKey, setCreditsRefreshKey] = useState(0);

  const refresh = useCallback(async () => {
    const [list, secs, vid, vsig, sessions] = await Promise.all([
      listTakes(),
      totalSeconds(),
      fetchUserVoiceId(),
      fetchVoiceSignature(),
      fetchSavedSessions().catch(() => []),
    ]);
    setTakes(list);
    setTotal(secs);
    setVoiceId(vid);
    setSig(vsig);
    setSavedSessions(sessions);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // ─── Mirror characters ────────────────────────────────────────────────────
  const [characters, setCharacters] = useState<MirrorCharacterRow[]>([]);
  const refreshCharacters = useCallback(async () => {
    try {
      setCharacters(await listCharacters());
    } catch (e) {
      console.warn('[profile] listCharacters failed:', (e as Error).message);
    }
  }, []);
  // Re-load every time this screen gains focus — covers the
  // /character-edit → back transition where a new row needs to appear.
  useFocusEffect(useCallback(() => { void refreshCharacters(); }, [refreshCharacters]));

  const handleSetActiveCharacter = useCallback(async (id: string) => {
    try {
      await setActiveCharacter(id);
      await refreshCharacters();
    } catch (e) {
      Alert.alert(t('character.errSetActiveFail'), (e as Error).message);
    }
  }, [refreshCharacters, t]);

  const handleDeleteCharacter = useCallback((row: MirrorCharacterRow) => {
    Alert.alert(
      t('character.deleteConfirmTitle'),
      t('character.deleteConfirmBody', { name: row.name }),
      [
        { text: t('common.back'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              await apiDeleteCharacter(row.id);
              await refreshCharacters();
            } catch (e) {
              Alert.alert(t('character.errDeleteFail'), (e as Error).message);
            }
          },
        },
      ],
    );
  }, [refreshCharacters, t]);

  const handleRetryClone = async () => {
    setRetryingClone(true);
    try {
      const r = await finalizeCalibration();
      if (r.data.voice_id) {
        await refresh();
        router.push('/persona/result' as never);
      } else {
        Alert.alert(
          t('profile.voiceSignatureRetryClone'),
          'Voice clone returned null — check Fish Audio API key in Vercel.',
        );
      }
    } catch (e) {
      Alert.alert(t('profile.voiceSignatureRetryClone'), (e as Error).message);
    } finally {
      setRetryingClone(false);
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    try {
      await regeneratePersona();
      Alert.alert(t('profile.personaUpdatedTitle'), t('profile.personaUpdatedBody'));
    } catch (e) {
      Alert.alert(t('profile.personaUpdateFail'), (e as Error).message);
    } finally {
      setRegenerating(false);
    }
  };

  const handleReset = () => {
    Alert.alert(
      t('profile.resetConfirmTitle'),
      t('profile.resetConfirmBody'),
      [
        { text: t('profile.resetConfirmCancel'), style: 'cancel' },
        {
          text: t('profile.resetConfirmOk'),
          style: 'destructive',
          onPress: async () => {
            setResetting(true);
            try {
              await resetVoiceSignature();
              await refresh();
              router.replace('/(tabs)' as never);
            } catch (e) {
              Alert.alert(t('profile.resetFail'), (e as Error).message);
            } finally {
              setResetting(false);
            }
          },
        },
      ],
    );
  };

  const userLv = lvFromSeconds(total);
  const progress = lvProgress(total);
  const toNext = secondsToNextLv(total);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topbar}>
        <PixelText variant="title" style={styles.brand}>
          {t('profile.title')}
        </PixelText>
        <Pressable onPress={() => router.push('/studio')}>
          <PixelText variant="title" style={{ color: M.ink }}>
            ⚙
          </PixelText>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {(() => {
          const active = characters.find((c) => c.is_active);
          return <CharacterCard lv={userLv} character={active?.schema} name={active?.name} />;
        })()}

        <View style={styles.divider} />

        {/* v4.10: 我的角色 — list of LLM-generated MirrorCharacters. Tap a
            row to set active (the home avatar updates on next mount). The
            "新增角色" CTA opens /character-edit which spends 5 credits to
            generate a new schema via Gemini structured output. */}
        <View style={styles.charactersHeader}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('character.listTitle')} ({characters.length}/3)
          </PixelText>
          {characters.length < 3 && (
            <Pressable
              onPress={() => router.push('/character-edit' as never)}
              style={styles.charactersAddBtn}
            >
              <PixelText variant="caption" style={styles.charactersAddBtnText}>
                + {t('character.newBtn')}  ·  5 ◉
              </PixelText>
            </Pressable>
          )}
        </View>
        {characters.length === 0 ? (
          <PixelText variant="caption" style={styles.emptyHint}>
            {t('character.listEmpty')}
          </PixelText>
        ) : (
          <View style={styles.charactersList}>
            {characters.map((row) => (
              <View key={row.id} style={[styles.charactersRow, row.is_active && styles.charactersRowActive]}>
                <View style={styles.charactersRowMain}>
                  <MiniAvatarPreview character={row.schema} size={56} active={row.is_active} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <PixelText variant="caption" style={styles.charactersRowName}>
                      {row.name.toUpperCase()}
                    </PixelText>
                    {row.is_active ? (
                      <PixelText variant="caption" style={[styles.charactersRowMeta, styles.charactersRowActiveLabel]}>
                        ✓ {t('character.activeFlag')}
                      </PixelText>
                    ) : (
                      <Pressable
                        onPress={() => handleSetActiveCharacter(row.id)}
                        style={styles.setActiveBtn}
                      >
                        <PixelText variant="caption" style={styles.setActiveBtnText}>
                          {t('character.setActive')}
                        </PixelText>
                      </Pressable>
                    )}
                  </View>
                </View>
                <Pressable
                  onPress={() => handleDeleteCharacter(row)}
                  hitSlop={10}
                  style={styles.charactersRowDelete}
                >
                  <PixelText variant="caption" style={styles.charactersRowDeleteText}>×</PixelText>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        <View style={styles.divider} />

        <CreditsPanel refreshKey={creditsRefreshKey} />

        <FeedbackCreditForm onRewardClaimed={() => setCreditsRefreshKey((v) => v + 1)} />

        <ReferralCreditCard onCreditsChanged={() => setCreditsRefreshKey((v) => v + 1)} />

        <View style={styles.divider} />

        <ModelStrengthBar progress={progress} secondsToNext={toNext} />

        <View style={styles.divider} />

        <PixelText variant="caption" style={styles.sectionTitle}>
          {t('profile.recentTakes')}
        </PixelText>
        <RecentTakesList takes={takes} />

        <View style={styles.divider} />

        <PixelText variant="caption" style={styles.sectionTitle}>
          {t('interview.savedSessionsTitle')}
        </PixelText>
        {savedSessions.length === 0 ? (
          <PixelText variant="caption" style={styles.emptyHint}>
            {t('interview.savedSessionsEmpty')}
          </PixelText>
        ) : (
          <View style={styles.savedList}>
            {savedSessions.map((s) => (
              <Pressable
                key={s.id}
                onPress={() => router.push({
                  pathname: '/saved-session' as never,
                  params: { sessionId: s.id } as never,
                })}
                style={styles.savedRow}
              >
                <View style={{ flex: 1 }}>
                  <PixelText variant="caption" style={styles.savedRowDate}>
                    {s.completed_at ? new Date(s.completed_at).toLocaleDateString() : '—'}
                  </PixelText>
                  <PixelText variant="caption" style={styles.savedRowLabel}>
                    {/* v3 dropped composite_stars — show follow-up count + credit spend instead */}
                    {t('interview.savedSessionLabel', {
                      label: s.id.slice(0, 8),
                      score: `${s.followups?.length ?? 0}Q`,
                    })}
                  </PixelText>
                </View>
                <PixelText variant="caption" style={styles.savedRowStars}>›</PixelText>
              </Pressable>
            ))}
          </View>
        )}

        <View style={styles.divider} />

        <PixelText variant="caption" style={styles.sectionTitle}>
          {t('profile.voiceSignatureSection')}
        </PixelText>
        <View style={styles.voicePanel}>
          {voiceId && sig ? (
            <>
              <PixelText variant="caption" style={styles.voicePanelLine}>
                {t('profile.voiceSignatureEstablished', { count: sig.sample_count })}
              </PixelText>
              {sig.last_refreshed_at && (
                <PixelText variant="caption" style={[styles.voicePanelLine, { color: M.inkHalf, fontSize: 10 }]}>
                  {t('profile.voiceSignatureLastRefresh', {
                    when: relativeTimeFromNow(sig.last_refreshed_at, t),
                  })}
                </PixelText>
              )}
              {sig.big_five && (
                <PixelText variant="caption" style={[styles.voicePanelLine, { color: M.inkHalf }]}>
                  Big Five: O{sig.big_five.openness} C{sig.big_five.conscientiousness} E{sig.big_five.extraversion} A{sig.big_five.agreeableness} N{sig.big_five.neuroticism}
                </PixelText>
              )}
              <Pressable onPress={() => router.push('/persona/result' as never)} style={styles.viewBtn}>
                <PixelText variant="caption" style={styles.viewBtnText}>{t('profile.voiceSignatureView')}</PixelText>
              </Pressable>
              <Pressable onPress={handleRegenerate} disabled={regenerating} style={styles.viewBtn}>
                <PixelText variant="caption" style={styles.viewBtnText}>
                  {regenerating ? t('profile.personaRegenerating') : t('profile.personaRegenerate')}
                </PixelText>
              </Pressable>
              <Pressable onPress={handleReset} disabled={resetting} style={styles.resetBtn}>
                <PixelText variant="caption" style={styles.resetBtnText}>
                  {resetting ? t('profile.resetSignatureBusy') : t('profile.resetSignature')}
                </PixelText>
              </Pressable>
            </>
          ) : (
            <>
              <PixelText variant="caption" style={[styles.voicePanelLine, { color: M.inkHalf }]}>
                {t('profile.voiceSignatureEmpty')}
              </PixelText>
              <Pressable
                onPress={handleRetryClone}
                disabled={retryingClone}
                style={[styles.viewBtn, retryingClone && { opacity: 0.5 }]}
              >
                <PixelText variant="caption" style={styles.viewBtnText}>
                  {retryingClone
                    ? t('profile.voiceSignatureRetryCloneBusy')
                    : t('profile.voiceSignatureRetryClone')}
                </PixelText>
              </Pressable>
              <Pressable onPress={() => router.replace('/(tabs)' as never)} style={styles.viewBtn}>
                <PixelText variant="caption" style={styles.viewBtnText}>{t('profile.voiceSignatureStart')}</PixelText>
              </Pressable>
            </>
          )}
        </View>

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
  },
  brand: {
    color: M.ink,
    letterSpacing: 4,
  },
  scroll: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  divider: {
    height: BORDER,
    backgroundColor: M.ink,
    marginVertical: 4,
  },
  sectionTitle: {
    color: M.ink,
    letterSpacing: 2,
    fontWeight: '700',
  },
  promptList: {
    gap: 4,
    paddingTop: 4,
  },
  personaBox: {
    padding: 10,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  voicePanel: {
    padding: 12,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 6,
  },
  voicePanelLine: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
  },
  viewBtn: {
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    alignSelf: 'flex-start',
  },
  viewBtnText: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
  },
  resetBtn: {
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: '#C00',
    backgroundColor: '#FEE',
    alignSelf: 'flex-start',
  },
  resetBtnText: {
    color: '#900',
    fontSize: 11,
    letterSpacing: 1,
  },
  emptyHint: {
    color: M.inkHalf,
    fontSize: 11,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  charactersHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 6,
  },
  charactersAddBtn: {
    paddingVertical: 6, paddingHorizontal: 10,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.ink,
  },
  charactersAddBtnText: { color: M.paper, fontSize: 10, letterSpacing: 1 },
  charactersList: { gap: 6 },
  charactersRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    padding: 8,
    borderWidth: BORDER, borderColor: M.inkHalf, backgroundColor: M.paper,
  },
  charactersRowActive: { borderColor: M.accent, backgroundColor: '#FFF7F2' },
  charactersRowMain: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  charactersRowName: { color: M.ink, fontSize: 13, letterSpacing: 1 },
  charactersRowMeta: { color: M.inkHalf, fontSize: 10 },
  charactersRowActiveLabel: { color: M.accent, fontWeight: '700' },
  setActiveBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    alignSelf: 'flex-start',
  },
  setActiveBtnText: { color: M.ink, fontSize: 9, letterSpacing: 1 },
  charactersRowDelete: {
    width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: M.inkHalf, backgroundColor: M.bg,
  },
  charactersRowDeleteText: { color: M.ink, fontSize: 16, lineHeight: 16 },
  savedList: {
    gap: 6,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 8,
  },
  savedRowDate: {
    color: M.inkHalf,
    fontSize: 9,
    letterSpacing: 1,
    marginBottom: 2,
  },
  savedRowLabel: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
  },
  savedRowStars: {
    color: M.accent,
    fontSize: 14,
    letterSpacing: 1,
  },
});
