# Oyinca mobile app (Android first, then iOS)

A native shell built with [Capacitor](https://capacitorjs.com) around Oyinca's mobile interface at https://oyinca.com/app (screens in `apps/web/src/app/app`). Every web deploy reaches the app immediately; the app itself only needs a new store release when something in this folder changes.

This folder is deliberately **outside** the npm workspaces (`apps/*`, `packages/*`), so the website's Vercel build is unaffected.

## What the shell adds
- **Sign-in and account connection through the phone's browser.** TikTok's pages never load inside the app. The flow returns to the app through `oyinca://auth/callback` and is protected by a PKCE verifier:
  - server: `apps/api/src/oauth/app-handoff.service.ts`
  - web: `apps/web/src/lib/native.ts`
  - tests: `tests/native-app-handoff.test.cjs`
- **No payments inside the app (for now).** The Billing page is read-only in the app: no upgrade, checkout, "Manage subscription" or "Update payment details". This follows Apple's and Google's rules for selling digital subscriptions. We'll decide on store billing before adding these back.
- **App basics:**
  - forest launcher icon and splash screen;
  - an offline screen (`www/offline.html`);
  - the hardware back button goes back in the app;
  - uploads use the phone's own photo and file picker;
  - no cleartext traffic and no app-data backup.

## Build (Android)
Requirements: Node 22, JDK 21, Android SDK (platform 36, build-tools 36).

```bash
cd mobile
npm install
export ANDROID_HOME=/path/to/android-sdk
npm run android:debug    # → android/app/build/outputs/apk/debug/app-debug.apk
```

To install on a phone: enable *Developer options → USB debugging*, then run `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`. Or copy the APK to the phone and open it, after allowing "Install unknown apps".

To regenerate the icons and splash screen: `node resources/render-icons.cjs`.

## Release to Google Play
1. **Create an upload key once.** Keep it safe and never commit it:
   `keytool -genkeypair -v -keystore oyinca-upload.jks -alias oyinca -keyalg RSA -keysize 2048 -validity 10000`
2. **Add a `keystore.properties` file** (git-ignored) and the signing config in `android/app/build.gradle`.
3. **Build the bundle:** `npm run android:release`, which produces `android/app/build/outputs/bundle/release/app-release.aab`.
4. **Bump `versionCode`** in `android/app/build.gradle` for every upload.

**Play Console checklist:**
- App name "Oyinca", short and full description, and the 512 px icon (`apps/web/public/icon-512.png`).
- Screenshots: at least 2 phone screenshots at 1080×1920.
- Privacy policy URL: https://oyinca.com/privacy
- Data safety form: account info (email), photos and videos the user uploads, and app activity.
- Content rating questionnaire.
- Testing: start with an internal test track, then closed testing. New personal developer accounts must run a closed test with at least 12 testers for 14 days before going to production.

## iOS (next)
- `npx cap add ios`. Building needs a Mac with Xcode, or a cloud build service such as Codemagic or Ionic Appflow.
- **Sign in with Apple** is required, because the app offers "Continue with TikTok" (App Store guideline 4.8).
- **App Store review:** Apple rejects apps that only wrap a website (guideline 4.2). Ship it with native value: push notifications for "ready for review" and "post failed", plus a share extension ("Share to Oyinca").
- **Payments:** no non-Apple checkout or links to it inside the iOS app (guideline 3.1.1). The Billing page is already read-only in the app.

## Planned next
- **Share to Oyinca:** accept photos and videos shared from the gallery straight into Create (an Android `ACTION_SEND` intent plus a small native plugin).
- **Push notifications:** these need a Firebase project (Android) and an APNs key (iOS) on your accounts.

## Accounts you need
- **Google Play Console:** https://play.google.com/console, $25 one-time, with identity verification.
- **Apple Developer Program:** https://developer.apple.com/programs/, $99 per year. Enrolling as an organisation needs a D-U-N-S number.
