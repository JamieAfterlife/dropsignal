import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Search, ArrowUpDown, RefreshCw, CheckCheck, LayoutGrid, List, Sparkles } from 'lucide-react';
import type { FeedRelease, FeedVideo, StreamingService } from '../types';
import { OrdinalDate } from '../dateFormat';
import { ReleaseCard, STREAMING_SERVICE_OPTIONS } from '../components/ReleaseCard';
import { isLiveVideo, VideoCard } from '../components/VideoCard';
import { TracklistDrawer } from '../components/TracklistDrawer';

interface ReleasesViewProps {
  releases: FeedRelease[];
  videos: FeedVideo[];
  today: string;
  feedTitle: string;
  activeArtists: number;
  syncedArtists: number;
  activeChannels: number;
  syncedChannels: number;
  lastSyncTime: string | null;
  syncing: boolean;
  syncLabel: string;
  isAdmin?: boolean;
  onSyncAll: () => void;
  onMarkSeen: () => void;
  onRate: (itemId: string, rating: number) => void;
  onHideRelease: (release: FeedRelease) => void;
  onHideVideo: (video: FeedVideo) => void;
  onOpenOnboarding?: () => void;
  preferArtMode?: boolean;
  preferredService?: StreamingService;
  onChangePreferredService?: (service: StreamingService) => void;
}

const FILTER_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'album', label: 'Albums' },
  { id: 'ep', label: 'EPs' },
  { id: 'single', label: 'Singles' },
  { id: 'live', label: 'Live' },
  { id: 'feature', label: 'Features' },
  { id: 'video', label: 'Music Videos' },
  { id: 'live_video', label: 'Live Videos' },
  { id: 'upcoming', label: 'Upcoming' },
] as const;

type FilterId = (typeof FILTER_OPTIONS)[number]['id'];

function typeRank(r: FeedRelease): number {
  if (r.isAppearance) return 3;
  const t = r.type.toLowerCase();
  if (t === 'album') return 0;
  if (t === 'ep') return 1;
  if (t === 'single') return 2;
  return 4;
}

function formatFriendlyDate(iso: string, today: string): ReactNode {
  if (iso === today) return 'Today';
  const d = new Date(`${iso}T00:00:00Z`);
  const t = new Date(`${today}T00:00:00Z`);
  const diffDays = Math.round((d.getTime() - t.getTime()) / 86400000);
  if (diffDays === -1) return 'Yesterday';
  if (diffDays === 1) return 'Tomorrow';
  if (Number.isNaN(d.getTime())) return iso;
  return <OrdinalDate iso={iso} />;
}

function splitTwoToneTitle(title: string): { lead: string; accent: string } {
  const parts = title.trim().split(/\s+/);
  if (parts.length <= 1) return { lead: '', accent: title };
  return { lead: parts.slice(0, -1).join(' '), accent: parts[parts.length - 1] };
}

export function ReleasesView({
  releases,
  videos,
  today,
  feedTitle,
  activeArtists,
  syncedArtists,
  activeChannels,
  syncedChannels,
  lastSyncTime,
  syncing,
  syncLabel,
  isAdmin = true,
  onSyncAll,
  onMarkSeen,
  onRate,
  onHideRelease,
  onHideVideo,
  onOpenOnboarding,
  preferArtMode = false,
  preferredService = 'spotify',
  onChangePreferredService,
}: ReleasesViewProps) {
  const [search, setSearch] = useState(() => localStorage.getItem('ds:search') || '');
  const [newOnly, setNewOnly] = useState(false);
  const [drawerRelease, setDrawerRelease] = useState<FeedRelease | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() =>
    localStorage.getItem('ds:viewMode') === 'list' ? 'list' : 'grid',
  );
  const [artMode, setArtMode] = useState<boolean>(preferArtMode);
  const [revealedId, setRevealedId] = useState<string | null>(null);

  useEffect(() => {
    setArtMode(preferArtMode);
    setRevealedId(null);
  }, [preferArtMode]);
  const [sortBy, setSortBy] = useState<'type' | 'artist' | 'genre'>(
    () => (localStorage.getItem('ds:sort') as 'type' | 'artist' | 'genre') || 'type',
  );
  const [activeFilters, setActiveFilters] = useState<Set<FilterId>>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('ds:filters') || '[]');
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  });

  function setMode(mode: 'grid' | 'list') {
    if (mode === 'grid' && viewMode === 'grid') {
      setArtMode((v) => !v);
      setRevealedId(null);
      return;
    }
    setViewMode(mode);
    setRevealedId(null);
    localStorage.setItem('ds:viewMode', mode);
  }

  function toggleFilter(id: FilterId) {
    const next = new Set(activeFilters);
    if (id === 'all') {
      next.clear();
    } else if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setActiveFilters(next);
    localStorage.setItem('ds:filters', JSON.stringify([...next]));
  }

  function handleSearch(val: string) {
    setSearch(val);
    localStorage.setItem('ds:search', val);
  }

  function toggleSort() {
    const next = sortBy === 'type' ? 'artist' : sortBy === 'artist' ? 'genre' : 'type';
    setSortBy(next);
    localStorage.setItem('ds:sort', next);
  }

  const wantsUpcoming = activeFilters.has('upcoming');
  const selectedCats = [...activeFilters].filter((f) => f !== 'upcoming');

  const newCount = useMemo(
    () => releases.filter((r) => r.isNew && !r.isUpcoming).length + videos.filter((v) => v.isNew).length,
    [releases, videos],
  );

  const groupedByDate = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, { releases: FeedRelease[]; videos: FeedVideo[] }>();

    for (const r of releases) {
      if (r.isUpcoming !== wantsUpcoming) continue;
      if (newOnly && !r.isNew) continue;
      if (selectedCats.length > 0) {
        const cat = r.isAppearance ? 'feature' : r.type.toLowerCase();
        const matchesCat = selectedCats.some((f) => f === cat || (f === 'live' && r.isLive));
        if (!matchesCat) continue;
      }
      if (q) {
        const hay = `${r.artist} ${r.title} ${r.watchedArtist} ${r.type}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const key = r.comparableDate || r.date;
      const bucket = map.get(key) || { releases: [], videos: [] };
      bucket.releases.push(r);
      map.set(key, bucket);
    }

    const wantsMusicVideos = selectedCats.length === 0 || selectedCats.includes('video');
    const wantsLiveVideos = selectedCats.length === 0 || selectedCats.includes('live_video');
    if (!wantsUpcoming && (wantsMusicVideos || wantsLiveVideos)) {
      for (const v of videos) {
        if (newOnly && !v.isNew) continue;
        const live = isLiveVideo(v.title);
        if (live ? !wantsLiveVideos : !wantsMusicVideos) continue;
        if (q) {
          const hay = `${v.artist} ${(v.artistAliases || []).join(' ')} ${v.title} ${v.channelName} ${v.genre || ''} ${live ? 'live video' : 'music video'}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        const key = v.date;
        const bucket = map.get(key) || { releases: [], videos: [] };
        bucket.videos.push(v);
        map.set(key, bucket);
      }
    }

    const dates = [...map.keys()].sort((a, b) => (wantsUpcoming ? a.localeCompare(b) : b.localeCompare(a)));
    return dates.map((date) => {
      const bucket = map.get(date)!;
      bucket.releases.sort((a, b) => {
        if (sortBy === 'artist') {
          return a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
        }
        if (sortBy === 'genre') {
          const ga = a.genre && a.genre !== 'Other' ? a.genre : 'zzz';
          const gb = b.genre && b.genre !== 'Other' ? b.genre : 'zzz';
          return ga.localeCompare(gb) || typeRank(a) - typeRank(b) || a.artist.localeCompare(b.artist);
        }
        return typeRank(a) - typeRank(b) || a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
      });
      return { date, ...bucket };
    });
  }, [releases, videos, search, sortBy, wantsUpcoming, selectedCats, newOnly]);

  const totalShown = groupedByDate.reduce((acc, g) => acc + g.releases.length + g.videos.length, 0);
  const needsInitialBackfill =
    (activeArtists > 0 && syncedArtists < activeArtists) ||
    (isAdmin && activeChannels > 0 && syncedChannels < activeChannels);
  const artistPct = activeArtists > 0 ? Math.min(100, Math.round((syncedArtists / activeArtists) * 100)) : 0;
  const titleParts = splitTwoToneTitle(feedTitle || 'New Drops');

  return (
    <div className="space-y-4">
      {/* Two-Tone Display Header */}
      <header className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div className="min-w-0">
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text)] leading-none truncate">
            {titleParts.lead ? `${titleParts.lead} ` : ''}
            <span className="text-[var(--brand)]">{titleParts.accent}</span>
          </h1>
          <p className="text-[11px] sm:text-xs text-[var(--text-muted)] mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>
              <span className="font-mono-num text-[var(--text)] font-semibold">{syncedArtists.toLocaleString()}</span>/
              <span className="font-mono-num">{activeArtists.toLocaleString()}</span> artists
            </span>
            {isAdmin && (
              <>
                <span className="opacity-40">·</span>
                <span>
                  <span className="font-mono-num text-[var(--text)] font-semibold">{syncedChannels}</span>/
                  <span className="font-mono-num">{activeChannels}</span> channels
                </span>
              </>
            )}
            {lastSyncTime && (
              <>
                <span className="opacity-40">·</span>
                <span>
                  Updated{' '}
                  <span className="font-mono-num text-[var(--text)]">
                    {new Intl.DateTimeFormat('en-NZ', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }).format(
                      new Date(lastSyncTime),
                    )}
                  </span>
                </span>
              </>
            )}
          </p>
        </div>

        {/* Play Service + Grid / List View Switcher */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
          {onChangePreferredService && (
            <select
              aria-label="Play button service"
              value={preferredService}
              onChange={(e) => onChangePreferredService(e.target.value as StreamingService)}
              className="h-8 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--text)] focus:border-[var(--brand)] focus:outline-none cursor-pointer"
            >
              {STREAMING_SERVICE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Play: {opt.shortLabel}
                </option>
              ))}
            </select>
          )}
          <div className="inline-flex items-center p-1 rounded-full bg-[var(--surface)] border border-[var(--border)] shrink-0" role="group" aria-label="Layout view">
          <button
            type="button"
            onClick={() => setMode('grid')}
            aria-pressed={viewMode === 'grid'}
            title={
              viewMode === 'grid' && artMode
                ? 'Art Mode active — click Grid again to show all text'
                : 'Cover grid view — click again for Art Mode'
            }
            aria-label={viewMode === 'grid' && artMode ? 'Grid Art Mode' : 'Cover grid view'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
              viewMode === 'grid'
                ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{viewMode === 'grid' && artMode ? 'Grid · Art' : 'Grid'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('list')}
            aria-pressed={viewMode === 'list'}
            title="Compact list view"
            aria-label="Compact list view"
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
              viewMode === 'list'
                ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">List</span>
          </button>
          </div>
        </div>
      </header>

      {/* Initial Backfill Banner with Progress Bar */}
      {needsInitialBackfill && (
        <div className="rounded-2xl border border-[var(--brand)]/35 bg-[var(--brand-soft)] px-4 py-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs min-w-0">
              <p className="font-bold text-[var(--text)]">
                Library scan in progress ({syncedArtists.toLocaleString()} / {activeArtists.toLocaleString()} artists
                {isAdmin
                  ? ` · ${syncedChannels.toLocaleString()} / ${activeChannels.toLocaleString()} channels`
                  : ''}
                )
              </p>
              <p className="text-[var(--text-muted)] mt-0.5">
                Batches run safely inside free-tier limits and stream new drops live. Auto-sync finishes the rest every 30 minutes.
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={onSyncAll}
                disabled={syncing}
                className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer disabled:opacity-70"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? syncLabel : 'Scan library now'}
              </button>
            )}
          </div>
          {activeArtists > 0 && (
            <div className="h-1.5 rounded-full bg-black/30 overflow-hidden">
              <div
                className="h-full bg-[var(--brand)] transition-all duration-300"
                style={{ width: `${artistPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Pill Toolbar: Search + Sort + Filter Pills */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 pb-3 border-b border-[var(--border)] min-w-0 w-full">
        <div className="flex items-center gap-2 lg:w-80 shrink-0 min-w-0 w-full">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Search artists or releases…"
              className="w-full h-9 rounded-full border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3.5 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]/70 focus:border-[var(--brand)] focus:outline-none transition-colors"
            />
          </div>
          <button
            type="button"
            onClick={toggleSort}
            className="shrink-0 inline-flex items-center gap-1 h-9 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-3 text-xs font-semibold text-[var(--text)] transition cursor-pointer"
            title="Toggle sort order"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <span className="hidden sm:inline">
              {sortBy === 'type' ? 'Type' : sortBy === 'artist' ? 'Artist' : 'Genre'}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-1 min-w-0 w-full">
          {newCount > 0 && (
            <button
              type="button"
              aria-pressed={newOnly}
              onClick={() => setNewOnly((v) => !v)}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                newOnly
                  ? 'bg-[var(--brand)] text-[var(--brand-ink)] border-[var(--brand)]'
                  : 'bg-[var(--brand-soft)] text-[var(--brand)] border-[var(--brand)]/35'
              }`}
            >
              New · {newCount}
            </button>
          )}
          {newCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setNewOnly(false);
                onMarkSeen();
              }}
              title="Mark all current drops as seen"
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] border border-[var(--border)] bg-[var(--surface)] cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark seen
            </button>
          )}
          {FILTER_OPTIONS.map((opt) => {
            const pressed = opt.id === 'all' ? activeFilters.size === 0 : activeFilters.has(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => toggleFilter(opt.id)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                  pressed
                    ? 'bg-[var(--brand)] text-[var(--brand-ink)] border-[var(--brand)] font-bold'
                    : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:border-[var(--border-strong)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
          <span className="ml-auto shrink-0 font-mono-num text-xs text-[var(--text-muted)] pl-2">
            {totalShown} {totalShown === 1 ? 'item' : 'items'}
          </span>
        </div>
      </div>

      {/* Empty States */}
      {groupedByDate.length === 0 ? (
        activeArtists === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-3 card-elevated">
            <div className="w-12 h-12 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand)] flex items-center justify-center mx-auto">
              <Sparkles className="w-6 h-6" />
            </div>
            <h2 className="font-display text-xl font-extrabold text-[var(--text)]">Welcome to DropSignal</h2>
            <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
              Follow artists via ListenBrainz or search, pick starter DJ &amp; band festival channels, and run your first scan in under a minute.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Launch Setup Guide
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
            <p className="text-sm font-semibold text-[var(--text)]">No matching releases yet</p>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              {releases.length === 0
                ? 'Click Sync all in the header to pull releases from MusicBrainz, Deezer, and YouTube.'
                : 'Try clearing a filter or adjusting your search.'}
            </p>
          </div>
        )
      ) : (
        <div className="space-y-7">
          {groupedByDate.map((group) => {
            const count = group.releases.length + group.videos.length;
            return (
              <section
                key={group.date}
                className="grid grid-cols-1 lg:grid-cols-[130px_minmax(0,1fr)] gap-3 lg:gap-5 items-start"
              >
                <div className="sticky top-13 md:top-16 z-10 py-1.5 bg-[var(--bg)]/88 backdrop-blur-md lg:bg-transparent lg:backdrop-blur-none lg:text-right flex lg:block items-baseline justify-between border-b border-[var(--border)]/70 lg:border-0">
                  <h2 className="font-display text-base lg:text-lg font-bold tracking-tight text-[var(--text)]">
                    {formatFriendlyDate(group.date, today)}
                  </h2>
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)] block">
                    {count} {count === 1 ? 'item' : 'items'}
                  </span>
                </div>

                <div className="space-y-4 min-w-0">
                  {group.releases.length > 0 && (
                    <div
                      className={
                        viewMode === 'grid'
                          ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-4'
                          : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5'
                      }
                    >
                      {group.releases.map((r) => (
                        <ReleaseCard
                          key={r.id}
                          release={r}
                          layout={viewMode}
                          preferredService={preferredService}
                          artMode={viewMode === 'grid' && artMode}
                          artRevealed={revealedId === r.id}
                          onArtReveal={setRevealedId}
                          onRate={onRate}
                          onHide={onHideRelease}
                          onOpenTracks={setDrawerRelease}
                        />
                      ))}
                    </div>
                  )}

                  {group.videos.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                      {group.videos.map((v) => (
                        <VideoCard key={v.id} video={v} onRate={onRate} onHide={onHideVideo} />
                      ))}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <TracklistDrawer release={drawerRelease} onClose={() => setDrawerRelease(null)} />
    </div>
  );
}
