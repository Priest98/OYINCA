import type { Metadata } from 'next';
import DashboardShellLayout from './DashboardShell';

// The shell is a client component, so the metadata lives here. Each section
// sets its own tab title in a small layout.tsx beside its page.
export const metadata: Metadata = {
  // The template is re-declared because a segment's own title would otherwise stop the root one reaching its children.
  title: { absolute: 'Home · Oyinca', template: '%s · Oyinca' },
  robots: { index: false, follow: false },
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <DashboardShellLayout>{children}</DashboardShellLayout>;
}
