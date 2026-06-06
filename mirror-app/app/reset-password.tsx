import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { supabase } from '@/lib/supabase';

const RESEND_COOLDOWN_S = 60;

export default function ResetPasswordScreen() {
  const { t } = useTranslation();
  const { email: emailParam } = useLocalSearchParams<{ email: string }>();

  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  // Defensive: if user lands here without an email param (deep link / refresh)
  // bounce them back to the forgot-password entry.
  useEffect(() => {
    if (!emailParam) router.replace('/forgot-password');
  }, [emailParam]);

  // Cooldown ticker — 1s decrement until zero.
  useEffect(() => {
    if (cooldown === 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  const submit = async () => {
    if (!/^\d{8}$/.test(otp)) {
      Alert.alert(t('auth.errOtpInvalid'));
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert(t('auth.errPasswordTooShort'));
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert(t('auth.errPasswordMismatch'));
      return;
    }

    setBusy(true);
    try {
      // verifyOtp establishes a recovery session; updateUser then sets the
      // new password on that session. onAuthStateChange in _layout.tsx will
      // also fire — manual replace below is belt-and-suspenders.
      const { error: vErr } = await supabase.auth.verifyOtp({
        email: emailParam!,
        token: otp,
        type: 'recovery',
      });
      if (vErr) throw vErr;
      const { error: uErr } = await supabase.auth.updateUser({ password: newPassword });
      if (uErr) throw uErr;
      Alert.alert(
        t('auth.successResetTitle'),
        t('auth.successResetBody'),
        [{ text: 'OK', onPress: () => router.replace('/(tabs)') }],
      );
    } catch (e) {
      const msg = (e as Error).message ?? '';
      if (/token|otp|invalid|expired/i.test(msg)) {
        Alert.alert(t('auth.errOtpInvalid'));
      } else if (/rate|too many/i.test(msg)) {
        Alert.alert(t('auth.errRateLimited'));
      } else {
        Alert.alert(msg || t('character.errGeneric'));
      }
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (cooldown > 0 || resending || !emailParam) return;
    setResending(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(emailParam);
      if (error) throw error;
      setCooldown(RESEND_COOLDOWN_S);
    } catch (e) {
      const msg = (e as Error).message ?? '';
      if (/rate|too many/i.test(msg)) {
        Alert.alert(t('auth.errRateLimited'));
      } else {
        Alert.alert(msg || t('character.errGeneric'));
      }
    } finally {
      setResending(false);
    }
  };

  const resendLabel =
    cooldown > 0
      ? `${t('auth.resendCodeBtn')} (${cooldown}s)`
      : t('auth.resendCodeBtn');

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <PixelText variant="title" style={styles.brand}>
            MIRROR
          </PixelText>
          <PixelText variant="caption" style={styles.sub}>
            {t('auth.resetTitle')}
          </PixelText>
          <PixelText variant="caption" style={styles.hint}>
            {t('auth.resetHint', { email: emailParam ?? '' })}
          </PixelText>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>
              {t('auth.otpLabel')}
            </PixelText>
            <TextInput
              style={[styles.input, styles.otpInput]}
              keyboardType="number-pad"
              maxLength={8}
              autoCapitalize="none"
              autoCorrect={false}
              value={otp}
              onChangeText={(v) => setOtp(v.replace(/\D/g, ''))}
              placeholder="00000000"
              placeholderTextColor="#00000033"
            />
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>
              {t('auth.newPasswordLabel')}
            </PixelText>
            <TextInput
              style={styles.input}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={newPassword}
              onChangeText={setNewPassword}
              placeholder="••••••••"
              placeholderTextColor="#00000055"
            />
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>
              {t('auth.confirmPasswordLabel')}
            </PixelText>
            <TextInput
              style={styles.input}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="••••••••"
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
                {t('auth.resetBtn')}
              </PixelText>
            )}
          </Pressable>

          <Pressable
            onPress={resend}
            disabled={cooldown > 0 || resending}
            style={({ pressed }) => [pressed && { opacity: 0.6 }]}
          >
            <PixelText
              variant="caption"
              style={[
                styles.resend,
                (cooldown > 0 || resending) && { color: M.inkHalf },
              ]}
            >
              {resending ? '…' : resendLabel}
            </PixelText>
          </Pressable>

          <Pressable onPress={() => router.back()}>
            <PixelText variant="caption" style={styles.toggle}>
              ← {t('common.back')}
            </PixelText>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  container: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 32,
    paddingTop: 80,
    paddingBottom: 40,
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
  otpInput: {
    fontSize: 22,
    letterSpacing: 8,
    textAlign: 'center',
    paddingVertical: 14,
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
  resend: {
    color: M.ink,
    textAlign: 'center',
    marginTop: 8,
    textDecorationLine: 'underline',
  },
  toggle: {
    color: M.inkHalf,
    textAlign: 'center',
    marginTop: 4,
  },
});
