import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Portfolio analytics' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
