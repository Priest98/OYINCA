import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Oyinca Brain' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
