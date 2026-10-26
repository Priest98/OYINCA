"use client";

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { appRouteFor, isNativeApp, listenForAppCallbacks, nativePlatform } from '@/lib/native';

/**
 * Mounted once in the root layout. Inside the Android/iOS app it marks the
 * document (`data-native-app`) so styles can account for the shell, and
 * listens for `oyinca://auth/callback` deep links. Renders nothing.
 */
export default function NativeAppBridge() {
  const pathname = usePathname();
  const router = useRouter();
  // In the app, the website's main screens open their mobile versions.
  useEffect(() => {
    if (!pathname || !isNativeApp()) return;
    const target = appRouteFor(pathname, window.location.search);
    if (target) router.replace(target);
  }, [pathname, router]);
  useEffect(() => {
    if (!isNativeApp()) return;
    document.documentElement.dataset.nativeApp = nativePlatform();
    return listenForAppCallbacks();
  }, []);
  return null;
}
