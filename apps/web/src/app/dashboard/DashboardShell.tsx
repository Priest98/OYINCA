'use client';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { Logo, Monogram } from '@/components/logo';
import {
  LayoutDashboard,
  Settings,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  CalendarClock,
  CheckSquare,
  BarChart3,
  Plus,
  Building2,
  Users,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { routeEnter, spring } from '@/lib/motion';
import { getCurrentUser, logout } from '@/lib/api';
import { DashboardDataProvider, useDashboardData } from '@/lib/DashboardDataContext';
import { EngineEventsProvider } from '@/lib/EngineEventsContext';
import { OnboardingProvider } from '@/components/onboarding/OnboardingContext';
import NotificationsBell from '@/components/dashboard/NotificationsBell';
import NotificationIsland from '@/components/dashboard/NotificationIsland';
import SectionTabs, { type SectionTab } from '@/components/ui/SectionTabs';
import ClientSwitcher from '@/components/dashboard/ClientSwitcher';
import ProActivationModal from '@/components/dashboard/ProActivationModal';
import { useTheme } from '@/lib/useTheme';
import BrandAttribution from '@/components/BrandAttribution';
import PlanSelectionNotice from '@/components/PlanSelectionNotice';
import KayoHelp from '@/components/kayo/KayoHelp';
import KayoReaction from '@/components/kayo/KayoReaction';
import BrandEntrance, { shouldPlayEntrance } from '@/components/BrandEntrance';

interface NavSubItem {
  label: string;
  href: string;
  icon: React.ElementType;
  /** Other pages that belong to this menu item (they keep it highlighted). */
  also?: string[];
}

interface NavSection {
  title?: string;
  items: NavSubItem[];
}

// The menu follows the job in order: upload, review, see when it posts, see
// how it did. Pages that overlap share one item and are linked by the tabs
// in SECTION_TABS below, so nothing is removed, only grouped.
const navSections: NavSection[] = [
  {
    items: [
      { label: 'Home', href: '/dashboard', icon: LayoutDashboard },
      { label: 'Upload', href: '/dashboard/media', icon: Plus },
      { label: 'Review', href: '/dashboard/approval-queue', icon: CheckSquare },
      { label: 'Calendar', href: '/dashboard/calendar', icon: CalendarClock, also: ['/dashboard/scheduled'] },
      { label: 'Results', href: '/dashboard/published', icon: BarChart3, also: ['/dashboard/analytics', '/dashboard/intelligence'] },
    ],
  },
  {
    title: 'Creator',
    items: [
      { label: 'Command Center', href: '/dashboard/creator', icon: Layers },
    ],
  },
  {
    title: 'Agency',
    items: [
      { label: 'Portfolio', href: '/dashboard/agency', icon: Building2 },
      { label: 'Clients', href: '/dashboard/clients', icon: Users },
      { label: 'All approvals', href: '/dashboard/agency/approvals', icon: CheckSquare },
      { label: 'Client calendar', href: '/dashboard/agency/calendar', icon: CalendarClock },
      { label: 'Portfolio analytics', href: '/dashboard/agency/analytics', icon: BarChart3 },
    ],
  },
  {
    items: [
      { label: 'Settings', href: '/dashboard/settings', icon: Settings, also: ['/dashboard/integrations', '/dashboard/engine', '/dashboard/brain'] },
    ],
  },
];

/** Tabs shown above the pages that share a menu item. */
const SECTION_TABS: { label: string; tabs: SectionTab[] }[] = [
  { label: 'Calendar views', tabs: [{ label: 'Calendar', href: '/dashboard/calendar' }, { label: 'List', href: '/dashboard/scheduled' }] },
  { label: 'Results', tabs: [{ label: 'Posts', href: '/dashboard/published' }, { label: 'Activity', href: '/dashboard/analytics' }, { label: 'What works', href: '/dashboard/intelligence' }] },
  { label: 'Settings', tabs: [{ label: 'General', href: '/dashboard/settings' }, { label: 'TikTok', href: '/dashboard/integrations' }, { label: 'Autopilot', href: '/dashboard/engine' }, { label: 'Oyinca Brain', href: '/dashboard/brain' }] },
];

const isNavActive = (item: NavSubItem, pathname: string) => pathname === item.href || (item.also?.includes(pathname) ?? false);

/** Spotlight targets for the guided tour. TikTok now lives under Settings. */
const NAV_TOUR_IDS: Record<string, string> = {
  '/dashboard/settings': 'nav-integrations',
  '/dashboard/media': 'nav-media',
  '/dashboard/approval-queue': 'nav-approval-queue',
};

// Phone tab bar: the same five jobs. Settings is in the menu (top left).
const mobileTabItems: NavSubItem[] = [
  { label: 'Home', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Review', href: '/dashboard/approval-queue', icon: CheckSquare },
  { label: 'Upload', href: '/dashboard/media', icon: Plus },
  { label: 'Calendar', href: '/dashboard/calendar', icon: CalendarClock, also: ['/dashboard/scheduled'] },
  { label: 'Results', href: '/dashboard/published', icon: BarChart3, also: ['/dashboard/analytics', '/dashboard/intelligence'] },
];

function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [userName, setUserName] = useState('User');
  const [userInitials, setUserInitials] = useState('U');
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  // Defaults to hidden/blank until the real plan is known -- briefly showing
  // Agency nav items or a wrong workspace label to a Free/Pro user (even for
  // one render) is worse than a half-second delay before they appear.
  const [hasAgency, setHasAgency] = useState(false);
  // Same "hide until known" caution as hasAgency -- gates the Creator nav
  // section (Command Center) so it never briefly shows for a Free/Pro/Agency
  // user before the real plan loads.
  const [hasCreator, setHasCreator] = useState(false);
  const [workspaceLabel, setWorkspaceLabel] = useState('');
  // Drives the lock badge on the "Oyinca Intelligence" nav item (see
  // LOCKED_NAV_HREFS). Defaults to locked, same "hide until known" caution
  // as hasAgency above -- never briefly show an unlocked item to a Free user.
  const { isDark: isDarkMode, toggleTheme } = useTheme();
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  // Gates rendering of the actual dashboard shell until the auth check has
  // resolved — without this, an unauthenticated visitor briefly sees the
  // full protected layout flash on screen before the redirect kicks in.
  const [isAuthChecked, setIsAuthChecked] = useState(false);
  const { bootstrap, bootstrapLoading } = useDashboardData();
  // Oyinca's entrance plays once per tab, on the way in after signing in.
  const [showEntrance, setShowEntrance] = useState(false);
  const endEntrance = useCallback(() => setShowEntrance(false), []);

  // Next prefetches visible links in production. These intent handlers also
  // cover links inside the mobile drawer and bottom bar before a tap commits
  // the navigation, while keeping the initial dashboard request budget small.
  const prefetchRoute = useCallback((href: string) => {
    if (href !== pathname) router.prefetch(href);
  }, [pathname, router]);

  useEffect(() => {
    // Auth guard — getCurrentUser() already treats a missing or expired
    // token as "not logged in" and clears it, so a single check covers both.
    const user = getCurrentUser();
    if (!user) {
      router.replace('/login');
      return;
    }

    setUserName(user.name);
    setUserInitials(user.name.slice(0, 2).toUpperCase());
    // Same render as the auth flip, so the dashboard never flashes first.
    setShowEntrance(shouldPlayEntrance());
    setIsAuthChecked(true);
  }, [router]);

  // Drives which nav items render (the "Agency" section is Agency-plan only
  // -- see AgencyEntitlementGuard on the backend, which is the real
  // enforcement; this only controls what's shown) and the workspace label
  // under the user's name. Failure just leaves both at their Free-like
  // defaults rather than throwing, since a billing hiccup shouldn't take
  // down the whole dashboard shell.
  useEffect(() => {
    if (!bootstrap) return;
    const b = bootstrap.billing;
    setHasAgency(b.entitlements.clientManagement === true);
    setHasCreator(b.entitlements.tier === 'CREATOR');
    setWorkspaceLabel(`${b.plan.charAt(0)}${b.plan.slice(1).toLowerCase()} workspace`);
  }, [bootstrap]);

  const reviewCount = bootstrap?.stats.needsApprovalCount ?? 0;
  const sectionTabs = SECTION_TABS.find((group) => group.tabs.some((tab) => tab.href === pathname));

  const visibleNavSections = navSections.filter((section) => {
    if (section.title === 'Agency') return hasAgency;
    if (section.title === 'Creator') return hasCreator;
    return true;
  });

  // Every dashboard <Link> in the mobile nav drawer closes the drawer on
  // click, but this layout never remounts between routes, so any
  // navigation that bypasses that click handler (browser back/forward, a
  // programmatic router.push from elsewhere like the onboarding tour) can
  // leave isMobileOpen stuck true. That strands the drawer's full-viewport
  // `fixed inset-0` backdrop (below) mounted on top of the new page,
  // silently swallowing all touch/scroll input on it -- reported as "can't
  // scroll up" on the Integrations page, but really any page reached that
  // way. Force-closing on every route change guarantees it can never
  // outlive the page it was opened on.
  useEffect(() => {
    setIsMobileOpen(false);
  }, [pathname]);

  // Powers the floating header's shrink-on-scroll transition -- same
  // "island" behavior as the landing page's Nav.tsx.
  useEffect(() => {
    setIsSidebarCollapsed(window.localStorage.getItem('oyinca_sidebar_collapsed') === 'true');
  }, []);

  const toggleSidebar = () => {
    setIsSidebarCollapsed((collapsed) => {
      const next = !collapsed;
      window.localStorage.setItem('oyinca_sidebar_collapsed', String(next));
      return next;
    });
  };

  // Theme state (read/write + <html> sync) now lives in the shared
  // useTheme hook so the dashboard, landing page, sign in, and sign up all
  // read/write the same 'marketing_os_theme' key and stay in sync.

  const handleLogout = () => {
    logout();
  };

  // Nothing to show yet — either the redirect to /login is about to fire,
  // or we just haven't confirmed the session is valid. Render an empty
  // shell instead of the dashboard so protected content never flashes.
  if (!isAuthChecked) {
    return <div className={`min-h-screen ${isDarkMode ? 'dark' : 'light'}`} style={{ backgroundColor: 'var(--bg-base)' }} />;
  }

  return (
    <EngineEventsProvider>
    <OnboardingProvider>
    <div
      className={`min-h-screen flex flex-col font-sans transition-colors duration-200 ${
        isDarkMode ? 'dark' : 'light'
      }`}
      style={{ backgroundColor: 'var(--bg-base)', color: 'var(--text-primary)' }}
    >
      {showEntrance && <BrandEntrance ready={!bootstrapLoading} onDone={endEntrance} />}
      <ProActivationModal />
      {/* the sculpted sage wall the panels rest on (static image, see scripts/sculpture) */}
      <div className="oy-wall" aria-hidden="true" />

      {/* ── 1. The header is a Dynamic Island ──
          One black pill at the top centre holds the brand, the menu,
          notifications and the theme switch, and morphs open in place the
          moment a real engine event arrives (NotificationIsland). */}
      <NotificationIsland aside={<ClientSwitcher />}>
        {/* lg:hidden matches the sidebar's breakpoint, so exactly one of the
            drawer trigger and the sidebar is always present. */}
        <button
          onClick={() => setIsMobileOpen(true)}
          className="oy-island-btn lg:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>
        <Link href="/dashboard" onPointerEnter={() => prefetchRoute('/dashboard')} onFocus={() => prefetchRoute('/dashboard')} className="oy-island-brand" aria-label="Oyinca home">
          <Monogram className="h-7 w-7" aria-hidden="true" />
          <span translate="no">OYINCA</span>
        </Link>
        <span className="oy-island-spacer" aria-hidden="true" />
        <NotificationsBell />
        <button
          onClick={toggleTheme}
          className="oy-island-btn"
          aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          title={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {isDarkMode ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
        </button>
      </NotificationIsland>

      {/* ── Native Mobile Drawer ── */}
      <AnimatePresence>
        {isMobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileOpen(false)}
              className="fixed inset-0 z-40 lg:hidden"
              style={{ backgroundColor: 'rgba(10, 11, 20, 0.6)', backdropFilter: 'blur(4px)' }}
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 26, stiffness: 320 }}
              className="fixed top-0 left-0 bottom-0 w-[17rem] max-w-[85vw] z-50 p-5 flex flex-col justify-between border-r lg:hidden overflow-y-auto"
              style={{ backgroundColor: 'var(--glass-bg)', borderColor: 'var(--glass-border)' }}
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
            >
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <Logo variant="full" className="h-7" />
                  <button
                    onClick={() => setIsMobileOpen(false)}
                    className="btn-icon-glass h-9 w-9 flex items-center justify-center touch-target"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <nav className="space-y-4">
                  {visibleNavSections.map((section, sIdx) => (
                    <div key={sIdx} className="space-y-0.5">
                      {section.title && (
                        <p className="text-overline px-3 py-1">
                          {section.title}
                        </p>
                      )}
                      {section.items.map((item) => {
                        const isActive = isNavActive(item, pathname);
                        const Icon = item.icon;
                        const count = item.href === '/dashboard/approval-queue' ? reviewCount : 0;
                        return (
                          <Link
                            key={item.label}
                            href={item.href}
                            data-tour={NAV_TOUR_IDS[item.href]}
                            onClick={() => setIsMobileOpen(false)}
                            onPointerEnter={() => prefetchRoute(item.href)}
                            onFocus={() => prefetchRoute(item.href)}
                            onTouchStart={() => prefetchRoute(item.href)}
                            className="flex items-center justify-between px-3 py-2.5 rounded-[var(--radius-md)] text-body-sm font-semibold transition-all duration-200 touch-target"
                            style={{
                              backgroundColor: isActive ? 'var(--accent-secondary-subtle)' : 'transparent',
                              color: isActive ? 'var(--accent-secondary)' : 'var(--text-secondary)',
                            }}
                          >
                            <span className="flex items-center space-x-3">
                              <Icon className="h-4 w-4" style={{ color: isActive ? 'var(--accent-secondary)' : 'var(--text-muted)' }} />
                              <span>{item.label}</span>
                            </span>
                            {count > 0 && <span className="oy-nav-count" aria-label={`${count} to review`}>{count}</span>}
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </nav>
              </div>

              <div className="space-y-4">
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center justify-center space-x-2 px-3 py-2 rounded-[var(--radius-md)] text-xs font-bold border"
                  style={{ color: 'var(--accent-error)', backgroundColor: 'var(--accent-error-subtle)', borderColor: 'var(--accent-error)' }}
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign out</span>
                </button>
                <BrandAttribution />
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ── 2. The 3-Column SaaS Grid Container ── */}
      {/* Bottom padding clears the fixed mobile tab bar (4rem + safe-area).
          Previously pb-4/pb-6 meant the last ~48px of every page sat behind
          it and could not be scrolled into view. Reset to a normal gap at lg
          where the bar is gone and the sidebar takes over. */}
      <a href="#dashboard-main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-[var(--radius-md)] focus:px-4 focus:py-2.5 focus:text-body-sm focus:font-semibold" style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)' }}>
        Skip to content
      </a>
      <div
        className="relative z-[1] flex-1 w-full max-w-[1600px] mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-8"
      >
        <div className="flex gap-6">

          {/* Column 1: Left Sidebar Navigation */}
          <aside className={`hidden lg:block shrink-0 transition-[width] duration-200 ${isSidebarCollapsed ? 'w-20' : 'w-64'}`}>
            <div className={`exec-card sticky top-20 space-y-6 ${isSidebarCollapsed ? 'p-3' : 'p-5'}`}>

              <button
                type="button"
                onClick={toggleSidebar}
                className="btn-ghost touch-target w-full gap-2 px-2 text-body-sm"
                aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {isSidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
                {!isSidebarCollapsed && <span>Collapse</span>}
              </button>

              {/* Profile Card */}
              <div className={`surface-tile flex items-center ${isSidebarCollapsed ? 'p-2 justify-center' : 'p-3.5 space-x-3'}`}>
                <div className="h-9 w-9 shrink-0 rounded-[var(--radius-md)] flex items-center justify-center font-bold text-xs" style={{ background: 'var(--gradient-primary-cta)', color: 'var(--text-on-accent)' }}>
                  {userInitials}
                </div>
                <div className={`min-w-0 flex-1 ${isSidebarCollapsed ? 'hidden' : ''}`}>
                  <p className="text-body-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>{userName}</p>
                  {workspaceLabel && (
                    <p className="text-caption truncate" style={{ color: 'var(--text-muted)' }}>{workspaceLabel}</p>
                  )}
                </div>
              </div>

              {/* Navigation Links */}
              <nav className="space-y-4">
                {visibleNavSections.map((section, sIdx) => (
                  <div key={sIdx} className="space-y-1">
                    {section.title && (
                      <p className={`text-caption font-semibold px-3 pb-1 pt-2 ${isSidebarCollapsed ? 'sr-only' : ''}`} style={{ color: 'var(--text-muted)' }}>
                        {section.title}
                      </p>
                    )}
                    {section.items.map((item) => {
                      const isActive = isNavActive(item, pathname);
                      const Icon = item.icon;
                      const count = item.href === '/dashboard/approval-queue' ? reviewCount : 0;
                      return (
                        <Link
                          key={item.label}
                          href={item.href}
                          data-tour={NAV_TOUR_IDS[item.href]}
                          className={`relative flex items-center px-3 py-2.5 rounded-[var(--radius-md)] text-body-sm font-semibold transition-colors duration-200 ${isSidebarCollapsed ? 'justify-center' : 'justify-between'}`}
                          title={isSidebarCollapsed ? item.label : undefined}
                          style={{
                            backgroundColor: 'transparent',
                            color: isActive ? 'var(--accent-secondary)' : 'var(--text-secondary)',
                          }}
                          onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.backgroundColor = 'var(--hover-surface)'; }}
                          onPointerEnter={() => prefetchRoute(item.href)}
                          onFocus={() => prefetchRoute(item.href)}
                          onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.backgroundColor = 'transparent'; }}
                        >
                          {/* the active pill slides between items, keeping your place in the nav */}
                          {isActive && (
                            <motion.span
                              layoutId="oy-nav-active"
                              aria-hidden="true"
                              className="absolute inset-0 rounded-[var(--radius-md)]"
                              style={{ backgroundColor: 'var(--accent-secondary-subtle)' }}
                              transition={spring.snappy}
                            />
                          )}
                          <span className={`relative flex items-center min-w-0 ${isSidebarCollapsed ? '' : 'space-x-2.5'}`}>
                            <Icon className="h-4 w-4 flex-shrink-0" style={{ color: isActive ? 'var(--accent-secondary)' : 'var(--text-muted)' }} />
                            <span className={`truncate tracking-tight ${isSidebarCollapsed ? 'sr-only' : ''}`}>{item.label}</span>
                          </span>
                          {count > 0 && !isSidebarCollapsed && <span className="oy-nav-count relative" aria-label={`${count} to review`}>{count}</span>}
                        </Link>
                      );
                    })}
                  </div>
                ))}
              </nav>

              <div className="pt-3 border-t flex items-center justify-between" style={{ borderColor: 'var(--card-border)' }}>
                <button
                  onClick={handleLogout}
                  className={`min-h-10 px-3 rounded-[var(--radius-sm)] text-xs font-bold flex items-center transition ${isSidebarCollapsed ? 'justify-center w-full' : 'space-x-1.5'}`}
                  title={isSidebarCollapsed ? 'Sign out' : undefined}
                  style={{ color: 'var(--accent-error)' }}
                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'var(--accent-error-subtle)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className={isSidebarCollapsed ? 'sr-only' : ''}>Sign out</span>
                </button>
              </div>

              {/* Company (not product) attribution -- subtle by design, see
                  components/BrandAttribution.tsx's doc comment. */}
              {!isSidebarCollapsed && <BrandAttribution />}
            </div>
          </aside>

          {/* Column 2 & 3 Workspace Content */}
          <main id="dashboard-main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
            <PlanSelectionNotice dashboard />
            {/* each route settles in place (opacity + 6px); no exit wait, so navigation stays instant */}
            <motion.div key={pathname} initial={routeEnter.initial} animate={routeEnter.animate}>
              {sectionTabs && <SectionTabs tabs={sectionTabs.tabs} label={sectionTabs.label} pathname={pathname} />}
              {children}
            </motion.div>
          </main>

        </div>
      </div>

      <KayoReaction />
      <KayoHelp />

      {/* Mobile Bottom Bar — Streamlined Navigation with Center Upload Button */}
      {/* lg:hidden to match the sidebar breakpoint (see the drawer trigger
          above). paddingBottom carries the iOS home-indicator inset so the
          tab row never sits underneath it. */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 border-t px-2 sm:px-4 flex items-center justify-around z-30"
        style={{
          height: 'calc(4rem + env(safe-area-inset-bottom))',
          paddingBottom: 'env(safe-area-inset-bottom)',
          backgroundColor: 'var(--surface-panel)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--elevation-2)',
        }}
      >
        {mobileTabItems.map((tab) => {
          const isActive = isNavActive(tab, pathname);
          const Icon = tab.icon;
          return (
            <Link
              key={tab.label}
              href={tab.href}
              aria-current={isActive ? 'page' : undefined}
              className="flex flex-col items-center justify-center gap-1 w-14 h-12 rounded-[var(--radius-sm)] transition-all duration-200 touch-target"
              style={{ color: isActive ? 'var(--accent-secondary)' : 'var(--text-muted)' }}
              onPointerEnter={() => prefetchRoute(tab.href)}
              onFocus={() => prefetchRoute(tab.href)}
              onTouchStart={() => prefetchRoute(tab.href)}
            >
              <Icon className="h-[18px] w-[18px]" />
              {/* 9px was effectively unreadable; 10px with normal tracking
                  still fits five tabs at 320px. */}
              <span className="text-[11px] leading-none font-semibold">{tab.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
    </OnboardingProvider>
    </EngineEventsProvider>
  );
}

export default function DashboardShellLayout({ children }: { children: React.ReactNode }) {
  return (
    // reducedMotion="user": every Framer Motion animation in the product
    // follows the visitor's prefers-reduced-motion setting.
    <MotionConfig reducedMotion="user">
      <DashboardDataProvider>
        <DashboardShell>{children}</DashboardShell>
      </DashboardDataProvider>
    </MotionConfig>
  );
}
