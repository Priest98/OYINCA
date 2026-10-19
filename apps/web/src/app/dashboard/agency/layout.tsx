import type { Metadata } from 'next';

export const metadata: Metadata = { title: { absolute: 'Portfolio · Oyinca', template: '%s · Oyinca' } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
