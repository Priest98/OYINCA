"use client";
import { isNativeApp, startNativeTikTokConnect } from '@/lib/native';
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { InstagramLogo, TikTokLogo } from '@/components/icons/platform-logos';
import SectionHeader from '@/components/ui/SectionHeader';
import {
  AlertTriangle,
  CheckCircle2,
  MoreVertical,
  RefreshCw,
  LogOut,
  Info,
  X,
  Users,
  UserPlus,
  Heart,
  Video,
  PlayCircle,
} from 'lucide-react';
import { API_BASE, apiFetch, getBrandId, isAuthenticated } from '@/lib/api';
import { capture } from '@/lib/posthog';
import { SETUP_RETURN_KEY, accountNeedsReconnect } from '@/lib/setup-flow';
import PageStatus from '@/components/ui/PageStatus';
import { INSTAGRAM_ENABLED } from '@/lib/featureFlags';
import StatCard from '@/components/ui/StatCard';
import EmptyState from '@/components/ui/EmptyState';
import { SkeletonListRows } from '@/components/ui/Skeleton';
import Modal from '@/components/ui/Modal';

interface TikTokStats {
  followerCount: number | null;
  followingCount: number | null;
  likesCount: number | null;
  videoCount: number | null;
  fetchedAt: string;
}

interface TikTokVideo {
  id: string;
  title: string;
  coverImageUrl: string | null;
  shareUrl: string | null;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  shareCount: number;
  createTime: string | null;
}

interface ConnectedAccount {
  id: string;
  platform: string;
  platformAccountId: string;
  handle: string;
  accountType: string;
  status: 'CONNECTED' | 'EXPIRED' | 'DISCONNECTED';
  health?: string;
  needsReauth?: boolean;
  tokenExpiresAt?: string;
  createdAt: string;
  readiness?: {
    connected: boolean;
    configured: boolean;
    authorized: boolean;
    tested: boolean;
    productionApproved: boolean;
    ready: boolean;
  };
  // Only populated for TikTok accounts (user.info.stats scope). Null until
  // a stats fetch has completed at least once (connect time or the details
  // modal's on-demand refresh).
  stats?: TikTokStats | null;
  capabilities?: {
    canUploadDraft: boolean;
    canDirectPost: boolean;
    requiresTikTokCompletion: boolean;
  } | null;
}

export default function ConnectedAccountsPage() {
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Local Storage Persistent Fallbacks
  const [localInstagram, setLocalInstagram] = useState<{ handle: string } | null>(null);
  const [localTikTok, setLocalTikTok] = useState<{ handle: string } | null>(null);

  // Context Menu / Options State
  const [activeMenu, setActiveMenu] = useState<'instagram' | 'tiktok' | null>(null);

  // View Details Modal State
  const [detailsModal, setDetailsModal] = useState<{
    title: string;
    handle: string;
    status: string;
    type: string;
    lastSynced: string;
    // Set only when viewing a TikTok account, so the modal knows to fetch
    // and render the stats/recent-videos panels (user.info.stats + video.list).
    accountId?: string;
    stats?: TikTokStats | null;
  } | null>(null);

  // Recent-videos panel state, lazily fetched when the TikTok details modal
  // opens rather than on every page load -- this is a review/inspection
  // view, not something shown on the main integrations grid.
  const [tiktokVideos, setTiktokVideos] = useState<TikTokVideo[]>([]);
  const [videosLoading, setVideosLoading] = useState(false);
  const [videosError, setVideosError] = useState<string | null>(null);

  const loadTikTokVideos = async (accountId: string) => {
    setVideosLoading(true);
    setVideosError(null);
    setTiktokVideos([]);
    try {
      const data = await apiFetch<{ videos?: TikTokVideo[] }>(`/oauth/tiktok/${accountId}/videos`);
      setTiktokVideos(data.videos || []);
    } catch (err) {
      setVideosError(err instanceof Error ? err.message : 'Recent videos couldn’t load.');
    } finally {
      setVideosLoading(false);
    }
  };

  const loadLocalConnections = () => {
    if (typeof window !== 'undefined') {
      try {
        const ig = localStorage.getItem('amai_connected_instagram');
        if (ig) setLocalInstagram(JSON.parse(ig));

        const tt = localStorage.getItem('amai_connected_tiktok');
        if (tt) setLocalTikTok(JSON.parse(tt));
      } catch (e) {
        console.error('Failed to load local connections', e);
      }
    }
  };

  const fetchAccounts = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      // Passes the ClientSwitcher's currently-active client explicitly --
      // without it the backend falls back to the JWT's fixed brandId
      // (organization.brands[0]), which is right for Free/Pro but would
      // silently always show client #1's accounts for an Agency user who's
      // switched to a different client. The backend re-verifies this
      // brandId against real membership (assertBrandAccess in
      // oauth.controller.ts) rather than trusting it outright.
      const data = await apiFetch<{ socialAccounts?: ConnectedAccount[] }>(`/oauth/accounts?brandId=${encodeURIComponent(getBrandId())}`);
      setAccounts(data.socialAccounts || []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLocalConnections();
    fetchAccounts();

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const success = params.get('success');
      const error = params.get('error');
      const platform = params.get('platform');
      const account = params.get('account');

      // Started from first-run setup: hand the user straight back to it with the outcome.
      let fromSetup = false;
      try { fromSetup = sessionStorage.getItem(SETUP_RETURN_KEY) === '1'; } catch { /* storage blocked: stay here */ }
      if (fromSetup && (success || error)) {
        try { sessionStorage.removeItem(SETUP_RETURN_KEY); } catch { /* ignore */ }
        if (success) capture('account_connected', { platform: (platform || '').toLowerCase(), from: 'setup' });
        // A fixed code, never the URL's own text: setup maps it to its own words.
        window.location.replace(success ? '/welcome?connected=1' : `/welcome?connect_error=${error === 'access_denied' ? 'denied' : 'failed'}`);
        return;
      }

      if (success && platform) {
        const handleName = account ? (account.startsWith('@') ? account : `@${account}`) : '@creator';

        if (platform.toLowerCase().includes('instagram')) {
          const igData = { handle: handleName, connectedAt: new Date().toISOString() };
          localStorage.setItem('amai_connected_instagram', JSON.stringify(igData));
          setLocalInstagram(igData);
        } else if (platform.toLowerCase().includes('tiktok')) {
          const ttData = { handle: handleName, connectedAt: new Date().toISOString() };
          localStorage.setItem('amai_connected_tiktok', JSON.stringify(ttData));
          setLocalTikTok(ttData);
        }

        capture('account_connected', { platform: platform.toLowerCase() });
        setMessage({
          text: platform.toLowerCase().includes('tiktok')
            ? 'TikTok connected.'
            : `${platform} connected${account ? ` (${account})` : ''}.`,
          type: 'success',
        });
        window.history.replaceState({}, document.title, window.location.pathname);
      } else if (error) {
        setMessage({
          // The raw provider error code (e.g. access_denied) isn't shown: it means nothing to a customer.
          text: `Couldn't connect ${platform?.toLowerCase().includes('tiktok') ? 'TikTok' : platform || 'that account'}. Try again, and allow access when TikTok asks.`,
          type: 'error',
        });
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }
  }, []);

  const handleConnect = (platform: 'instagram' | 'tiktok') => {
    // Security audit fix (3.5): this is a full browser navigation, not a
    // fetch() -- previously couldn't carry an Authorization header, so the
    // token traveled as a `?token=` query param instead. With the session
    // now in an httpOnly cookie, the browser attaches it automatically to
    // this same-origin navigation. brandId alone is still not trusted by
    // the backend; it's just which brand to request -- the connect
    // endpoint re-verifies membership server-side regardless.
    const brandId = getBrandId();
    if (!isAuthenticated()) { window.location.href = '/login'; return; }
    if (platform === 'tiktok' && isNativeApp()) {
      // In the app, TikTok's consent page opens in the phone's browser and returns via oyinca://.
      startNativeTikTokConnect(brandId).catch((e: unknown) => setMessage({ text: e instanceof Error ? e.message : 'Could not start the TikTok connection. Please try again.', type: 'error' }));
      return;
    }
    window.location.href = `${API_BASE}/oauth/${platform}/connect?brandId=${encodeURIComponent(brandId)}`;
  };

  /**
   * Optimistic: the card flips to "not connected" the instant this is
   * clicked, not after the DELETE round-trip resolves. Snapshot both the
   * account list and the local-storage fallback state so a genuine failure
   * (network error, or the 401-swallowing bug this used to have -- see the
   * apiFetch note below) can restore exactly what was showing before,
   * instead of leaving the UI claiming "disconnected" for an account still
   * very much connected server-side.
   */
  const handleDisconnectAccount = async (platformKey: 'instagram' | 'tiktok', accountId?: string) => {
    setActiveMenu(null);
    const accountsSnapshot = accounts;
    const localSnapshot = platformKey === 'instagram' ? localInstagram : localTikTok;

    setAccounts((prev) => prev.filter((a) => a.id !== accountId));
    if (platformKey === 'instagram') {
      localStorage.removeItem('amai_connected_instagram');
      setLocalInstagram(null);
    } else {
      localStorage.removeItem('amai_connected_tiktok');
      setLocalTikTok(null);
    }

    try {
      // apiFetch attaches the auth token and throws on any non-2xx response
      // (401, 404, etc.) instead of silently swallowing it. The previous
      // raw fetch() sent no Authorization header at all, so the backend's
      // JwtAuthGuard rejected every disconnect with a 401 that was never
      // even read -- the DB row was never deleted, and the account
      // reappeared as "connected" the moment fetchAccounts() ran below.
      if (accountId) {
        await apiFetch(`/oauth/accounts/${accountId}?brandId=${encodeURIComponent(getBrandId())}`, { method: 'DELETE' });
      }
      setMessage({ text: 'Account disconnected.', type: 'success' });
      await fetchAccounts();
    } catch (err) {
      setAccounts(accountsSnapshot);
      if (platformKey === 'instagram') {
        if (localSnapshot) { localStorage.setItem('amai_connected_instagram', JSON.stringify(localSnapshot)); }
        setLocalInstagram(localSnapshot);
      } else {
        if (localSnapshot) { localStorage.setItem('amai_connected_tiktok', JSON.stringify(localSnapshot)); }
        setLocalTikTok(localSnapshot);
      }
      const message = err instanceof Error ? err.message : 'Couldn’t disconnect the account. Try again.';
      setMessage({ text: message, type: 'error' });
    }
  };

  const instagramAccounts = accounts.filter(a => a.platform?.toUpperCase() === 'INSTAGRAM');
  const tiktokAccounts = accounts.filter(a => a.platform?.toUpperCase() === 'TIKTOK');

  const isInstagramConnected = instagramAccounts.length > 0;
  const instagramHandle = instagramAccounts[0]?.handle || localInstagram?.handle || '@creator';

  const isTikTokConnected = tiktokAccounts.length > 0;
  // Shown as a visible button (not only inside Manage) so "Reconnect" from Kayo or a warning is one tap away.
  const tiktokNeedsReconnect = accountNeedsReconnect(tiktokAccounts[0]);
  const tiktokHandle = tiktokAccounts[0]?.handle || localTikTok?.handle || '@creator';
  const connectionLabel = (account?: ConnectedAccount) => {
    if (account?.needsReauth || account?.status === 'EXPIRED') return 'Reconnect required';
    if (account?.health === 'EXPIRING_SOON') return 'Reconnect soon';
    if (account?.readiness && !account.readiness.productionApproved) return 'Awaiting TikTok approval';
    if (account?.readiness && !account.readiness.tested) return 'Connected · no posts yet';
    if (account?.readiness?.ready) return 'Ready';
    if (account?.health === 'UNKNOWN') return 'Connected · not checked';
    return 'Connected';
  };

  // Hiding everything related to Instagram for now, including already-
  // connected accounts (see lib/featureFlags.ts) -- a stricter hide than
  // the previous "unless already connected" carve-out. Nothing server-side
  // changes: flipping INSTAGRAM_ENABLED back on needs zero backend work.
  const showInstagramCard = INSTAGRAM_ENABLED;

  if (loading || loadError) {
    return (
      <PageStatus
        title="Accounts"
        subtitle="Connect your TikTok account to let Oyinca schedule and publish for you."
        error={loadError ? 'Couldn’t check your accounts. Your connections are unchanged.' : null}
        onRetry={fetchAccounts}
        retryLabel="Retry connections"
      />
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <SectionHeader
        title="Accounts"
        subtitle={showInstagramCard ? 'Connect an account below.' : 'Connect your TikTok account to let Oyinca schedule and publish for you.'}
      />

      {/* Toast Alert */}
      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="p-4 rounded-[var(--radius-lg)] text-xs font-semibold flex items-center justify-between border"
            style={message.type === 'success'
              ? { backgroundColor: 'var(--accent-success-subtle)', color: 'var(--accent-success)', borderColor: 'var(--accent-success)' }
              : { backgroundColor: 'var(--accent-error-subtle)', color: 'var(--accent-error)', borderColor: 'var(--accent-error)' }}
          >
            <span>{message.text}</span>
            <button onClick={() => setMessage(null)} className="touch-target" style={{ color: 'var(--text-secondary)' }}>
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Core Platform Cards Grid ── */}
      <div className={`grid grid-cols-1 gap-5 ${showInstagramCard ? 'sm:grid-cols-2' : 'max-w-2xl'}`}>

        {/* 1. Instagram Card -- hidden for V1's TikTok-first launch unless
            an account is already connected (see showInstagramCard above) */}
        {showInstagramCard && (
        <motion.div
          className="exec-card card-pad flex flex-col justify-between space-y-6 relative"
        >
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3.5">
                <div className="h-10 w-10 rounded-[var(--radius-md)] border flex items-center justify-center p-2 flex-shrink-0" style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)' }}>
                  <InstagramLogo className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base tracking-tight" style={{ color: 'var(--text-primary)' }}>Instagram</h3>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Reels and posts</p>
                </div>
              </div>

              {isInstagramConnected ? (
                <div className="relative">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu(activeMenu === 'instagram' ? null : 'instagram');
                    }}
                    aria-label="Manage Instagram account"
                    className="min-h-10 px-3 rounded-[var(--radius-md)] border flex items-center gap-2 transition touch-target"
                    style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                  >
                    <MoreVertical className="h-4 w-4" />
                    <span className="text-xs font-semibold">Manage</span>
                  </button>

                  <AnimatePresence>
                    {activeMenu === 'instagram' && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95, y: 5 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 5 }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-11 w-48 rounded-xl border shadow-2xl p-1.5 z-30 text-xs font-semibold space-y-0.5"
                        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--card-border)' }}
                      >
                        <button
                          onClick={() => handleConnect('instagram')}
                          className="w-full text-left px-3 py-2 rounded-lg flex items-center space-x-2 touch-target"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <RefreshCw className="h-3.5 w-3.5 text-[var(--accent-error)]" />
                          <span>Reconnect</span>
                        </button>

                        <button
                          onClick={() => {
                            setActiveMenu(null);
                            setDetailsModal({
                              title: 'Instagram account',
                              handle: instagramHandle,
                              status: connectionLabel(instagramAccounts[0]),
                              type: 'Creator profile',
                              lastSynced: 'Just now',
                            });
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg flex items-center space-x-2 touch-target"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <Info className="h-3.5 w-3.5 text-[var(--accent-warning)]" />
                          <span>View details</span>
                        </button>

                        <button
                          onClick={() => handleDisconnectAccount('instagram', instagramAccounts[0]?.id)}
                          className="w-full text-left px-3 py-2 rounded-lg text-[var(--accent-error)] flex items-center space-x-2 touch-target"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>Disconnect</span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleConnect('instagram')}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-sm btn-gold-cta touch-target"
                >
                  Connect
                </button>
              )}
            </div>

            {isInstagramConnected ? (
              <div className="surface-tile p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center space-x-1.5 font-bold text-[var(--accent-success)]">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{connectionLabel(instagramAccounts[0])}</span>
                  </span>
                  <span className="font-bold truncate max-w-[140px]" style={{ color: 'var(--text-primary)' }}>{instagramHandle}</span>
                </div>
                <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Creator profile</p>
              </div>
            ) : (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Connect your Instagram creator profile to post reels and photos.
              </p>
            )}
          </div>
        </motion.div>
        )}

        {/* 2. TikTok Card */}
        <motion.div
          className="exec-card card-pad flex flex-col justify-between space-y-6 relative"
        >
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3.5">
                <div className="h-10 w-10 rounded-[var(--radius-md)] border flex items-center justify-center p-2 flex-shrink-0" style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)' }}>
                  <TikTokLogo className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base tracking-tight" style={{ color: 'var(--text-primary)' }}>TikTok</h3>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Short videos</p>
                </div>
              </div>

              {isTikTokConnected ? (
                <div className="relative flex items-center gap-2">
                  {tiktokNeedsReconnect && (
                    <button
                      type="button"
                      data-testid="tiktok-reconnect"
                      onClick={() => handleConnect('tiktok')}
                      aria-label="Reconnect TikTok"
                      className="px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-sm btn-gold-cta touch-target whitespace-nowrap"
                    >
                      <span className="sm:hidden">Reconnect</span>
                      <span className="hidden sm:inline">Reconnect TikTok</span>
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenu(activeMenu === 'tiktok' ? null : 'tiktok');
                    }}
                    aria-label="Manage TikTok account"
                    className="min-h-10 px-3 rounded-[var(--radius-md)] border flex items-center gap-2 transition touch-target"
                    style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                  >
                    <MoreVertical className="h-4 w-4" />
                    <span className="text-xs font-semibold">Manage</span>
                  </button>

                  <AnimatePresence>
                    {activeMenu === 'tiktok' && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95, y: 5 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 5 }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-11 w-48 rounded-xl border shadow-2xl p-1.5 z-30 text-xs font-semibold space-y-0.5"
                        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--card-border)' }}
                      >
                        <button
                          onClick={() => handleConnect('tiktok')}
                          className="w-full text-left px-3 py-2 rounded-lg flex items-center space-x-2 touch-target"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <RefreshCw className="h-3.5 w-3.5 text-blue-500" />
                          <span>Reconnect</span>
                        </button>

                        <button
                          onClick={() => {
                            setActiveMenu(null);
                            const account = tiktokAccounts[0];
                            setDetailsModal({
                              title: 'TikTok account',
                              handle: tiktokHandle,
                              status: connectionLabel(tiktokAccounts[0]),
                              type: 'TikTok Creator',
                              lastSynced: 'Just now',
                              accountId: account?.id,
                              stats: account?.stats || null,
                            });
                            if (account?.id) {
                              loadTikTokVideos(account.id);
                            }
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg flex items-center space-x-2 touch-target"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <Info className="h-3.5 w-3.5 text-[var(--accent-warning)]" />
                          <span>View details</span>
                        </button>

                        <button
                          onClick={() => handleDisconnectAccount('tiktok', tiktokAccounts[0]?.id)}
                          className="w-full text-left px-3 py-2 rounded-lg text-[var(--accent-error)] flex items-center space-x-2 touch-target"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>Disconnect</span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleConnect('tiktok')}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-sm btn-gold-cta touch-target"
                >
                  Connect TikTok
                </button>
              )}
            </div>

            {isTikTokConnected ? (
              <div className="surface-tile p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className={`flex items-center space-x-1.5 font-bold ${tiktokNeedsReconnect ? 'text-[var(--accent-warning)]' : 'text-[var(--accent-success)]'}`}>
                    {tiktokNeedsReconnect ? <AlertTriangle className="h-4 w-4" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                    <span>{connectionLabel(tiktokAccounts[0])}</span>
                  </span>
                  <span className="font-bold truncate max-w-[140px]" style={{ color: 'var(--text-primary)' }}>{tiktokHandle}</span>
                </div>
                <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>TikTok creator account</p>
              </div>
            ) : (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Connect TikTok so Oyinca can send the posts you approve.
              </p>
            )}

            <div
              className="flex items-start space-x-2 rounded-lg p-2.5 text-[11px] leading-relaxed"
              style={{ backgroundColor: 'var(--accent-warning-subtle, rgba(245,158,11,0.1))', color: 'var(--text-secondary)' }}
            >
              <Info className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" style={{ color: 'var(--accent-warning)' }} />
              <span>
                <strong style={{ color: 'var(--text-primary)' }}>How posting works.</strong>{' '}
                {tiktokAccounts[0]?.capabilities?.requiresTikTokCompletion !== false
                  ? 'Oyinca sends each approved post to your TikTok inbox. Open the notification in TikTok to finish posting.'
                  : 'Oyinca posts approved videos to TikTok for you.'}
              </span>
            </div>
          </div>
        </motion.div>

      </div>

      {/* Details Modal */}
      {detailsModal && (
        <Modal open onClose={() => setDetailsModal(null)} title={detailsModal.title} maxWidth="448px">
          <div className="space-y-6">

              <div className="space-y-3 text-xs">
                <div className="surface-tile p-3.5 flex justify-between">
                  <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>Account</span>
                  <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{detailsModal.handle}</span>
                </div>

                <div className="surface-tile p-3.5 flex justify-between">
                  <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>Type</span>
                  <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{detailsModal.type}</span>
                </div>

                <div className="surface-tile p-3.5 flex justify-between">
                  <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>Connection</span>
                  {/^Reconnect/.test(detailsModal.status)
                    ? <span className="font-bold text-[var(--accent-warning)]">{detailsModal.status}</span>
                    : <span className="font-bold text-[var(--accent-success)]">{detailsModal.status} ✓</span>}
                </div>

                <div className="surface-tile p-3.5 flex justify-between">
                  <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>Last synced</span>
                  <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{detailsModal.lastSynced}</span>
                </div>
              </div>

              {/* TikTok stats + recent videos -- only present when the
                  modal was opened for a TikTok account (accountId set).
                  Backs the user.info.stats and video.list scopes: both are
                  requested in the OAuth consent screen and now genuinely
                  used here, not just declared. */}
              {detailsModal.accountId && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <StatCard
                      icon={<Users className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />}
                      label="Followers"
                      value={String(detailsModal.stats?.followerCount ?? 0)}
                      helperText="TikTok profile"
                    />
                    <StatCard
                      icon={<UserPlus className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />}
                      label="Following"
                      value={String(detailsModal.stats?.followingCount ?? 0)}
                      helperText="TikTok profile"
                    />
                    <StatCard
                      icon={<Heart className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />}
                      label="Total likes"
                      value={String(detailsModal.stats?.likesCount ?? 0)}
                      helperText="Across all videos"
                    />
                    <StatCard
                      icon={<Video className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />}
                      label="Videos"
                      value={String(detailsModal.stats?.videoCount ?? 0)}
                      helperText="Published on TikTok"
                    />
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>Recent videos</h4>
                    {videosLoading ? (
                      <SkeletonListRows count={3} />
                    ) : videosError ? (
                      <p className="text-[11px]" style={{ color: 'var(--accent-error)' }}>{videosError}</p>
                    ) : tiktokVideos.length === 0 ? (
                      <EmptyState
                        icon={<PlayCircle className="h-6 w-6" style={{ color: 'var(--text-secondary)' }} />}
                        title="No videos yet"
                        description="Videos on this TikTok account appear here."
                      />
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {tiktokVideos.map((v) => (
                          <a
                            key={v.id}
                            href={v.shareUrl || undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="surface-tile p-2.5 flex items-center space-x-3 hover:opacity-90 transition"
                          >
                            {v.coverImageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={v.coverImageUrl} alt="" className="h-12 w-9 rounded-md object-cover flex-shrink-0" />
                            ) : (
                              <div className="h-12 w-9 rounded-md flex-shrink-0 flex items-center justify-center" style={{ backgroundColor: 'var(--bg-surface-sunken)' }}>
                                <Video className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-[11px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                {v.title || 'Untitled video'}
                              </p>
                              <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                                {v.viewCount.toLocaleString()} views • {v.likeCount.toLocaleString()} likes
                              </p>
                            </div>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <button
                onClick={() => {
                  setDetailsModal(null);
                  setTiktokVideos([]);
                  setVideosError(null);
                }}
                className="w-full py-3 text-xs font-bold rounded-xl transition touch-target btn-emerald-cta"
              >
                Close
              </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
