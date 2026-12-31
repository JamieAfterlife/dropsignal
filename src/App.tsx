import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { LoginScreen } from './components/LoginScreen';
import { Navigation } from './components/Navigation';
import { OnboardingWizard } from './components/OnboardingWizard';
import { Toast, type ToastMessage } from './components/Toast';
import { DateFormatProvider } from './dateFormat';
import { ReleasesView } from './views/ReleasesView';
import { DiscoverView } from './views/DiscoverView';
import { WatchView } from './views/WatchView';
import { ConcertsView } from './views/ConcertsView';
import { HistoryView } from './views/HistoryView';
import { ManageView } from './views/ManageView';
import type {
  AuthUser,
  FeedPayload,
  FeedRelease,
  FeedVideo,
  ManageChannelsSubTab,
  ManageSectionId,
  RegistrationMode,
  StreamingService,
  TabId,
  ThemeName,
  WatchSubTab,
} from './types';

function readInitialRoute(): { tab: TabId; watchSub: WatchSubTab } {
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param === 'discover') return { tab: 'discover', watchSub: 'videos' };
  if (param === 'videos') return { tab: 'watch', watchSub: 'videos' };
  if (param === 'djsets') return { tab: 'watch', watchSub: 'dj' };
  if (param === 'watch') return { tab: 'watch', watchSub: 'videos' };
  if (param === 'concerts') return { tab: 'concerts', watchSub: 'videos' };
  if (param === 'history') return { tab: 'history', watchSub: 'videos' };
  if (param === 'manage') return { tab: 'manage', watchSub: 'videos' };
  return { tab: 'releases', watchSub: 'videos' };
}

export default function App() {
  const initialRoute = readInitialRoute();
  const [authState, setAuthState] = useState<'loading' | 'unauthenticated' | 'authenticated'>('loading');
  const [needsSetup, setNeedsSetup] = useState(false);
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>('invite');
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [feed, setFeed] = useState<FeedPayload | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>(initialRoute.tab);
  const [watchSubTab, setWatchSubTab] = useState<WatchSubTab>(initialRoute.watchSub);
  const [manageDeepLink, setManageDeepLink] = useState<{
    section: ManageSectionId;
    channelsTab?: ManageChannelsSubTab;
  } | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeName>(
    () => (localStorage.getItem('ds:theme') as ThemeName) || 'green',
  );
  const [syncing, setSyncing] = useState(false);
  const [syncLabel, setSyncLabel] = useState('Syncing…');
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    if (theme === 'green') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = theme;
    localStorage.setItem('ds:theme', theme);
  }, [theme]);

  const handleTabChange = useCallback(
    (tab: TabId) => {
      if (tab === activeTab) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        setActiveTab(tab);
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    },
    [activeTab],
  );

  const showToast = useCallback((text: string, undo?: () => void) => {
    const id = Date.now();
    setToast({ id, text, undo });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 5000);
  }, []);

  const loadFeed = useCallback(async (userIdOverride?: string) => {
    const payload = await api.getFeed();
    setFeed(payload);
    document.title = payload.settings.feed_title || payload.settings.app_name || 'DropSignal';
    const uid = userIdOverride || currentUser?.id;
    const onboardingKey = uid ? `ds:onboarding_done:${uid}` : 'ds:onboarding_done';
    if (
      payload.stats.active_artists === 0 &&
      localStorage.getItem(onboardingKey) !== '1'
    ) {
      setOnboardingOpen(true);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    api
      .authMe()
      .then((res) => {
        setNeedsSetup(res.needsSetup);
        setRegistrationMode(res.registrationMode || 'invite');
        if (res.authenticated && res.user) {
          setCurrentUser(res.user);
          setAuthState('authenticated');
          loadFeed(res.user.id);
        } else {
          setCurrentUser(null);
          setAuthState('unauthenticated');
        }
      })
      .catch(() => setAuthState('unauthenticated'));
  }, [loadFeed]);

  async function handleRate(itemId: string, rating: number, snapshot?: Record<string, unknown>) {
    setFeed((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        releases: prev.releases.map((r) => (r.itemId === itemId ? { ...r, rating } : r)),
        videos: prev.videos.map((v) => (v.itemId === itemId ? { ...v, rating } : v)),
      };
    });
    try {
      if (rating === 0) await api.deleteRating(itemId);
      else await api.rateItem(itemId, rating, snapshot);
    } catch {
      showToast('Failed to save rating');
      loadFeed();
    }
  }

  async function handleHideRelease(release: FeedRelease) {
    setFeed((prev) =>
      prev ? { ...prev, releases: prev.releases.filter((r) => r.id !== release.id) } : prev,
    );
    await api.hideItem('release_id', release.id);
    showToast(`Hidden "${release.title}"`, async () => {
      await api.unhideItem('release_id', release.id);
      loadFeed();
    });
  }

  async function handleHideVideo(video: FeedVideo) {
    setFeed((prev) =>
      prev ? { ...prev, videos: prev.videos.filter((v) => v.id !== video.id) } : prev,
    );
    await api.hideItem('video_rejected', video.id);
    showToast(`Hidden "${video.title}"`, async () => {
      await api.unhideItem('video_rejected', video.id);
      loadFeed();
    });
  }

  /**
   * Loops smoothly through MusicBrainz (60 artists/call) + YouTube RSS (24 channels/call)
   * until the library is synced, streaming results live into the feed after each batch!
   */
  async function handleSyncAll() {
    if (syncing) return;
    setSyncing(true);
    let totalFound = 0;
    let mbRemaining = 0;
    let ytRemaining = 0;
    try {
      // 1. Sweep all stale MusicBrainz artists in batches of 60
      for (let i = 0; i < 30; i++) {
        setSyncLabel(`MusicBrainz (${i + 1})…`);
        const res = await api.triggerSync('musicbrainz');
        totalFound += res.found;
        mbRemaining = res.remaining ?? 0;
        if (res.found > 0) await loadFeed();
        if (!res.remaining || res.remaining === 0 || res.processed === 0) break;
      }

      // 2. Sweep all stale YouTube channels via RSS in batches of 36
      for (let i = 0; i < 30; i++) {
        setSyncLabel(`YouTube (${i + 1})…`);
        const res = await api.triggerSync('youtube');
        totalFound += res.found;
        ytRemaining = res.remaining ?? 0;
        if (res.found > 0) await loadFeed();
        if (!res.remaining || res.remaining === 0 || res.processed === 0) break;
      }

      // 3. Quick Deezer batch for streaming-day drops
      setSyncLabel('Deezer…');
      const dz = await api.triggerSync('deezer');
      totalFound += dz.found;
      await loadFeed();

      const remParts: string[] = [];
      if (mbRemaining > 0) remParts.push(`${mbRemaining} artist${mbRemaining === 1 ? '' : 's'}`);
      if (ytRemaining > 0) remParts.push(`${ytRemaining} channel${ytRemaining === 1 ? '' : 's'}`);

      if (remParts.length > 0) {
        showToast(
          `Sync pass done — ${totalFound} new item${totalFound === 1 ? '' : 's'} added (${remParts.join(', ')} left — click Sync again or let auto-sync finish)`,
        );
      } else {
        showToast(`Full sync complete — ${totalFound} new item${totalFound === 1 ? '' : 's'} added`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sync interrupted');
    } finally {
      setSyncing(false);
      setSyncLabel('Syncing…');
    }
  }

  async function handleMarkSeen() {
    await api.markSeen();
    setFeed((prev) =>
      prev
        ? {
            ...prev,
            releases: prev.releases.map((r) => ({ ...r, isNew: false })),
            videos: prev.videos.map((v) => ({ ...v, isNew: false })),
          }
        : prev,
    );
    showToast('Marked all drops as seen');
  }

  async function handleLogout() {
    await api.logout();
    setFeed(null);
    setCurrentUser(null);
    setOnboardingOpen(false);
    setAuthState('unauthenticated');
  }

  if (authState === 'loading') {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[var(--bg)] text-sm text-[var(--text-muted)]">
        Loading DropSignal…
      </div>
    );
  }

  if (authState === 'unauthenticated') {
    return (
      <LoginScreen
        needsSetup={needsSetup}
        registrationMode={registrationMode}
        onSuccess={(user, wasSetup) => {
          setNeedsSetup(false);
          setCurrentUser(user);
          setAuthState('authenticated');
          if (wasSetup) {
            localStorage.removeItem(`ds:onboarding_done:${user.id}`);
            setOnboardingOpen(true);
          }
          loadFeed(user.id);
        }}
      />
    );
  }

  const isAdmin = currentUser?.role === 'admin';
  const lastSync = feed?.recentSyncs?.[0]?.finished_at || null;

  return (
    <DateFormatProvider format={feed?.settings.date_format || 'DD/MM/YYYY'}>
    <div className="min-h-dvh flex flex-col bg-[var(--bg)] text-[var(--text)] overflow-x-clip">
      <Navigation
        activeTab={activeTab}
        onTabChange={handleTabChange}
        appName={feed?.settings.app_name || 'DropSignal'}
        user={currentUser}
        isAdmin={isAdmin}
        pendingVideos={feed?.stats.pending_videos || 0}
        upcomingConcerts={feed?.stats.upcoming_concerts || 0}
        theme={theme}
        onThemeChange={setTheme}
        syncing={syncing}
        syncLabel={syncLabel}
        onSyncAll={handleSyncAll}
        onLogout={handleLogout}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 pt-4 md:pt-5 pb-28 md:pb-12">
        {!feed ? (
          <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading your releases…</div>
        ) : activeTab === 'releases' ? (
          <ReleasesView
            releases={feed.releases}
            videos={feed.videos}
            today={feed.today}
            feedTitle={feed.settings.feed_title}
            activeArtists={feed.stats.active_artists}
            syncedArtists={feed.stats.synced_artists}
            activeChannels={feed.stats.active_channels}
            syncedChannels={feed.stats.synced_channels}
            lastSyncTime={lastSync}
            syncing={syncing}
            syncLabel={syncLabel}
            isAdmin={isAdmin}
            onSyncAll={handleSyncAll}
            onMarkSeen={handleMarkSeen}
            onRate={handleRate}
            onHideRelease={handleHideRelease}
            onHideVideo={handleHideVideo}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            preferArtMode={Boolean(feed.settings.prefer_art_mode)}
            preferredService={feed.settings.preferred_streaming_service || 'spotify'}
            onChangePreferredService={(service: StreamingService) => {
              const previous = feed.settings.preferred_streaming_service || 'spotify';
              setFeed((prev) =>
                prev
                  ? { ...prev, settings: { ...prev.settings, preferred_streaming_service: service } }
                  : prev,
              );
              void api.updateSettings({ preferred_streaming_service: service }).catch(() => {
                setFeed((prev) =>
                  prev
                    ? { ...prev, settings: { ...prev.settings, preferred_streaming_service: previous } }
                    : prev,
                );
                showToast('Failed to save streaming service preference');
              });
            }}
          />
        ) : activeTab === 'discover' ? (
          <DiscoverView onNotify={(msg) => showToast(msg)} onDataChanged={loadFeed} />
        ) : activeTab === 'watch' ? (
          <WatchView
            subTab={watchSubTab}
            onSubTabChange={setWatchSubTab}
            videos={feed.videos}
            onRate={handleRate}
            onHideVideo={handleHideVideo}
            onOpenManageSets={(channelsTab) => {
              setManageDeepLink({ section: 'channels', channelsTab });
              setActiveTab('manage');
            }}
            isAdmin={isAdmin}
            onDataChanged={loadFeed}
            onNotify={showToast}
          />
        ) : activeTab === 'concerts' ? (
          <ConcertsView
            concertCity={feed.settings.concert_city}
            concertRegion={feed.settings.concert_region}
            concertCountry={feed.settings.concert_country}
            preferArtMode={Boolean(feed.settings.prefer_art_mode)}
            isAdmin={isAdmin}
            onNotify={showToast}
            onDataChanged={loadFeed}
          />
        ) : activeTab === 'history' ? (
          <HistoryView onRateGlobal={handleRate} />
        ) : (
          <ManageView
            currentUser={currentUser}
            isAdmin={isAdmin}
            onUserUpdated={(u) => setCurrentUser(u)}
            theme={theme}
            onThemeChange={setTheme}
            onLogout={handleLogout}
            onDataChanged={loadFeed}
            onNotify={(msg) => showToast(msg)}
            onOpenHistory={() => setActiveTab('history')}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            initialSection={manageDeepLink?.section ?? null}
            initialChannelsTab={manageDeepLink?.channelsTab ?? null}
            onClearDeepLink={() => setManageDeepLink(null)}
          />
        )}
      </main>

      {onboardingOpen && (
        <OnboardingWizard
          activeArtistsCount={feed?.stats.active_artists || 0}
          initialConcertCity={feed?.settings.concert_city || 'Auckland'}
          initialDateFormat={feed?.settings.date_format}
          initialTimezone={feed?.settings.timezone}
          initialListenBrainz={feed?.settings.listenbrainz_username || ''}
          userId={currentUser?.id}
          isAdmin={isAdmin}
          onSyncAll={handleSyncAll}
          onDataChanged={loadFeed}
          onComplete={() => {
            if (currentUser?.id) {
              localStorage.setItem(`ds:onboarding_done:${currentUser.id}`, '1');
            }
            setOnboardingOpen(false);
            setActiveTab('releases');
          }}
          onNotify={(msg) => showToast(msg)}
        />
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
    </DateFormatProvider>
  );
}
