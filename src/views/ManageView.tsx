import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
  Check,
  X,
  RotateCcw,
  Rss,
  Copy,
  Bell,
  History,
  LogOut,
  Users,
  Radio,
  Sliders,
  Shield,
  Sparkles,
  ChevronDown,
} from 'lucide-react';
import { api } from '../api';
import {
  CONCERT_LOCATIONS,
  TIMEZONE_OPTIONS,
  detectBrowserTimezone,
  findConcertLocation,
  timezoneForConcertCity,
} from '../concertLocations';
import { DATE_FORMAT_OPTIONS } from '../dateFormat';
import type { DateFormat, StreamingService } from '../types';
import { STREAMING_SERVICE_OPTIONS } from '../components/ReleaseCard';
import { AdminPanel } from '../components/AdminPanel';
import { ApiKeyHelpTooltip } from '../components/ApiKeyHelpTooltip';
import { BandSetsManageSection } from '../components/BandSetsManageSection';
import { DjSetsManageSection } from '../components/DjSetsManageSection';
import { VideoSourcesManageSection } from '../components/VideoSourcesManageSection';
import { YoutubeChannelPickerModal } from '../components/YoutubeChannelPickerModal';
import type {
  AuthUser,
  ManageChannelsSubTab,
  ManagePayload,
  ManageSectionId,
  SiteSettings,
  ThemeName,
} from '../types';

interface ManageViewProps {
  currentUser?: AuthUser | null;
  isAdmin?: boolean;
  onUserUpdated?: (user: AuthUser) => void;
  theme: ThemeName;
  onThemeChange: (t: ThemeName) => void;
  onLogout: () => void;
  onDataChanged: () => void;
  onNotify: (msg: string) => void;
  onOpenHistory: () => void;
  onOpenOnboarding: () => void;
  initialSection?: ManageSectionId | null;
  initialChannelsTab?: ManageChannelsSubTab | null;
  onClearDeepLink?: () => void;
}

const THEME_OPTIONS: Array<{ id: ThemeName; label: string; swatch: string; desc: string }> = [
  { id: 'green', label: 'Green', swatch: '#2ee66b', desc: 'Luminous emerald' },
  { id: 'red', label: 'Red', swatch: '#fb3f62', desc: 'Crimson studio' },
  { id: 'purple', label: 'Purple', swatch: '#c084fc', desc: 'Electric violet' },
  { id: 'grey', label: 'Grey', swatch: '#f4f4f5', desc: 'Minimal mono' },
];

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

const SECTION_META: Array<{
  id: ManageSectionId;
  title: string;
  subtitle: string;
  icon: typeof RefreshCw;
}> = [
  {
    id: 'sync',
    title: 'Sync, Push & RSS',
    subtitle: 'Auto-sync health, manual batches & feeds',
    icon: RefreshCw,
  },
  {
    id: 'channels',
    title: 'Channels & Reviews',
    subtitle: 'YT channels, video queue, DJ & Band sets',
    icon: Radio,
  },
  {
    id: 'library',
    title: 'Artists & Library',
    subtitle: 'Add artists, YT mapping & aliases',
    icon: Users,
  },
  {
    id: 'preferences',
    title: 'Preferences & Theme',
    subtitle: 'Colors, concert city & ListenBrainz',
    icon: Sliders,
  },
  {
    id: 'account',
    title: 'Account, Hidden & Security',
    subtitle: 'Profile, password, ListenBrainz & API keys',
    icon: Shield,
  },
  {
    id: 'admin',
    title: 'Admin & Users',
    subtitle: 'Invite codes, registration mode & user roles',
    icon: Users,
  },
];

export function ManageView({
  currentUser,
  isAdmin = true,
  onUserUpdated,
  theme,
  onThemeChange,
  onLogout,
  onDataChanged,
  onNotify,
  onOpenHistory,
  onOpenOnboarding,
  initialSection = null,
  initialChannelsTab = null,
  onClearDeepLink,
}: ManageViewProps) {
  const [data, setData] = useState<ManagePayload | null>(null);
  const [loading, setLoading] = useState(true);
  // Desktop always shows a section (default 'sync'); mobile uses null = root drill-down list
  const [desktopSection, setDesktopSection] = useState<ManageSectionId>(initialSection || 'sync');
  const [mobileSection, setMobileSection] = useState<ManageSectionId | null>(initialSection || null);
  const [channelsTab, setChannelsTab] = useState<ManageChannelsSubTab>(
    initialChannelsTab || (isAdmin ? 'sources' : 'dj'),
  );
  const [hiddenOpen, setHiddenOpen] = useState(false);

  const [artistQuery, setArtistQuery] = useState('');
  const [mbResults, setMbResults] = useState<Array<{ id: string; name: string; disambiguation?: string; country?: string; aliases?: string[] }>>([]);
  const [searchingMb, setSearchingMb] = useState(false);
  const [addingMbid, setAddingMbid] = useState<string | null>(null);
  const [watchlistFilter, setWatchlistFilter] = useState('');
  const [ytFilter, setYtFilter] = useState<'all' | 'missing' | 'mapped' | 'no_yt'>('all');
  const [artistLimit, setArtistLimit] = useState(150);
  const [backfillingArtistMbid, setBackfillingArtistMbid] = useState<string | null>(null);
  const [editingAliasMbid, setEditingAliasMbid] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  const [mappingYtArtist, setMappingYtArtist] = useState<{ mbid: string; name: string } | null>(null);
  const [syncingJob, setSyncingJob] = useState<string | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<Partial<SiteSettings>>({});
  const [ytKeyInput, setYtKeyInput] = useState('');
  const [tmKeyInput, setTmKeyInput] = useState('');
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [accountUsername, setAccountUsername] = useState(currentUser?.username || '');
  const [accountDisplayName, setAccountDisplayName] = useState(currentUser?.displayName || '');
  const [savingAccount, setSavingAccount] = useState(false);
  const [rotatingRss, setRotatingRss] = useState(false);
  const [hiddenLoaded, setHiddenLoaded] = useState(false);
  const [loadingHidden, setLoadingHidden] = useState(false);

  useEffect(() => {
    if (currentUser) {
      setAccountUsername(currentUser.username);
      setAccountDisplayName(currentUser.displayName || currentUser.username);
    }
  }, [currentUser]);

  useEffect(() => {
    if (initialSection) {
      setDesktopSection(initialSection);
      setMobileSection(initialSection);
      if (initialChannelsTab) setChannelsTab(initialChannelsTab);
      onClearDeepLink?.();
    }
  }, [initialSection, initialChannelsTab, onClearDeepLink]);

  async function load() {
    const res = await api.getManage();
    setData(res);
    setSettingsDraft(res.settings);
    if (!initialChannelsTab) {
      if ((res.reviewVideos?.length || 0) > 0 && (res.pendingChannels?.length || 0) === 0) {
        setChannelsTab('review');
      }
    }
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectSection(id: ManageSectionId) {
    setDesktopSection(id);
    setMobileSection(id);
  }

  async function handleMbSearch() {
    if (artistQuery.trim().length < 2) return;
    setSearchingMb(true);
    try {
      const res = await api.searchArtists(artistQuery.trim());
      setMbResults(res.artists);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'MusicBrainz search failed');
    } finally {
      setSearchingMb(false);
    }
  }

  async function handleAddArtist(mbid: string, name: string, aliases?: string[]) {
    setAddingMbid(mbid);
    try {
      const res = await api.addArtist(mbid, name, aliases);
      onNotify(`Added ${name} (${res.found} new release${res.found === 1 ? '' : 's'} found)`);
      setMbResults([]);
      setArtistQuery('');
      await load();
      onDataChanged();
      if (isAdmin && !approvedYtNames.has(name.trim().toLowerCase())) {
        setMappingYtArtist({ mbid, name });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add artist');
    } finally {
      setAddingMbid(null);
    }
  }

  async function handleToggleArtist(mbid: string, active: boolean) {
    if (!data) return;
    setData({
      ...data,
      artists: data.artists.map((a) => (a.mbid === mbid ? { ...a, active: active ? 1 : 0 } : a)),
    });
    await api.toggleArtist(mbid, active);
  }

  async function handleFindBandSets(mbid: string, name: string) {
    setBackfillingArtistMbid(mbid);
    try {
      const [videosRes, setsRes] = await Promise.allSettled([
        api.backfillVideos(name),
        api.backfillBandSets(name),
      ]);
      const vFound = videosRes.status === 'fulfilled' ? videosRes.value.found : 0;
      const sFound = setsRes.status === 'fulfilled' ? setsRes.value.found : 0;
      onNotify(
        `Searched ${name} — found ${vFound} music video${vFound === 1 ? '' : 's'} & ${sFound} pro-shot set${sFound === 1 ? '' : 's'}`,
      );
      onDataChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backfill search failed');
    } finally {
      setBackfillingArtistMbid(null);
    }
  }

  async function handleVideoDecision(id: string, decision: 'approve' | 'reject') {
    if (!data) return;
    setData({ ...data, reviewVideos: data.reviewVideos.filter((v) => v.id !== id) });
    await api.decideVideo(id, decision);
    onNotify(decision === 'approve' ? 'Video approved' : 'Video rejected');
    onDataChanged();
  }

  async function handleBulkReject() {
    if (!data || data.reviewVideos.length === 0) return;
    const ids = data.reviewVideos.map((v) => v.id);
    setData({ ...data, reviewVideos: [] });
    await api.bulkRejectVideos(ids);
    onNotify(`Rejected ${ids.length} videos`);
    onDataChanged();
  }

  async function ensureHiddenLoaded() {
    if (hiddenLoaded || loadingHidden) return;
    setLoadingHidden(true);
    try {
      const res = await api.getManageHidden();
      setData((prev) =>
        prev
          ? {
              ...prev,
              hiddenReleases: res.hiddenReleases,
              hiddenVideos: res.hiddenVideos,
              hiddenCount: res.hiddenReleases.length + res.hiddenVideos.length,
            }
          : prev,
      );
      setHiddenLoaded(true);
    } catch {
      onNotify('Failed to load hidden items');
    } finally {
      setLoadingHidden(false);
    }
  }

  async function handleUnhide(kind: 'release_id' | 'video_rejected', id: string) {
    await api.unhideItem(kind, id);
    setData((prev) => {
      if (!prev) return prev;
      const hiddenReleases =
        kind === 'release_id' ? prev.hiddenReleases.filter((r) => r.id !== id) : prev.hiddenReleases;
      const hiddenVideos =
        kind === 'video_rejected' ? prev.hiddenVideos.filter((v) => v.id !== id) : prev.hiddenVideos;
      return {
        ...prev,
        hiddenReleases,
        hiddenVideos,
        hiddenCount: Math.max(0, (prev.hiddenCount ?? hiddenReleases.length + hiddenVideos.length) - 1),
      };
    });
    onNotify('Restored to feed');
    onDataChanged();
  }

  async function handleSync(
    job: 'musicbrainz' | 'deezer' | 'youtube' | 'listenbrainz' | 'concerts' | 'discover_youtube',
  ) {
    setSyncingJob(job);
    try {
      const res = await api.triggerSync(job);
      const remSuffix =
        res.remaining && res.remaining > 0 ? ` · ${res.remaining} left (click again or wait for auto-sync)` : '';
      onNotify(`${res.job}: checked ${res.processed}, found ${res.found} new${remSuffix}`);
      await load();
      onDataChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncingJob(null);
    }
  }

  async function handleSaveSettings() {
    const res = await api.updateSettings(settingsDraft);
    if (
      isAdmin &&
      (settingsDraft.app_name !== undefined || settingsDraft.concerts_feed_url !== undefined)
    ) {
      await api.updateAdminSettings({
        app_name: settingsDraft.app_name,
        concerts_feed_url: settingsDraft.concerts_feed_url,
      });
    }
    const nextSettings = {
      ...res.settings,
      ...(isAdmin && settingsDraft.app_name !== undefined ? { app_name: settingsDraft.app_name } : {}),
      ...(isAdmin && settingsDraft.concerts_feed_url !== undefined
        ? { concerts_feed_url: settingsDraft.concerts_feed_url }
        : {}),
    };
    setData((prev) => (prev ? { ...prev, settings: nextSettings } : prev));
    setSettingsDraft(nextSettings);
    onNotify('Settings saved');
    onDataChanged();
  }

  async function handleSaveKeys() {
    const payload: { youtubeApiKey?: string; ticketmasterApiKey?: string } = {};
    if (ytKeyInput.trim()) payload.youtubeApiKey = ytKeyInput.trim();
    if (tmKeyInput.trim()) payload.ticketmasterApiKey = tmKeyInput.trim();
    if (Object.keys(payload).length === 0) {
      onNotify('Enter a key to update');
      return;
    }
    await api.updateSecrets(payload);
    setData((prev) =>
      prev
        ? {
            ...prev,
            hasYoutubeKey: payload.youtubeApiKey ? true : prev.hasYoutubeKey,
            hasTicketmasterKey: payload.ticketmasterApiKey ? true : prev.hasTicketmasterKey,
          }
        : prev,
    );
    setYtKeyInput('');
    setTmKeyInput('');
    onNotify('API keys updated');
  }

  async function handleSaveAccount() {
    setSavingAccount(true);
    try {
      const payload: {
        username?: string;
        displayName?: string;
        currentPassword?: string;
        newPassword?: string;
      } = {
        username: accountUsername.trim() || undefined,
        displayName: accountDisplayName.trim() || undefined,
      };
      if (newPasswordInput.trim()) {
        payload.currentPassword = currentPasswordInput;
        payload.newPassword = newPasswordInput.trim();
      }
      const res = await api.updateAccount(payload);
      onUserUpdated?.(res.user);
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      onNotify('Account updated');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update account');
    } finally {
      setSavingAccount(false);
    }
  }

  async function handleRotateRssToken() {
    setRotatingRss(true);
    try {
      const res = await api.rotateRssToken();
      setData((prev) =>
        prev ? { ...prev, settings: { ...prev.settings, rss_token: res.rssToken } } : prev,
      );
      onNotify('RSS token rotated — update your feed reader URLs');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to rotate RSS token');
    } finally {
      setRotatingRss(false);
    }
  }

  async function handleTestPush() {
    try {
      const res = await api.testPush();
      onNotify(`Test push sent to ${res.sent} device${res.sent === 1 ? '' : 's'}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test push failed');
    }
  }

  async function handleEnablePush() {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      onNotify('Push notifications are not supported in this browser');
      return;
    }
    if (!data?.vapidPublicKey) {
      onNotify('Push keys not ready yet — refresh and try again');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        onNotify('Notification permission denied');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(data.vapidPublicKey),
      });
      await api.subscribePush(sub.toJSON());
      onNotify('Android / Browser Push Notifications enabled!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to enable push notifications');
    }
  }

  const duplicateCount = useMemo(() => {
    if (!data) return 0;
    const seen = new Set<string>();
    let dupes = 0;
    for (const a of data.artists) {
      const k = a.name.trim().toLowerCase();
      if (seen.has(k)) dupes++;
      else seen.add(k);
    }
    return dupes;
  }, [data]);

  async function handleDedupe() {
    const res = await api.dedupeArtists();
    onNotify(`Removed ${res.removed} duplicate artist${res.removed === 1 ? '' : 's'}`);
    await load();
    onDataChanged();
  }

  async function handleSaveAliases(mbid: string, name: string) {
    const aliases = aliasDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await api.updateArtistAliases(mbid, aliases);
    setData((prev) =>
      prev
        ? { ...prev, artists: prev.artists.map((a) => (a.mbid === mbid ? { ...a, aliases: res.aliases } : a)) }
        : prev,
    );
    setEditingAliasMbid(null);
    setAliasDraft('');
    onNotify(`Updated aliases for ${name}`);
  }

  function updateVideoSourcesLocal(
    updater: (prev: NonNullable<ManagePayload['videoSources']>) => NonNullable<ManagePayload['videoSources']>,
  ) {
    setData((prev) => {
      if (!prev) return prev;
      const nextSources = updater(prev.videoSources || []);
      return {
        ...prev,
        videoSources: nextSources,
        pendingChannels: nextSources.filter((s) => s.status === 'pending'),
      };
    });
  }

  async function handleSaveYtMap(name: string, urlOrHandle: string) {
    const urlVal = urlOrHandle.trim();
    if (!urlVal) return;
    try {
      const res = await api.setArtistVideoSource({
        kind: 'artist',
        artistName: name,
        urlOrHandle: urlVal,
      });
      setData((prev) => {
        if (!prev) return prev;
        const prevSources = prev.videoSources || [];
        const exists = prevSources.some((s) => s.channelId === res.channelId);
        const nextSources = exists
          ? prevSources.map((s) =>
              s.channelId === res.channelId
                ? {
                    ...s,
                    status: 'approved' as const,
                    enabled: true,
                    kind: 'artist',
                    artistNames: [name],
                    channelName: res.channelName || s.channelName,
                  }
                : s,
            )
          : [
              {
                channelId: res.channelId,
                handle: urlVal.startsWith('@') ? urlVal : null,
                kind: 'artist',
                artistNames: [name],
                enabled: true,
                discovered: false,
                status: 'approved' as const,
                channelName: res.channelName,
                preview: [],
                lastCheckedAt: null,
              },
              ...prevSources,
            ];
        return {
          ...prev,
          artists: prev.artists.map((a) =>
            a.name.trim().toLowerCase() === name.trim().toLowerCase()
              ? { ...a, no_youtube_channel: 0 }
              : a,
          ),
          videoSources: nextSources,
          pendingChannels: nextSources.filter((s) => s.status === 'pending'),
        };
      });
      onNotify(`Mapped ${name} → ${res.channelName || res.channelId}`);
      setMappingYtArtist(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not map channel');
      throw err;
    }
  }

  const { approvedYtNames, pendingYtNames } = useMemo(() => {
    const approved = new Set<string>();
    const pending = new Set<string>();
    for (const s of data?.videoSources || []) {
      for (const n of s.artistNames || []) {
        const key = n.trim().toLowerCase();
        if (!key) continue;
        if (s.status === 'approved') approved.add(key);
        else if (s.status === 'pending') pending.add(key);
      }
    }
    return { approvedYtNames: approved, pendingYtNames: pending };
  }, [data?.videoSources]);

  async function handleToggleNoYt(mbid: string, name: string, noYoutube: boolean) {
    setData((prev) =>
      prev
        ? {
            ...prev,
            artists: prev.artists.map((a) => (a.mbid === mbid ? { ...a, no_youtube_channel: noYoutube ? 1 : 0 } : a)),
          }
        : prev,
    );
    await api.setArtistNoYoutube(mbid, noYoutube);
    onNotify(
      noYoutube ? `Confirmed ${name} has no YouTube channel` : `Re-enabled YouTube lookup for ${name}`,
    );
  }

  const missingYtCount = useMemo(
    () =>
      (data?.artists || []).filter(
        (a) => Boolean(a.active) && !Boolean(a.no_youtube_channel) && !approvedYtNames.has(a.name.trim().toLowerCase()),
      ).length,
    [data?.artists, approvedYtNames],
  );
  const mappedYtCount = useMemo(
    () => (data?.artists || []).filter((a) => Boolean(a.active) && approvedYtNames.has(a.name.trim().toLowerCase())).length,
    [data?.artists, approvedYtNames],
  );
  const confirmedNoYtCount = useMemo(
    () =>
      (data?.artists || []).filter(
        (a) => Boolean(a.active) && Boolean(a.no_youtube_channel) && !approvedYtNames.has(a.name.trim().toLowerCase()),
      ).length,
    [data?.artists, approvedYtNames],
  );

  const filteredArtistsAll = useMemo(() => {
    if (!data) return [];
    const q = watchlistFilter.trim().toLowerCase();
    return data.artists.filter((a) => {
      const key = a.name.trim().toLowerCase();
      if (ytFilter === 'missing' && (!a.active || Boolean(a.no_youtube_channel) || approvedYtNames.has(key))) return false;
      if (ytFilter === 'mapped' && (!a.active || !approvedYtNames.has(key))) return false;
      if (ytFilter === 'no_yt' && (!a.active || !Boolean(a.no_youtube_channel) || approvedYtNames.has(key))) return false;
      if (q && !`${a.name} ${(a.aliases || []).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, watchlistFilter, ytFilter, approvedYtNames]);

  const filteredArtists = useMemo(() => {
    if (watchlistFilter.trim()) return filteredArtistsAll;
    return filteredArtistsAll.slice(0, artistLimit);
  }, [filteredArtistsAll, watchlistFilter, artistLimit]);

  if (loading || !data) {
    return <div className="text-sm text-[var(--text-muted)] py-12 text-center">Loading management tools…</div>;
  }

  const manageData = data;
  const activeCount = manageData.artists.filter((a) => a.active).length;
  const approvedChannelsCount = (manageData.videoSources || []).filter((s) => s.status === 'approved').length;
  const pendingChannelsCount = manageData.pendingChannels?.length || 0;
  const pendingVideosCount = manageData.reviewVideos.length;
  const totalPendingReviews = pendingChannelsCount + pendingVideosCount;
  const hiddenCountDisplay = hiddenLoaded
    ? manageData.hiddenReleases.length + manageData.hiddenVideos.length
    : (manageData.hiddenCount ?? 0);

  const origin = window.location.origin;
  const feedUrl = `${origin}/feed.xml?token=${manageData.settings.rss_token}`;
  const digestUrl = `${origin}/digest.xml?token=${manageData.settings.rss_token}`;
  const setsUrl = `${origin}/sets.xml?token=${manageData.settings.rss_token}`;

  function getSectionBadge(id: ManageSectionId): string | number | undefined {
    if (id === 'channels' && totalPendingReviews > 0) return totalPendingReviews;
    if (id === 'library') return activeCount;
    return undefined;
  }

  function renderSectionContent(section: ManageSectionId) {
    if (section === 'admin' && isAdmin) {
      return (
        <AdminPanel
          currentUserId={currentUser?.id || manageData.user?.id || 'admin'}
          initialRegistrationMode={manageData.registrationMode}
          onNotify={onNotify}
        />
      );
    }
    if (section === 'sync') {
      return (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-extrabold text-[var(--text)]">Sync Engine</h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Auto-sync rotates every 30 minutes and skips sources checked within the last 6 hours.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-[11px] font-bold">
                Auto · 30m
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {(isAdmin
                ? ([
                    { id: 'musicbrainz', label: 'MusicBrainz' },
                    { id: 'deezer', label: 'Deezer' },
                    { id: 'youtube', label: 'YouTube' },
                    { id: 'listenbrainz', label: 'ListenBrainz' },
                    { id: 'concerts', label: 'Concerts' },
                    { id: 'discover_youtube', label: 'Discover YT Channels' },
                  ] as const)
                : ([{ id: 'listenbrainz', label: 'My ListenBrainz' }] as const)
              ).map((job) => (
                <button
                  key={job.id}
                  type="button"
                  disabled={syncingJob !== null}
                  onClick={() => handleSync(job.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--border)] bg-[var(--surface-raised)] hover:border-[var(--brand)]/60 text-xs font-semibold text-[var(--text)] transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingJob === job.id ? 'animate-spin text-[var(--brand)]' : 'text-[var(--brand)]'}`} />
                  Sync {job.label}
                </button>
              ))}
            </div>

            {manageData.syncRuns.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {manageData.syncRuns.slice(0, 6).map((run, idx) => (
                  <div
                    key={run.id ?? idx}
                    className="flex items-center justify-between text-xs px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)]/70"
                  >
                    <span className="font-semibold capitalize text-[var(--text)]">{run.job}</span>
                    <span className="font-mono-num text-[var(--text-muted)]">
                      {run.processed} checked · {run.found} new
                    </span>
                    <span
                      className={`font-mono-num text-[11px] font-semibold ${
                        run.status === 'ok' ? 'text-[var(--brand)]' : 'text-[var(--dislike)]'
                      }`}
                    >
                      {run.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[var(--text)] flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[var(--brand)]" />
                  Push Notifications
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Receive instant Android / browser alerts when new releases drop.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleEnablePush}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer"
                >
                  Enable Push
                </button>
                <button
                  type="button"
                  onClick={handleTestPush}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                >
                  Send Test
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-[var(--text)] flex items-center gap-2">
              <Rss className="w-4 h-4 text-[var(--brand)]" />
              Private RSS Feeds
            </h3>
            <div className="divide-y divide-[var(--border)]">
              {[
                { label: 'Release RSS', url: feedUrl },
                { label: 'Daily 6am Digest RSS', url: digestUrl },
                { label: 'Full Sets RSS', url: setsUrl },
              ].map((f) => (
                <div key={f.label} className="flex items-center justify-between gap-2 py-2.5">
                  <span className="text-xs font-semibold text-[var(--text)]">{f.label}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(f.url);
                      onNotify(`${f.label} URL copied`);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-xs font-bold cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    Copy URL
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (section === 'channels') {
      const allSubTabs: Array<{ id: ManageChannelsSubTab; label: string; count?: number; adminOnly?: boolean }> = [
        { id: 'sources', label: 'YT Channels', count: pendingChannelsCount > 0 ? pendingChannelsCount : undefined, adminOnly: true },
        { id: 'review', label: 'Video Queue', count: pendingVideosCount > 0 ? pendingVideosCount : undefined, adminOnly: true },
        { id: 'dj', label: 'DJ Sets' },
        { id: 'band', label: 'Band Sets', adminOnly: true },
      ];
      const subTabs = allSubTabs.filter((t) => isAdmin || !t.adminOnly);
      const effectiveChannelsTab: ManageChannelsSubTab =
        !isAdmin && channelsTab !== 'dj' ? 'dj' : channelsTab;
      return (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {subTabs.map((t) => {
              const active = effectiveChannelsTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setChannelsTab(t.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold border transition cursor-pointer ${
                    active
                      ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)] font-bold'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <span>{t.label}</span>
                  {t.count !== undefined && (
                    <span
                      className={`font-mono-num text-[10px] px-1.5 py-0.2 rounded-full ${
                        active ? 'bg-black/20 text-[var(--brand-ink)]' : 'bg-[var(--video)]/20 text-[var(--video)]'
                      }`}
                    >
                      {t.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
            {isAdmin && effectiveChannelsTab === 'sources' && (
              <VideoSourcesManageSection
                sources={manageData.videoSources || []}
                onUpdateSources={updateVideoSourcesLocal}
                onNotify={onNotify}
              />
            )}

            {isAdmin && effectiveChannelsTab === 'review' && (
              <div className="space-y-3">
                {manageData.reviewVideos.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                    No uncertain videos awaiting review.
                  </p>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-[var(--text)]">
                        {manageData.reviewVideos.length} awaiting review
                      </p>
                      <button
                        type="button"
                        onClick={handleBulkReject}
                        className="text-xs font-semibold text-[var(--dislike)] hover:underline cursor-pointer"
                      >
                        Reject all {manageData.reviewVideos.length}
                      </button>
                    </div>
                    <div className="space-y-2">
                      {manageData.reviewVideos.map((v) => (
                        <div
                          key={v.id}
                          className="flex items-center gap-3 p-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)]"
                        >
                          {v.thumbnailUrl && (
                            <img src={v.thumbnailUrl} alt="" className="w-20 aspect-video rounded-lg object-cover shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <a
                              href={v.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs font-bold text-[var(--text)] hover:text-[var(--brand)] line-clamp-2"
                            >
                              {v.title}
                            </a>
                            <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">{v.channelName}</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleVideoDecision(v.id, 'approve')}
                              aria-label="Approve video"
                              className="w-8 h-8 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] flex items-center justify-center cursor-pointer"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleVideoDecision(v.id, 'reject')}
                              aria-label="Reject video"
                              className="w-8 h-8 rounded-full bg-[var(--dislike)]/15 text-[var(--dislike)] flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Lazy-mounted ONLY when selected */}
            {effectiveChannelsTab === 'dj' && <DjSetsManageSection isAdmin={isAdmin} onNotify={onNotify} />}
            {isAdmin && effectiveChannelsTab === 'band' && <BandSetsManageSection onNotify={onNotify} />}
          </div>
        </div>
      );
    }

    if (section === 'library') {
      return (
        <div className="space-y-4">
          {/* Add Artist */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[var(--text)]">Add Artist (Instant Scan)</h2>
            <div className="flex gap-2">
              <input
                type="search"
                value={artistQuery}
                onChange={(e) => setArtistQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleMbSearch()}
                placeholder="Search MusicBrainz artist…"
                className="flex-1 h-9 rounded-full border border-[var(--border)] bg-[var(--bg)] px-4 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleMbSearch}
                disabled={searchingMb}
                className="px-4 h-9 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {searchingMb ? 'Searching…' : 'Search'}
              </button>
            </div>

            {mbResults.length > 0 && (
              <div className="space-y-1.5">
                {mbResults.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text)] truncate">{a.name}</p>
                      <p className="text-xs text-[var(--text-muted)] truncate">
                        {[a.country, a.disambiguation].filter(Boolean).join(' · ') || a.id}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={addingMbid === a.id}
                      onClick={() => handleAddArtist(a.id, a.name, a.aliases)}
                      className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-xs font-bold hover:opacity-90 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {addingMbid === a.id ? 'Scanning…' : 'Add'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Tracked Artists */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[var(--text)]">Tracked Artists</h2>
              <span className="font-mono-num text-xs text-[var(--text-muted)]">
                {activeCount} / {manageData.artists.length} active
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={watchlistFilter}
                  onChange={(e) => setWatchlistFilter(e.target.value)}
                  placeholder="Filter your artists or aliases…"
                  className="w-full h-9 rounded-full border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                />
              </div>
              {isAdmin && duplicateCount > 0 && (
                <button
                  type="button"
                  onClick={handleDedupe}
                  className="shrink-0 px-3 h-9 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-xs font-bold hover:opacity-90 cursor-pointer"
                >
                  Remove {duplicateCount} dup{duplicateCount === 1 ? '' : 's'}
                </button>
              )}
            </div>

            {isAdmin && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${manageData.artists.length})` },
                  { id: 'missing', label: `No YouTube (${missingYtCount})` },
                  { id: 'mapped', label: `Has YouTube (${mappedYtCount})` },
                  ...(confirmedNoYtCount > 0 ? [{ id: 'no_yt' as const, label: `Confirmed no YT (${confirmedNoYtCount})` }] : []),
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setYtFilter(f.id)}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                    ytFilter === f.id
                      ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)] font-bold'
                      : 'bg-[var(--bg)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            )}

            <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--border)]/60 pr-1">
              {filteredArtists.map((artist) => {
                const isEditingAlias = editingAliasMbid === artist.mbid;
                const key = artist.name.trim().toLowerCase();
                const hasApprovedYt = approvedYtNames.has(key);
                const hasPendingYt = pendingYtNames.has(key);
                return (
                  <div key={artist.mbid} className="px-2 py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={Boolean(artist.active)}
                          onChange={(e) => handleToggleArtist(artist.mbid, e.target.checked)}
                          className="accent-[var(--brand)] w-4 h-4 rounded shrink-0"
                        />
                        <span className={`text-sm truncate ${artist.active ? 'text-[var(--text)] font-medium' : 'text-[var(--text-muted)] line-through'}`}>
                          {artist.name}
                          {artist.aliases && artist.aliases.length > 0 && (
                            <span className="ml-1.5 text-xs text-[var(--text-muted)] font-normal">
                              · {artist.aliases.join(', ')}
                            </span>
                          )}
                        </span>
                        {Boolean(artist.active) && !hasApprovedYt && hasPendingYt && (
                          <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            Pending YT
                          </span>
                        )}
                        {Boolean(artist.active) && !hasApprovedYt && Boolean(artist.no_youtube_channel) && (
                          <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--surface-raised)] text-[var(--text-muted)] border border-[var(--border)]">
                            No YT page
                          </span>
                        )}
                      </label>
                      <div className="flex items-center gap-3 shrink-0">
                        {isAdmin && Boolean(artist.active) && !hasApprovedYt && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setMappingYtArtist({ mbid: artist.mbid, name: artist.name });
                              }}
                              className="text-[11px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              Map YT
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleNoYt(artist.mbid, artist.name, !Boolean(artist.no_youtube_channel))}
                              className="text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                            >
                              {artist.no_youtube_channel ? 'Undo' : 'No YT'}
                            </button>
                          </>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingAlias) {
                                setEditingAliasMbid(null);
                                setAliasDraft('');
                              } else {
                                setEditingAliasMbid(artist.mbid);
                                setAliasDraft((artist.aliases || []).join(', '));
                              }
                            }}
                            className="text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                          >
                            Aliases
                          </button>
                        )}
                        {isAdmin && manageData.hasYoutubeKey && Boolean(artist.active) && (
                          <button
                            type="button"
                            onClick={() => handleFindBandSets(artist.mbid, artist.name)}
                            disabled={backfillingArtistMbid === artist.mbid}
                            className="text-[11px] font-semibold text-sky-300 hover:underline cursor-pointer disabled:opacity-50"
                          >
                            {backfillingArtistMbid === artist.mbid ? 'Searching…' : 'Find videos & sets'}
                          </button>
                        )}
                        {artist.lastfm_scrobbles !== null && (
                          <span className="font-mono-num text-[11px] text-[var(--text-muted)] hidden sm:inline">
                            {artist.lastfm_scrobbles} plays
                          </span>
                        )}
                      </div>
                    </div>
                    {isEditingAlias && (
                      <div className="flex gap-2 pl-6">
                        <input
                          type="text"
                          value={aliasDraft}
                          onChange={(e) => setAliasDraft(e.target.value)}
                          placeholder="English / Japanese aliases, comma-separated"
                          className="flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveAliases(artist.mbid, artist.name)}
                          className="px-3 py-1.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {!watchlistFilter.trim() && filteredArtists.length < filteredArtistsAll.length && (
              <div className="flex items-center justify-between gap-2 pt-2 text-xs">
                <span className="text-[var(--text-muted)] font-mono-num">
                  Showing {filteredArtists.length} of {filteredArtistsAll.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setArtistLimit((n) => n + 250)}
                    className="px-3 py-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text)] font-semibold hover:border-[var(--brand)] cursor-pointer"
                  >
                    +250 more
                  </button>
                  <button
                    type="button"
                    onClick={() => setArtistLimit(filteredArtistsAll.length)}
                    className="px-3 py-1.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] font-bold hover:opacity-90 cursor-pointer"
                  >
                    Show all ({filteredArtistsAll.length})
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      );
    }

    if (section === 'preferences') {
      return (
        <div className="space-y-4">
          {/* Theme Picker Cards */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[var(--text)]">Accent Theme</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {THEME_OPTIONS.map((opt) => {
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onThemeChange(opt.id)}
                    aria-pressed={active}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition cursor-pointer ${
                      active
                        ? 'border-[var(--brand)] bg-[var(--brand-soft)]'
                        : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span className="w-5 h-5 rounded-full shrink-0 ring-1 ring-white/20" style={{ backgroundColor: opt.swatch }} />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--text)] truncate">{opt.label}</p>
                      <p className="text-[10px] text-[var(--text-muted)] truncate">{opt.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Site & Feed Settings */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[var(--text)]">Feed &amp; Region Settings</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {isAdmin && (
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">App name (global)</span>
                  <input
                    value={settingsDraft.app_name || ''}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, app_name: e.target.value })}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                  />
                </label>
              )}
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[var(--text-muted)]">Feed title</span>
                <input
                  value={settingsDraft.feed_title || ''}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, feed_title: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                />
              </label>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">Timezone</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsDraft({ ...settingsDraft, timezone: detectBrowserTimezone() })
                    }
                    className="text-[11px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                  >
                    Use browser
                  </button>
                </div>
                <select
                  value={settingsDraft.timezone || 'Pacific/Auckland'}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, timezone: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                >
                  {settingsDraft.timezone &&
                    !TIMEZONE_OPTIONS.some((opt) => opt.value === settingsDraft.timezone) && (
                      <option value={settingsDraft.timezone}>{settingsDraft.timezone}</option>
                    )}
                  {(['New Zealand', 'Australia', 'International'] as const).map((group) => (
                    <optgroup key={group} label={group}>
                      {TIMEZONE_OPTIONS.filter((opt) => opt.group === group).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[var(--text-muted)]">Date format</span>
                <select
                  value={settingsDraft.date_format || 'DD/MM/YYYY'}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, date_format: e.target.value as DateFormat })
                  }
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                >
                  {DATE_FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[var(--text-muted)]">Preferred streaming service</span>
                <select
                  value={settingsDraft.preferred_streaming_service || 'spotify'}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      preferred_streaming_service: e.target.value as StreamingService,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                >
                  {STREAMING_SERVICE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[var(--text-muted)]">Concert city</span>
                <select
                  value={settingsDraft.concert_city || 'Auckland'}
                  onChange={(e) => {
                    const loc = findConcertLocation(e.target.value);
                    if (loc) {
                      const suggestedTz = timezoneForConcertCity(loc.city);
                      setSettingsDraft({
                        ...settingsDraft,
                        concert_city: loc.city,
                        concert_region: loc.region,
                        concert_country: loc.country,
                        ...(suggestedTz ? { timezone: suggestedTz } : {}),
                      });
                    } else {
                      setSettingsDraft({ ...settingsDraft, concert_city: e.target.value });
                    }
                  }}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                >
                  <optgroup label="New Zealand">
                    {CONCERT_LOCATIONS.filter((l) => l.country === 'NZ').map((l) => (
                      <option key={`${l.country}-${l.city}`} value={l.city}>
                        {l.city} ({l.region})
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Australia">
                    {CONCERT_LOCATIONS.filter((l) => l.country === 'AU').map((l) => (
                      <option key={`${l.country}-${l.city}`} value={l.city}>
                        {l.city} ({l.region})
                      </option>
                    ))}
                  </optgroup>
                </select>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {settingsDraft.concert_region || 'North Island'} · {settingsDraft.concert_country || 'NZ'}
                </p>
              </label>
              {isAdmin && (
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    Central concerts feed URL (optional · global)
                  </span>
                  <input
                    value={settingsDraft.concerts_feed_url || ''}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, concerts_feed_url: e.target.value })
                    }
                    placeholder="https://raw.githubusercontent.com/<user>/<repo>/concert-feeds"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                  />
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Pull pre-scraped NZ/AU concert JSON in 1 fetch (falls back to built-in scrapers if blank or stale).
                  </p>
                </label>
              )}
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[var(--text-muted)]">Lookback days</span>
                <input
                  type="number"
                  value={settingsDraft.lookback_days ?? 45}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, lookback_days: Number(e.target.value) })}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] font-mono-num focus:border-[var(--brand)] focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[var(--text-muted)]">ListenBrainz username (free)</span>
                <input
                  value={settingsDraft.listenbrainz_username || ''}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, listenbrainz_username: e.target.value })}
                  placeholder="e.g. your-username"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[var(--text-muted)]">Min ListenBrainz listens</span>
                <input
                  type="number"
                  value={settingsDraft.min_listenbrainz_listens ?? 20}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, min_listenbrainz_listens: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] font-mono-num focus:border-[var(--brand)] focus:outline-none"
                />
              </label>
            </div>

            <label className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 cursor-pointer hover:border-[var(--border-strong)] transition">
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.prefer_art_mode)}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, prefer_art_mode: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-[var(--brand)] cursor-pointer shrink-0"
              />
              <div className="space-y-0.5">
                <span className="block text-xs font-semibold text-[var(--text)]">Prefer Art Mode</span>
                <span className="block text-[11px] text-[var(--text-muted)] leading-relaxed">
                  Hide text on Releases Grid and Concerts Posters by default. Hover on desktop, tap once to preview and again to open on mobile, or click Grid / Posters a second time to show all text.
                </span>
              </div>
            </label>

            <button
              type="button"
              onClick={handleSaveSettings}
              className="px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
            >
              Save settings
            </button>
          </div>

          {/* Setup Guide Launcher */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[var(--text)] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--brand)]" />
                Setup Guide
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Re-run the onboarding walkthrough to import artists or enable starter festival packs.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="px-4 py-2 rounded-full border border-[var(--border-strong)] bg-[var(--surface-raised)] hover:border-[var(--brand)] text-xs font-semibold text-[var(--text)] cursor-pointer transition"
            >
              Run setup guide
            </button>
          </div>
        </div>
      );
    }

    // Account, Listening Services, API Keys & Lazy-Loaded Hidden Items
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3.5">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text)]">
              Listening Accounts (ListenBrainz &amp; Last.fm)
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Connect your listening history to auto-import top artists. ListenBrainz is free with no API key required.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">ListenBrainz username</span>
              <input
                value={settingsDraft.listenbrainz_username || ''}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, listenbrainz_username: e.target.value })}
                placeholder="e.g. your-username"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">Min ListenBrainz listens</span>
              <input
                type="number"
                value={settingsDraft.min_listenbrainz_listens ?? 20}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, min_listenbrainz_listens: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] font-mono-num focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">Last.fm username (legacy / optional)</span>
              <input
                value={settingsDraft.lastfm_username || ''}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, lastfm_username: e.target.value })}
                placeholder="e.g. your-lastfm-user"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">Min Last.fm scrobbles</span>
              <input
                type="number"
                value={settingsDraft.min_lastfm_scrobbles ?? 20}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, min_lastfm_scrobbles: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] font-mono-num focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
          </div>
          <button
            type="button"
            onClick={handleSaveSettings}
            className="px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
          >
            Save accounts
          </button>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[var(--text)]">My Account &amp; Password</h2>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] uppercase">
              {currentUser?.role || manageData.user?.role || 'user'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">Username</span>
              <input
                type="text"
                value={accountUsername}
                onChange={(e) => setAccountUsername(e.target.value)}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">Display name</span>
              <input
                type="text"
                value={accountDisplayName}
                onChange={(e) => setAccountDisplayName(e.target.value)}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">Current password</span>
              <input
                type="password"
                value={currentPasswordInput}
                onChange={(e) => setCurrentPasswordInput(e.target.value)}
                placeholder="Required to change password"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--text-muted)]">New password</span>
              <input
                type="password"
                value={newPasswordInput}
                onChange={(e) => setNewPasswordInput(e.target.value)}
                placeholder="Leave blank to keep current (min 6)"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingAccount}
              onClick={handleSaveAccount}
              className="px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer hover:opacity-90 transition disabled:opacity-60"
            >
              {savingAccount ? 'Saving…' : 'Save account'}
            </button>
            <button
              type="button"
              disabled={rotatingRss}
              onClick={handleRotateRssToken}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer transition disabled:opacity-60"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${rotatingRss ? 'animate-spin' : ''}`} />
              Rotate RSS token
            </button>
          </div>
        </div>

        {isAdmin && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[var(--text)]">System API Keys (Admin)</h2>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--surface-raised)] text-[var(--text-muted)]">
                {manageData.hasYoutubeKey ? 'YouTube key set' : 'Optional'}
              </span>
            </div>
            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)]">
                YouTube Data API v3 Key {manageData.hasYoutubeKey ? '(configured — enter to replace)' : '(optional & free)'}
                <ApiKeyHelpTooltip provider="youtube" />
              </span>
              <input
                type="password"
                value={ytKeyInput}
                onChange={(e) => setYtKeyInput(e.target.value)}
                placeholder="AIza…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)]">
                Ticketmaster Discovery API Key{' '}
                {manageData.hasTicketmasterKey ? '(configured — enter to replace)' : '(optional & free)'}
                <ApiKeyHelpTooltip provider="ticketmaster" />
              </span>
              <input
                type="password"
                value={tmKeyInput}
                onChange={(e) => setTmKeyInput(e.target.value)}
                placeholder="Optional Ticketmaster Consumer Key"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={handleSaveKeys}
              className="px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
            >
              Save API keys
            </button>
          </div>
        )}

        {/* Lazy-Loaded Hidden Items Disclosure */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
          <button
            type="button"
            onClick={() => {
              const next = !hiddenOpen;
              setHiddenOpen(next);
              if (next) void ensureHiddenLoaded();
            }}
            className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[var(--surface-hover)] transition cursor-pointer"
          >
            <div>
              <p className="font-display text-base font-bold text-[var(--text)]">Hidden releases &amp; videos</p>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Restore items you previously hid from your feed (loads on expand).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono-num text-xs px-2.5 py-0.5 rounded-full bg-[var(--surface-raised)] text-[var(--text-muted)]">
                {hiddenCountDisplay}
              </span>
              <ChevronDown
                className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${hiddenOpen ? 'rotate-180' : ''}`}
              />
            </div>
          </button>

          {hiddenOpen && (
            <div className="px-5 pb-4 pt-2 border-t border-[var(--border)]/60 space-y-2">
              {loadingHidden && <p className="text-xs text-[var(--text-muted)]">Loading hidden items…</p>}
              {!loadingHidden &&
                hiddenLoaded &&
                manageData.hiddenReleases.length === 0 &&
                manageData.hiddenVideos.length === 0 && (
                  <p className="text-xs text-[var(--text-muted)]">Nothing hidden.</p>
                )}
              {manageData.hiddenReleases.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)]"
                >
                  <span className="text-xs text-[var(--text)] truncate">
                    {r.artist ? `${r.artist} — ${r.title}` : r.id}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleUnhide('release_id', r.id)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--brand)] shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>
                </div>
              ))}
              {manageData.hiddenVideos.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)]"
                >
                  <span className="text-xs text-[var(--text)] truncate">{v.title || v.id}</span>
                  <button
                    type="button"
                    onClick={() => handleUnhide('video_rejected', v.id)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--brand)] shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="lg:hidden w-full py-3 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] text-xs font-semibold text-[var(--text)] inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* MOBILE (< lg): Calm Drill-Down Settings Hub */}
      <div className="lg:hidden space-y-4">
        {mobileSection === null ? (
          <>
            <header className="pt-1 flex items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-3xl font-extrabold tracking-tight text-[var(--text)] leading-none">
                  Manage <span className="text-[var(--brand)]">Hub</span>
                </h1>
                <p className="text-xs text-[var(--text-muted)] mt-1.5">Instant D1 updates — no rebuilds needed</p>
              </div>
            </header>

            {/* 3-Tile Profile Summary Strip */}
            <div className={isAdmin ? 'grid grid-cols-3 gap-2.5' : 'grid grid-cols-1 gap-2.5'}>
              <button
                type="button"
                onClick={() => selectSection('library')}
                className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center cursor-pointer active:scale-[0.98] transition"
              >
                <div className="font-mono-num text-lg font-bold text-[var(--text)]">{activeCount.toLocaleString()}</div>
                <div className="text-[11px] text-[var(--text-muted)]">Artists</div>
              </button>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setChannelsTab('sources');
                      selectSection('channels');
                    }}
                    className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center cursor-pointer active:scale-[0.98] transition"
                  >
                    <div className="font-mono-num text-lg font-bold text-[var(--text)]">{approvedChannelsCount}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">Channels</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChannelsTab(pendingVideosCount > 0 ? 'review' : 'sources');
                      selectSection('channels');
                    }}
                    className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center cursor-pointer active:scale-[0.98] transition"
                  >
                    <div
                      className={`font-mono-num text-lg font-bold ${
                        totalPendingReviews > 0 ? 'text-[var(--brand)]' : 'text-[var(--text)]'
                      }`}
                    >
                      {totalPendingReviews}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">To Review</div>
                  </button>
                </>
              )}
            </div>

            {/* Clean Grouped Settings List (Sync-first order) */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden divide-y divide-[var(--border)]">
              {SECTION_META.filter((s) => isAdmin || s.id !== 'admin').map((sec) => {
                const Icon = sec.icon;
                const badge = getSectionBadge(sec.id);
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => selectSection(sec.id)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[var(--surface-hover)] active:bg-[var(--surface-hover)] transition cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-[var(--surface-raised)] border border-[var(--border)] flex items-center justify-center text-[var(--brand)] shrink-0">
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--text)] truncate">
                          {sec.id === 'channels' && !isAdmin ? 'My DJs' : sec.title}
                        </p>
                        <p className="text-xs text-[var(--text-muted)] truncate">
                          {sec.id === 'channels' && !isAdmin ? 'Follow DJs & full sets' : sec.subtitle}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {badge !== undefined && (
                        <span
                          className={`font-mono-num text-[11px] font-bold px-2 py-0.5 rounded-full ${
                            sec.id === 'channels'
                              ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                              : 'bg-[var(--surface-raised)] text-[var(--text-muted)]'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Secondary History Link */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              <button
                type="button"
                onClick={onOpenHistory}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-xl bg-[var(--surface-raised)] border border-[var(--border)] flex items-center justify-center text-[var(--text-muted)] shrink-0">
                    <History className="w-4 h-4" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-[var(--text)]">Listening History</p>
                    <p className="text-xs text-[var(--text-muted)]">View &amp; edit your rated drops</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="w-full py-3 rounded-full border border-[var(--border-strong)] bg-transparent hover:bg-[var(--surface)] text-sm font-semibold text-[var(--text)] transition cursor-pointer"
            >
              Sign out
            </button>
          </>
        ) : (
          <div className="space-y-4">
            <div className="sticky top-13 z-20 -mx-4 px-4 py-2.5 bg-[var(--bg)]/90 backdrop-blur-xl border-b border-[var(--border)] flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileSection(null)}
                aria-label="Back to Manage"
                className="inline-flex items-center gap-1 pr-3 pl-2 h-8 rounded-full border border-[var(--border)] bg-[var(--surface)] text-xs font-semibold text-[var(--text)] cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Manage
              </button>
              <h1 className="font-display text-lg font-extrabold text-[var(--text)] truncate">
                {mobileSection === 'channels' && !isAdmin
                  ? 'My DJs'
                  : SECTION_META.find((s) => s.id === mobileSection)?.title}
              </h1>
            </div>
            {renderSectionContent(mobileSection)}
          </div>
        )}
      </div>

      {/* DESKTOP (>= lg): 2-Column Sticky Sidebar + Detail Panel */}
      <div className="hidden lg:block space-y-5">
        <header className="pt-1 flex items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl font-extrabold tracking-tight text-[var(--text)] leading-none">
              Manage <span className="text-[var(--brand)]">Hub</span>
            </h1>
            <p className="text-xs text-[var(--text-muted)] mt-2">
              Instant D1 updates — no GitHub commits or rebuild waits
            </p>
          </div>
        </header>

        <div className="grid grid-cols-[270px_minmax(0,1fr)] gap-6 items-start">
          {/* Sticky Sidebar */}
          <aside className="sticky top-22 space-y-4">
            {/* Compact Stat Pills */}
            <div className={isAdmin ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-1 gap-2'}>
              <button
                type="button"
                onClick={() => selectSection('library')}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-center cursor-pointer hover:border-[var(--border-strong)] transition"
              >
                <div className="font-mono-num text-sm font-bold text-[var(--text)]">{activeCount.toLocaleString()}</div>
                <div className="text-[10px] text-[var(--text-muted)]">Artists</div>
              </button>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setChannelsTab('sources');
                      selectSection('channels');
                    }}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-center cursor-pointer hover:border-[var(--border-strong)] transition"
                  >
                    <div className="font-mono-num text-sm font-bold text-[var(--text)]">{approvedChannelsCount}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">Channels</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChannelsTab(pendingVideosCount > 0 ? 'review' : 'sources');
                      selectSection('channels');
                    }}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-center cursor-pointer hover:border-[var(--border-strong)] transition"
                  >
                    <div
                      className={`font-mono-num text-sm font-bold ${
                        totalPendingReviews > 0 ? 'text-[var(--brand)]' : 'text-[var(--text)]'
                      }`}
                    >
                      {totalPendingReviews}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">Reviews</div>
                  </button>
                </>
              )}
            </div>

            {/* Category Nav (Sync-first order) */}
            <nav className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 space-y-1" aria-label="Manage sections">
              {SECTION_META.filter((s) => isAdmin || s.id !== 'admin').map((sec) => {
                const Icon = sec.icon;
                const active = desktopSection === sec.id;
                const badge = getSectionBadge(sec.id);
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => selectSection(sec.id)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-[var(--brand-soft)] text-[var(--brand)] font-bold'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{sec.id === 'channels' && !isAdmin ? 'My DJs' : sec.title}</span>
                    </span>
                    {badge !== undefined && (
                      <span
                        className={`font-mono-num text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                          sec.id === 'channels'
                            ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                            : 'bg-[var(--surface-raised)] text-[var(--text-muted)]'
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}

              <div className="pt-2 mt-2 border-t border-[var(--border)]/70 space-y-1">
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.04] transition cursor-pointer"
                >
                  <History className="w-4 h-4 shrink-0" />
                  <span>Listening History</span>
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--dislike)] hover:bg-[var(--dislike)]/10 transition cursor-pointer"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sign out</span>
                </button>
              </div>
            </nav>
          </aside>

          {/* Detail Canvas */}
          <div className="min-w-0">{renderSectionContent(desktopSection)}</div>
        </div>
      </div>

      {isAdmin && mappingYtArtist && (
        <YoutubeChannelPickerModal
          artistName={mappingYtArtist.name}
          onClose={() => setMappingYtArtist(null)}
          onSelectChannel={(channelIdOrHandle) =>
            handleSaveYtMap(mappingYtArtist.name, channelIdOrHandle)
          }
          onMarkNoYoutube={() =>
            handleToggleNoYt(mappingYtArtist.mbid, mappingYtArtist.name, true)
          }
        />
      )}
    </div>
  );
}
