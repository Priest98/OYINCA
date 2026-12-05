import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import AnalyticsInit from '@/components/analytics/AnalyticsInit';
import NativeAppBridge from '@/components/native/NativeAppBridge';

/** Keep the existing font identity, served locally without build-time network requests. */
const inter = localFont({
  src: '../../../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  weight: '100 900',
  variable: '--font-body-var',
  display: 'swap',
  fallback: ['system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
});
const playfairDisplay = localFont({
  src: [
    { path: '../../../../node_modules/@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2', weight: '400 900', style: 'normal' },
    { path: '../../../../node_modules/@fontsource-variable/playfair-display/files/playfair-display-latin-wght-italic.woff2', weight: '400 900', style: 'italic' },
  ],
  variable: '--font-display-var',
  display: 'swap',
  fallback: ['Georgia', 'serif'],
});

export const metadata: Metadata = {
  metadataBase: new URL('https://oyinca.com'),
  title: { default: 'Oyinca: AI social media manager', template: '%s · Oyinca' },
  description: 'Upload a photo or video and Oyinca writes the caption and hashtags, suggests a posting time and schedules it after you approve. Start free.',
  applicationName: 'Oyinca',
  icons: {
    // One consistent, full-bleed square mark in every size. Google crops the
    // search-result favicon to a circle and picks among declared sizes, so a
    // transparent-cornered or half-rendered file shows as a blank or half logo.
    icon: [
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/icon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/icon-96.png', sizes: '96x96', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'Oyinca: AI social media manager',
    description: 'Upload a photo or video and Oyinca writes the caption and hashtags, suggests a posting time and schedules it after you approve.',
    url: '/',
    siteName: 'Oyinca',
    images: [{ url: '/og-kayo.jpg', width: 1200, height: 630, alt: 'Oyinca: your content, handled. Kayo, the Oyinca character, beside the headline.' }],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    images: ['/og-kayo.jpg'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Favicon is set via metadata.icons (/icon.svg) above — a manual
            <link> here previously pointed at a .jpg, which several browsers
            and automated crawlers (e.g. TikTok's app reviewer) don't reliably
            render as a browser-tab favicon. */}
        {/*
          Applies the saved theme to <html> before first paint so both the
          CSS-variable theme AND Tailwind's `dark:` utilities agree on
          light/dark — previously <html> was hardcoded to "dark" forever,
          which silently broke Light Mode for any component using Tailwind
          dark: classes. Defaults to dark to match the product's prior look.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('marketing_os_theme');document.documentElement.classList.add(t==='dark'?'dark':'light');}catch(e){document.documentElement.classList.add('light');}`,
          }}
        />
      </head>
      <body className={`antialiased ${inter.variable} ${playfairDisplay.variable}`}>
        <AnalyticsInit />
        <NativeAppBridge />
        {children}
      </body>
    </html>
  );
}
