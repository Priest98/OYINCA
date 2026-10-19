import type { Metadata } from 'next';
import AdminShell from './AdminShell';

export const metadata: Metadata = { title: { absolute: 'Admin · Oyinca', template: '%s · Oyinca' } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
