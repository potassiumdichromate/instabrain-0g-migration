/**
 * /character-edit — create a new MirrorCharacter from a free-form description.
 *
 * Flow:
 *   1. user types a description ("酷酷的女工程師戴圓眼鏡")
 *   2. taps "✨ Generate (5 ◉)"  → POST /api/character/generate
 *   3. preview renders; user can re-generate with the same description
 *      OR enter a "refine" prompt that's sent with `base = current character`
 *   4. names + saves; we mark the row active and pop back to profile
 *
 * Error UX: server-side LOCALE_MISMATCH-style refunds happen automatically
 * (see route.ts), so we just surface the message inline. The generate button
 * stays enabled so the user can immediately retry.
 */

import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MiniAvatarPreview } from '@/components/stage/MiniAvatarPreview';
import { InferenceProgress } from '@/components/ui/InferenceProgress';
import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { generateCharacter, saveCharacter } from '@/lib/character/api';
import type { MirrorCharacter } from '@/lib/character/types';

export default function CharacterEditScreen() {
  const router = useRouter();
  const { t } = useTranslation();

  const [description, setDescription] = useState('');
  const [refineInput, setRefineInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [character, setCharacter] = useState<MirrorCharacter | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const closeModal = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/profile');
  };

  const handleGenerate = async (mode: 'fresh' | 'refine') => {
    const desc = mode === 'fresh' ? description.trim() : refineInput.trim();
    if (desc.length < 2) {
      setError(t('character.errDescTooShort'));
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const r = await generateCharacter({
        description: desc,
        base: mode === 'refine' && character ? character : undefined,
      });
      setCharacter(r.data.character);
      if (mode === 'refine') setRefineInput('');
    } catch (e) {
      const msg = (e as Error).message ?? '';
      if (msg.includes('INSUFFICIENT_CREDITS')) {
        setError(t('character.errInsufficientCredits'));
      } else if (msg.includes('GEN_FAILED') || msg.includes('422')) {
        setError(t('character.errGenFailed'));
      } else {
        setError(msg || t('character.errGeneric'));
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    if (!character) return;
    const trimmedName = name.trim();
    if (trimmedName.length < 1) {
      setError(t('character.errNameRequired'));
      return;
    }
    if (trimmedName.length > 12) {
      setError(t('character.errNameTooLong'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveCharacter({
        name: trimmedName,
        schema: character,
        setActive: true,
      });
      closeModal();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={closeModal} style={styles.headerBtn} hitSlop={10}>
          <PixelText variant="title" style={styles.headerBtnText}>×</PixelText>
        </Pressable>
        <PixelText variant="title" style={styles.headerTitle}>
          {t('character.editTitle')}
        </PixelText>
        <View style={{ width: 28 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 80 : 0}
      >
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body}>
          {error && (
            <View style={styles.errorBox}>
              <PixelText variant="caption" style={styles.errorText}>
                {error}
              </PixelText>
            </View>
          )}

          {/* PREVIEW area — large mini-avatar */}
          <View style={styles.previewWrap}>
            <MiniAvatarPreview character={character} size={180} active={!!character} />
            <PixelText variant="caption" style={styles.previewKicker}>
              {character ? t('character.previewReady') : t('character.previewEmpty')}
            </PixelText>
          </View>

          {/* DESCRIPTION input */}
          <View style={styles.section}>
            <PixelText variant="caption" style={styles.sectionLabel}>
              {t('character.descLabel')}
            </PixelText>
            <PixelText variant="caption" style={styles.sectionHint}>
              {t('character.descHint')}
            </PixelText>
            <TextInput
              style={styles.textArea}
              multiline
              numberOfLines={3}
              placeholder={t('character.descPlaceholder')}
              placeholderTextColor={M.inkHalf}
              value={description}
              onChangeText={setDescription}
              maxLength={300}
              editable={!generating && !saving}
            />
            <Pressable
              onPress={() => handleGenerate('fresh')}
              disabled={generating || saving || description.trim().length < 2}
              style={[
                styles.primaryBtn,
                (generating || description.trim().length < 2) && styles.btnDisabled,
              ]}
            >
              <PixelText variant="caption" style={styles.primaryBtnText}>
                {character
                  ? `↻ ${t('character.regenerateBtn')}`
                  : `✨ ${t('character.generateBtn')}`}
              </PixelText>
            </Pressable>
            {generating && (
              <InferenceProgress
                estimatedSeconds={6}
                stages={[
                  t('character.genStage1'),
                  t('character.genStage2'),
                  t('character.genStage3'),
                ]}
              />
            )}
          </View>

          {/* REFINE input — only after first generation */}
          {character && !generating && (
            <View style={styles.section}>
              <PixelText variant="caption" style={styles.sectionLabel}>
                {t('character.refineLabel')}
              </PixelText>
              <PixelText variant="caption" style={styles.sectionHint}>
                {t('character.refineHint')}
              </PixelText>
              <TextInput
                style={styles.textInput}
                placeholder={t('character.refinePlaceholder')}
                placeholderTextColor={M.inkHalf}
                value={refineInput}
                onChangeText={setRefineInput}
                maxLength={150}
                editable={!saving}
              />
              <Pressable
                onPress={() => handleGenerate('refine')}
                disabled={saving || refineInput.trim().length < 2}
                style={[
                  styles.secondaryBtn,
                  refineInput.trim().length < 2 && styles.btnDisabled,
                ]}
              >
                <PixelText variant="caption" style={styles.secondaryBtnText}>
                  ✏️ {t('character.refineBtn')}
                </PixelText>
              </Pressable>
            </View>
          )}

          {/* NAME + SAVE — only after generation succeeds */}
          {character && !generating && (
            <View style={styles.section}>
              <PixelText variant="caption" style={styles.sectionLabel}>
                {t('character.nameLabel')}
              </PixelText>
              <TextInput
                style={styles.textInput}
                placeholder={t('character.namePlaceholder')}
                placeholderTextColor={M.inkHalf}
                value={name}
                onChangeText={setName}
                maxLength={12}
                editable={!saving}
              />
              <Pressable
                onPress={handleSave}
                disabled={saving || name.trim().length < 1}
                style={[styles.primaryBtn, (saving || name.trim().length < 1) && styles.btnDisabled]}
              >
                {saving
                  ? <ActivityIndicator color={M.paper} />
                  : <PixelText variant="caption" style={styles.primaryBtnText}>
                      {`✓ ${t('character.saveActivateBtn')}`}
                    </PixelText>}
              </Pressable>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: BORDER, borderBottomColor: M.ink,
  },
  headerBtn: { width: 28, alignItems: 'center', justifyContent: 'center' },
  headerBtnText: { color: M.ink, fontSize: 22 },
  headerTitle: { color: M.ink, fontSize: 14, letterSpacing: 2 },
  body: { padding: 16, gap: 16, paddingBottom: 80 },
  previewWrap: {
    alignItems: 'center', gap: 8,
    paddingVertical: 16,
    borderWidth: BORDER, borderColor: M.inkHalf,
    backgroundColor: M.paper,
  },
  previewKicker: { color: M.inkHalf, letterSpacing: 1, fontSize: 10 },
  section: {
    gap: 8, padding: 12,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper,
  },
  sectionLabel: { color: M.ink, letterSpacing: 1, fontSize: 11 },
  sectionHint: { color: M.inkHalf, fontSize: 10, lineHeight: 14 },
  textArea: {
    minHeight: 70, padding: 10,
    borderWidth: BORDER, borderColor: M.inkHalf, backgroundColor: M.bg,
    color: M.ink, fontSize: 13,
    textAlignVertical: 'top',
  },
  textInput: {
    padding: 10,
    borderWidth: BORDER, borderColor: M.inkHalf, backgroundColor: M.bg,
    color: M.ink, fontSize: 13,
  },
  primaryBtn: {
    paddingVertical: 12, paddingHorizontal: 14,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.ink,
    alignItems: 'center', justifyContent: 'center',
  },
  primaryBtnText: { color: M.paper, letterSpacing: 1, fontSize: 12 },
  secondaryBtn: {
    paddingVertical: 10, paddingHorizontal: 12,
    borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
    alignItems: 'center', justifyContent: 'center',
  },
  secondaryBtnText: { color: M.ink, letterSpacing: 1, fontSize: 11 },
  btnDisabled: { opacity: 0.4 },
  errorBox: {
    padding: 10,
    borderWidth: BORDER, borderColor: M.accent, backgroundColor: '#FFF7F2',
  },
  errorText: { color: M.accent, fontSize: 12, lineHeight: 16 },
});
