import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';

export const metadata: Metadata = {
  title: 'Check your inbox',
  description: 'Confirm your email address to activate your Oyinca account.',
  alternates: { canonical: '/verify-email' },
  ...socialPreview('Check your inbox', 'Confirm your email address to activate your Oyinca account.', '/verify-email'),
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
