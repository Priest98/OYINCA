"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BarChart3, Brain, ChevronRight, CreditCard, HelpCircle, LogOut, Moon, Shield, Video, Zap } from 'lucide-react';
import { API_BASE, brandFetch, getBrandId, getCurrentUser, logout } from '@/lib/api';
import { useDashboardData } from '@/lib/DashboardDataContext';
import { useTheme } from '@/lib/useTheme';
import { openKayo } from '@/lib/kayo';
import { isNativeApp, startNativeTikTokConnect } from '@/lib/native';
import { TopBar, useNotice } from '@/components/mobile/parts';

/** Profile: who you are, your plan and connection at a glance, then settings rows. */
export default function MobileProfile() {
  const router = useRouter();
  const { bootstrap, billing, refreshBootstrap } = useDashboardData();
  const { isDark, toggleTheme } = useTheme();
  const [user, setUser] = useState<{ name?: string; email?: string } | null>(null);
  const [engineBusy, setEngineBusy] = useState(false);
  const { show, node } = useNotice();
  useEffect(() => { setUser(getCurrentUser()); }, []);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('success') === 'true') show(`TikTok connected${p.get('account') ? ` (${p.get('account')})` : ''}.`, 'ok');
    else if (p.get('error')) show(p.get('error') as string, 'err');
    if (p.toString()) window.history.replaceState(null, '', '/app/profile');
  }, [show]);

  const tiktok = bootstrap?.accounts.socialAccounts.find((a) => a.platform === 'TIKTOK');
  const autopilotOn = bootstrap?.engine.state === 'ACTIVE';
  const plan = billing?.entitlements.displayName || bootstrap?.billing.entitlements.displayName || '–';
  const postsUsed = billing?.usage.posts.used;

  const connect = async () => {
    try {
      if (isNativeApp()) await startNativeTikTokConnect(getBrandId());
      else window.location.href = `${API_BASE}/oauth/tiktok/connect?brandId=${encodeURIComponent(getBrandId())}`;
    } catch (e) { show(e instanceof Error ? e.message : 'Could not start the TikTok connection. Please try again.', 'err'); }
  };

  const toggleAutopilot = async () => {
    if (engineBusy || !bootstrap) return;
    setEngineBusy(true);
    try { await brandFetch('/engine/state', { method: 'PATCH', body: JSON.stringify({ state: autopilotOn ? 'PAUSED' : 'ACTIVE' }) }); await refreshBootstrap(); show(autopilotOn ? 'Oyinca is paused. Nothing will be posted.' : 'Oyinca is running again.', 'ok'); }
    catch (e) { show(e instanceof Error && e.message ? e.message : 'Couldn’t change this. Try again.', 'err'); }
    finally { setEngineBusy(false); }
  };

  const signOut = async () => { await logout().catch(() => {}); router.replace('/app/welcome'); };
  const initial = (user?.name || user?.email || 'O').trim().charAt(0).toUpperCase();

  return (
    <main className="m-screen">
      <TopBar title="Profile" />
      <section className="m-hero mt-3 m-fadein" style={{ padding: 22 }}>
        <div className="flex items-center gap-4">
          <span className="m-avatar" style={{ width: 64, height: 64, fontSize: 24, boxShadow: '0 0 0 3px var(--m-forest), 0 0 0 5px var(--m-terra)' }}>{initial}</span>
          <div className="min-w-0">
            <div className="truncate text-[20px] font-bold">{user?.name || 'Your account'}</div>
            <div className="truncate text-[14px]" style={{ color: 'var(--m-on-dark-2)' }}>{user?.email}</div>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-3 gap-2">
          {[['Plan', plan], ['Posts this month', postsUsed == null ? '–' : String(postsUsed)], ['TikTok', tiktok ? (tiktok.needsReauth ? 'Reconnect' : 'Connected') : 'Not yet']].map(([l, v]) => (
            <div key={l} className="rounded-[20px] px-3 py-3" style={{ background: 'rgba(245,241,234,.1)' }}>
              <div className="text-[12px]" style={{ color: 'var(--m-on-dark-2)' }}>{l}</div>
              <div className="mt-1 truncate text-[16px] font-bold m-num">{v}</div>
            </div>
          ))}
        </div>
      </section>
      {node}

      <section className="m-section" aria-label="Accounts">
        <h2 className="m-label mb-3 ml-1">Accounts</h2>
        <div className="m-group">
          {tiktok && !tiktok.needsReauth ? (
            <div className="m-setting"><span className="m-set-ic"><Video className="h-5 w-5" aria-hidden /></span>TikTok<span className="m-set-val">{tiktok.handle}</span></div>
          ) : (
            <button type="button" className="m-setting" onClick={() => void connect()}><span className="m-set-ic"><Video className="h-5 w-5" aria-hidden /></span>{tiktok ? 'Reconnect TikTok' : 'Connect TikTok'}<span className="m-set-val"><ChevronRight className="h-5 w-5" aria-hidden /></span></button>
          )}
          <div className="m-setting">
            <span className="m-set-ic"><Zap className="h-5 w-5" aria-hidden /></span>
            <span><span className="block">Oyinca is {autopilotOn ? 'running' : 'paused'}</span><span className="block text-[13px] font-normal" style={{ color: 'var(--m-muted)' }}>{autopilotOn ? 'Preparing and posting on schedule' : 'Nothing will be posted'}</span></span>
            <button type="button" role="switch" aria-checked={!!autopilotOn} aria-label="Oyinca running" className="m-toggle ml-auto" onClick={() => void toggleAutopilot()} disabled={engineBusy || !bootstrap} />
          </div>
        </div>
      </section>

      <section className="m-section" aria-label="Settings">
        <h2 className="m-label mb-3 ml-1">Settings</h2>
        <div className="m-group">
          {[
            ['/app/insights', BarChart3, 'Insights', ''],
            ['/dashboard/engine', Zap, 'Autopilot and schedule', ''],
            ['/dashboard/settings?tab=brain', Brain, 'Business Brain', ''],
            ['/dashboard/settings?tab=billing', CreditCard, 'Plan and billing', plan],
          ].map(([href, Icon, label, val]) => {
            const I = Icon as typeof Zap;
            return <Link key={href as string} href={href as string} className="m-setting"><span className="m-set-ic"><I className="h-5 w-5" aria-hidden /></span>{label as string}<span className="m-set-val">{val as string}<ChevronRight className="h-5 w-5" aria-hidden /></span></Link>;
          })}
          <div className="m-setting"><span className="m-set-ic"><Moon className="h-5 w-5" aria-hidden /></span>Dark mode<button type="button" role="switch" aria-checked={isDark} aria-label="Dark mode" className="m-toggle ml-auto" onClick={toggleTheme} /></div>
        </div>
      </section>

      <section className="m-section" aria-label="Help">
        <div className="m-group">
          <button type="button" className="m-setting" onClick={() => openKayo({ from: 'app-profile' })}><span className="m-set-ic"><HelpCircle className="h-5 w-5" aria-hidden /></span>Help from Kayo<span className="m-set-val"><ChevronRight className="h-5 w-5" aria-hidden /></span></button>
          <Link href="/privacy" className="m-setting"><span className="m-set-ic"><Shield className="h-5 w-5" aria-hidden /></span>Privacy policy<span className="m-set-val"><ChevronRight className="h-5 w-5" aria-hidden /></span></Link>
          <button type="button" className="m-setting" onClick={() => void signOut()} style={{ color: '#B42318' }}><span className="m-set-ic"><LogOut className="h-5 w-5" aria-hidden /></span>Sign out</button>
        </div>
      </section>
    </main>
  );
}
