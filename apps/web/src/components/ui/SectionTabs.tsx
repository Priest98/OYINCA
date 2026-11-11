'use client';
import Link from 'next/link';

export interface SectionTab {
  label: string;
  href: string;
}

/**
 * Links between the pages that share one menu item (Results, Calendar,
 * Settings). Rendered once by the dashboard shell above the page, so the
 * pages themselves stay unchanged.
 */
export default function SectionTabs({ tabs, pathname, label }: { tabs: SectionTab[]; pathname: string; label: string }) {
  return (
    <nav aria-label={label} className="mb-5 max-w-full overflow-x-auto">
      <ul className="inline-flex gap-1 rounded-full border p-1" style={{ borderColor: 'var(--border-subtle)', background: 'var(--surface-panel)' }}>
        {tabs.map((tab) => {
          const active = pathname === tab.href;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className="inline-flex min-h-[40px] items-center whitespace-nowrap rounded-full px-4 text-body-sm font-semibold transition-colors"
                style={{
                  background: active ? 'var(--accent-secondary-subtle)' : 'transparent',
                  color: active ? 'var(--accent-secondary)' : 'var(--text-secondary)',
                }}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
