import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Admin · Customers' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
