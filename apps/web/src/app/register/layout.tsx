import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';

export const metadata: Metadata = {
  title: 'Create your account',
  description: 'Create a free Oyinca account. No card needed.',
  alternates: { canonical: '/register' },
  ...socialPreview('Create your account', 'Create a free Oyinca account. No card needed.', '/register'),
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
