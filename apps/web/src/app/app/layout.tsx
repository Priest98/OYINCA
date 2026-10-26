import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import MobileShell from '@/components/mobile/MobileShell';
import './mobile.css';

/**
 * The app's own type pairing (the website keeps Playfair Display and Inter):
 * Bricolage Grotesque for the big moments, with optical sizing so it is
 * tight and characterful large and open small; Plus Jakarta Sans for
 * everything you read and tap. Served locally like the website's fonts.
 */
const display = localFont({
  src: '../../../../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-standard-normal.woff2',
  weight: '200 800',
  variable: '--m-font-display',
  display: 'swap',
  fallback: ['system-ui', 'sans-serif'],
});
const body = localFont({
  src: [
    { path: '../../../../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2', weight: '200 800', style: 'normal' },
    { path: '../../../../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-italic.woff2', weight: '200 800', style: 'italic' },
  ],
  variable: '--m-font-body',
  display: 'swap',
  fallback: ['system-ui', '-apple-system', 'Roboto', 'sans-serif'],
});

export const metadata: Metadata = {
  title: { absolute: 'Oyinca', template: '%s · Oyinca' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ECEFEA' },
    { media: '(prefers-color-scheme: dark)', color: '#121815' },
  ],
};

/** The Android/iOS app's interface. The desktop dashboard (/dashboard) is unchanged. */
export default function MobileAppLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${display.variable} ${body.variable}`} style={{ display: 'contents' }}><MobileShell>{children}</MobileShell></div>;
}
