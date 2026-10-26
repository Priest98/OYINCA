import type { Metadata, Viewport } from 'next';
import MobileShell from '@/components/mobile/MobileShell';
import './mobile.css';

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
  return <MobileShell>{children}</MobileShell>;
}
