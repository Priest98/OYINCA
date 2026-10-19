import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';

export const metadata: Metadata = {
  title: 'Choose a new password',
  description: 'Set a new password for your Oyinca account.',
  alternates: { canonical: '/reset-password' },
  ...socialPreview('Choose a new password', 'Set a new password for your Oyinca account.', '/reset-password'),
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
