import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to Oyinca to review and schedule your posts.',
  alternates: { canonical: '/login' },
  ...socialPreview('Sign in', 'Sign in to Oyinca to review and schedule your posts.', '/login'),
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
