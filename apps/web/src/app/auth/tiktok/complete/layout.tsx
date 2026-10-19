import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Connecting TikTok',
  description: 'Finishing your TikTok connection.',
  alternates: { canonical: '/auth/tiktok/complete' },
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
