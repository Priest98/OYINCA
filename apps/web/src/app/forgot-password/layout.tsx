import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';

export const metadata: Metadata = {
  title: 'Reset your password',
  description: 'Get a link to reset your Oyinca password.',
  alternates: { canonical: '/forgot-password' },
  ...socialPreview('Reset your password', 'Get a link to reset your Oyinca password.', '/forgot-password'),
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
