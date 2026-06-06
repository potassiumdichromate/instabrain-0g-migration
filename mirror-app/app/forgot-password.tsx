import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { supabase } from '@/lib/supabase';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const trimmed = email.trim();
    if (!trimmed) {
      Alert.alert(t('auth.errEmailRequired'));
      return;
    }
    if (!EMAIL_RE.test(trimmed)) {
      Alert.alert(t('auth.errEmailInvalid'));
      return;
    }
    setBusy(true);
    try {
      // Supabase resetPasswordForEmail returns success even when the email
      // isn't registered (anti-enumeration). We always navigate forward —
      // only rate-limit / network errors land in catch.
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed);
      if (error) throw error;
      router.push({ pathname: '/reset-password', params: { email: trimmed } });
    } catch (e) {
      const msg = (e as Error).message ?? '';
      if (/rate|too many/i.test(msg)) {
        Alert.alert(t('auth.errRateLimited'));
      } else {
        Alert.alert(msg || t('character.errGeneric'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}
      >
        <PixelText variant="title" style={styles.brand}>
          MIRROR
        </PixelText>
        <PixelText variant="caption" style={styles.sub}>
          {t('auth.forgotTitle')}
        </PixelText>
        <PixelText variant="caption" style={styles.hint}>
          {t('auth.forgotHint')}
        </PixelText>

        <View style={styles.field}>
          <PixelText variant="caption" style={styles.label}>
            {t('auth.emailLabel')}
          </PixelText>
          <TextInput
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor="#00000055"
          />
        </View>

        <Pressable
          onPress={submit}
          disabled={busy}
          style={[styles.btn, busy && { opacity: 0.5 }]}
        >
          {busy ? (
            <ActivityIndicator color={M.ink} />
          ) : (
            <PixelText variant="title" style={styles.btnText}>
              {t('auth.sendCodeBtn')}
            </PixelText>
          )}
        </Pressable>

        <Pressable onPress={() => router.back()}>
          <PixelText variant="caption" style={styles.toggle}>
            ← {t('common.back')}
          </PixelText>
        </Pressable>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  container: {
    flex: 1,
    paddingHorizontal: 32,
    paddingTop: 80,
    gap: 16,
  },
  brand: {
    color: M.ink,
    letterSpacing: 6,
    textAlign: 'center',
  },
  sub: {
    color: M.ink,
    textAlign: 'center',
    letterSpacing: 2,
    marginBottom: 4,
  },
  hint: {
    color: M.inkHalf,
    textAlign: 'center',
    marginBottom: 16,
  },
  field: { gap: 6 },
  label: {
    color: M.ink,
    letterSpacing: 2,
  },
  input: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    fontFamily: 'monospace',
    fontSize: 14,
    color: M.ink,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  btn: {
    marginTop: 16,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 14,
    alignItems: 'center',
  },
  btnText: {
    color: M.paper,
    letterSpacing: 4,
  },
  toggle: {
    color: M.inkHalf,
    textAlign: 'center',
    marginTop: 8,
  },
});
