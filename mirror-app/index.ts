// Newer iOS Expo Go versions request `/index.bundle` directly, bypassing
// the package.json `main` field. Without this shim Metro 404s and the app
// stays on a white splash forever. This file just re-exports the
// Expo Router entry so the same registerRootComponent runs either way.
import 'expo-router/entry';
