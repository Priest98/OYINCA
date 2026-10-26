"use client";

import { useEffect } from 'react';
import { isNativeApp, listenForAppCallbacks, nativePlatform } from '@/lib/native';

/**
 * Mounted once in the root layout. Inside the Android/iOS app it marks the
 * document (`data-native-app`) so styles can account for the shell, and
 * listens for `oyinca://auth/callback` deep links. Renders nothing.
 */
export default function NativeAppBridge() {
  useEffect(() => {
    if (!isNativeApp()) return;
    document.documentElement.dataset.nativeApp = nativePlatform();
    return listenForAppCallbacks();
  }, []);
  return null;
}
