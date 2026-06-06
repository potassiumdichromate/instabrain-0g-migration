import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { supabase } from '@/lib/supabase';

WebBrowser.maybeCompleteAuthSession();

type Mode = 'signin' | 'signup';

export default function SignInScreen() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<'apple' | 'google' | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);

  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '',
  });

  useEffect(() => {
    AppleAuthentication.isAvailableAsync()
      .then(setAppleAvailable)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (response?.type === 'success') {
      const idToken = response.params.id_token;
      supabase.auth
        .signInWithIdToken({
          provider: 'google',
          token: idToken,
          nonce: request?.nonce,
        })
        .then(({ error }) => {
          if (error) Alert.alert('Google Sign-In failed', error.message);
        })
        .finally(() => setOauthBusy(null));
    } else if (response?.type === 'error') {
      Alert.alert('Google Sign-In failed', response.error?.message ?? 'Unknown error');
      setOauthBusy(null);
    } else if (response?.type === 'dismiss') {
      setOauthBusy(null);
    }
  }, [response]);

  const submit = async () => {
    if (!email.trim() || !password) {
      Alert.alert('Missing', 'Email and password both required.');
      return;
    }
    setBusy(true);
    try {
      const fn = mode === 'signin' ? supabase.auth.signInWithPassword : supabase.auth.signUp;
      const { error } = await fn.call(supabase.auth, { email: email.trim(), password });
      if (error) throw error;
      if (mode === 'signup') {
        Alert.alert('Login successful!', 'Welcome to Mirror.');
      }
      // onAuthStateChange in _layout.tsx handles the redirect on success.
    } catch (e) {
      Alert.alert(mode === 'signin' ? 'Sign-in failed' : 'Sign-up failed', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAppleSignIn = async () => {
    setOauthBusy('apple');
    try {
      const cred = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!cred.identityToken) throw new Error('No Apple identity token');
      const { error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: cred.identityToken,
      });
      if (error) throw error;
    } catch (e: unknown) {
      if ((e as { code?: string })?.code !== 'ERR_REQUEST_CANCELED') {
        Alert.alert('Apple Sign-In failed', (e as Error).message);
      }
    } finally {
      setOauthBusy(null);
    }
  };

  const handleGoogleSignIn = () => {
    setOauthBusy('google');
    promptAsync();
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.kav}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <PixelText variant="title" style={styles.brand}>
            MIRROR
          </PixelText>
          <PixelText variant="caption" style={styles.sub}>
            {mode === 'signin' ? 'Welcome back.' : 'Build your voice model.'}
          </PixelText>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>EMAIL</PixelText>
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

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>PASSWORD</PixelText>
            <TextInput
              style={styles.input}
              secureTextEntry
              autoCapitalize="none"
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor="#00000055"
            />
          </View>

          <Pressable
            onPress={() => router.push('/forgot-password')}
            style={styles.forgotWrap}
          >
            <PixelText variant="body" style={styles.forgot}>
              {t('auth.forgotLink')}
            </PixelText>
          </Pressable>

          <Pressable
            onPress={submit}
            disabled={busy}
            style={[styles.btn, busy && { opacity: 0.5 }]}
          >
            {busy ? (
              <ActivityIndicator color={M.ink} />
            ) : (
              <PixelText variant="title" style={styles.btnText}>
                {mode === 'signin' ? 'SIGN IN' : 'CREATE'}
              </PixelText>
            )}
          </Pressable>

          <Pressable onPress={() => setMode(mode === 'signin' ? 'signup' : 'signin')}>
            <PixelText variant="caption" style={styles.toggle}>
              {mode === 'signin' ? 'No account? Create one' : 'Have an account? Sign in'}
            </PixelText>
          </Pressable>

          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <PixelText variant="caption" style={styles.dividerText}>OR</PixelText>
            <View style={styles.dividerLine} />
          </View>

          {appleAvailable && (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
              cornerRadius={0}
              style={[styles.oauthBtn, oauthBusy !== null && { opacity: 0.5 }]}
              onPress={handleAppleSignIn}
            />
          )}

          <Pressable
            onPress={handleGoogleSignIn}
            disabled={oauthBusy !== null || !request}
            style={[styles.googleBtn, (oauthBusy !== null || !request) && { opacity: 0.5 }]}
          >
            {oauthBusy === 'google' ? (
              <ActivityIndicator color="#3C4043" />
            ) : (
              <View style={styles.googleInner}>
                <Text style={styles.googleG}>G</Text>
                <Text style={styles.googleLabel}>Continue with Google</Text>
              </View>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  kav: { flex: 1 },
  container: {
    paddingHorizontal: 32,
    paddingTop: 80,
    paddingBottom: 48,
    gap: 16,
  },
  brand: {
    color: M.ink,
    letterSpacing: 6,
    textAlign: 'center',
    fontSize: 36,
    lineHeight: 46,
  },
  sub: {
    color: M.inkHalf,
    textAlign: 'center',
    marginBottom: 24,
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
  forgotWrap: {
    alignSelf: 'flex-end',
    marginTop: -4,
    paddingVertical: 8,
    paddingHorizontal: 2,
  },
  forgot: {
    color: M.ink,
    textAlign: 'right',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 8,
  },
  dividerLine: {
    flex: 1,
    height: BORDER,
    backgroundColor: M.inkHalf,
  },
  dividerText: {
    color: M.inkHalf,
    letterSpacing: 2,
  },
  oauthBtn: {
    width: '100%',
    height: 52,
  },
  googleBtn: {
    width: '100%',
    height: 52,
    borderWidth: 1,
    borderColor: '#DADCE0',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  googleInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  googleG: {
    fontSize: 20,
    fontWeight: '700',
    color: '#EA4335',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
  },
  googleLabel: {
    fontSize: 15,
    color: '#3C4043',
    letterSpacing: 0.25,
    fontWeight: '500',
  },
});
