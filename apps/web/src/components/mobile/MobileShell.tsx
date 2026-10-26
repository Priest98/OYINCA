"use client";

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { CalendarDays, Home, Inbox, Plus, UserRound } from 'lucide-react';
import { MotionConfig, motion } from 'framer-motion';
import { isAuthenticated } from '@/lib/api';
import { useTheme } from '@/lib/useTheme';
import { setNativeStatusBar } from '@/lib/native';
import StatusIsland from './StatusIsland';
import { DashboardDataProvider, useDashboardData } from '@/lib/DashboardDataContext';
import { EngineEventsProvider } from '@/lib/EngineEventsContext';
import KayoHelp from '@/components/kayo/KayoHelp';

/** Screens reachable without a session. */
const PUBLIC = ['/app', '/app/welcome', '/app/login'];
/** Screens that own the whole viewport (no navigation bar). */
const FULL = ['/app', '/app/welcome', '/app/login', '/app/review'];

const TABS = [
  { href: '/app/home', label: 'Home', icon: Home },
  { href: '/app/queue', label: 'Review', icon: Inbox },
  { href: '/app/create', label: 'Create', icon: Plus, fab: true },
  { href: '/app/calendar', label: 'Calendar', icon: CalendarDays },
  { href: '/app/profile', label: 'Profile', icon: UserRound },
];

function Nav({ pathname }: { pathname: string }) {
  const { bootstrap } = useDashboardData();
  const waiting = bootstrap?.stats.needsApprovalCount ?? 0;
  return (
    <nav className="m-nav" aria-label="Main">
      {TABS.map(({ href, label, icon: Icon, fab }) => {
        const active = pathname === href || (href !== '/app/home' && pathname.startsWith(href));
        if (fab) {
          return (
            <Link key={href} href={href} aria-current={active ? 'page' : undefined} className="m-fab" aria-label={label}>
              <Icon className="h-7 w-7" strokeWidth={2.4} aria-hidden />
            </Link>
          );
        }
        return (
          <Link key={href} href={href} aria-current={active ? 'page' : undefined}>
            {/* The cream highlight slides from the old tab to the new one. */}
            {active && <motion.span layoutId="m-nav-active" className="m-nav-active" transition={{ type: 'spring', stiffness: 520, damping: 40 }} aria-hidden />}
            <Icon className="relative h-[22px] w-[22px]" strokeWidth={active ? 2.3 : 2} aria-hidden />
            <span className="m-nav-label">{label}</span>
            {href === '/app/queue' && waiting > 0 && <span className="m-badge m-num" aria-label={`${waiting} waiting`}>{waiting > 9 ? '9+' : waiting}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

/** Full-bleed sign-in screens sit on a dark photo; everything else on the canvas. */
function useStatusBarColor(pathname: string, isDark: boolean, mounted: boolean) {
  useEffect(() => {
    if (!mounted) return;
    const photo = pathname === '/app' || pathname === '/app/welcome' || pathname === '/app/login';
    const color = photo ? '#1A2420' : isDark ? '#121815' : '#ECEFEA';
    setNativeStatusBar(color, photo || isDark);
  }, [pathname, isDark, mounted]);
}

/**
 * The Oyinca mobile app shell (/app). Signed-in screens get the same data and
 * live-event providers as the dashboard, so every screen reads the real API
 * through the existing client helpers; nothing here holds business rules.
 */
export default function MobileShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/app';
  const router = useRouter();
  const { isDark, mounted } = useTheme();
  useStatusBarColor(pathname, isDark, mounted);
  const isPublic = PUBLIC.includes(pathname);
  const [ready, setReady] = useState(isPublic);

  useEffect(() => {
    if (isPublic) { setReady(true); return; }
    if (!isAuthenticated()) { router.replace('/app/welcome'); return; }
    setReady(true);
  }, [isPublic, router]);

  if (isPublic) return <div className="m-root">{children}</div>;
  if (!ready) return <div className="m-root" />;

  return (
    <div className="m-root">
      <MotionConfig reducedMotion="user">
        <EngineEventsProvider>
          <DashboardDataProvider>
            {children}
            {!FULL.some((p) => pathname === p) && <><div className="m-edge" aria-hidden /><Nav pathname={pathname} /></>}
            <StatusIsland />
            <KayoHelp />
          </DashboardDataProvider>
        </EngineEventsProvider>
      </MotionConfig>
    </div>
  );
}
