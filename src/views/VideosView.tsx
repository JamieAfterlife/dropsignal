import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import { api } from '../api';
import type { FeedVideo } from '../types';
import { isLiveVideo, VideoCard } from '../components/VideoCard';

interface VideosViewProps {
  switcherSlot?: ReactNode;
  videos: FeedVideo[];
  onRate: (itemId: string, rating: number) => void;
  onHideVideo: (video: FeedVideo) => void;
  isAdmin?: boolean;
  onDataChanged?: () => void;
  onNotify?: (msg: string) => void;
}

type DateRange = '1w' | '1m' | '1y' | 'all';
type CategoryFilter = 'all' | 'music' | 'live';
type SortMode = 'newest' | 'oldest' | 'artist' | 'rating' | 'duration';

const DATE_RANGES: Array<{ id: DateRange; label: string; days: number | null }> = [
  { id: '1w', label: '1W', days: 7 },
  { id: '1m', label: '1M', days: 30 },
  { id: '1y', label: '1Y', days: 365 },
  { id: 'all', label: 'All', days: null },
];

export function VideosView({ switcherSlot, videos, onRate, onHideVideo, isAdmin = true, onDataChanged, onNotify }: VideosViewProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [artistFilter, setArtistFilter] = useState<string>('all');
  const [genreFilter, setGenreFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortMode>('newest');
  const [dateRange, setDateRange] = useState<DateRange>('all');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [allVideos, setAllVideos] = useState<FeedVideo[]>(videos);
  const [syncing, setSyncing] = useState(false);

  async function loadAllVideos() {
    try {
      const res = await api.getVideos();
      setAllVideos(res.videos);
    } catch {
      // keep existing videos list on error
    }
  }

  useEffect(() => {
    void loadAllVideos();
  }, []);

  useEffect(() => {
    setAllVideos((prev) => {
      if (prev.length === 0) return videos;
      const byId = new Map(prev.map((v) => [v.id, v]));
      for (const v of videos) byId.set(v.id, v);
      return [...byId.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    });
  }, [videos]);

  const artistOptions = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const v of allVideos) {
      if (!v.artist) continue;
      const set = map.get(v.artist) || new Set<string>();
      for (const al of v.artistAliases || []) set.add(al);
      map.set(v.artist, set);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, aliases]) => ({
        name,
        label: aliases.size > 0 ? `${name} (${[...aliases].join(', ')})` : name,
      }));
  }, [allVideos]);

  const genreOptions = useMemo(() => {
    const set = new Set<string>();
    for (const v of allVideos) {
      if (v.genre && v.genre !== 'Other') set.add(v.genre);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [allVideos]);

  const { musicCount, liveCount, filtered } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rangeDays = DATE_RANGES.find((r) => r.id === dateRange)?.days ?? null;
    const cutoffDate =
      rangeDays !== null
        ? new Date(Date.now() - rangeDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
        : null;

    const base = allVideos.filter((v) => {
      if (cutoffDate && v.date < cutoffDate) return false;
      if (artistFilter !== 'all' && v.artist !== artistFilter) return false;
      if (genreFilter !== 'all' && v.genre !== genreFilter) return false;
      if (
        q &&
        !`${v.title} ${v.artist} ${(v.artistAliases || []).join(' ')} ${v.channelName} ${v.genre || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });

    let live = 0;
    let music = 0;
    for (const v of base) {
      if (isLiveVideo(v.title)) live++;
      else music++;
    }

    const catFiltered =
      category === 'all'
        ? base
        : base.filter((v) => (category === 'live' ? isLiveVideo(v.title) : !isLiveVideo(v.title)));

    const sorted = [...catFiltered].sort((a, b) => {
      if (sortBy === 'oldest') return a.publishedAt.localeCompare(b.publishedAt);
      if (sortBy === 'artist') return a.artist.localeCompare(b.artist) || b.publishedAt.localeCompare(a.publishedAt);
      if (sortBy === 'rating') return b.rating - a.rating || b.publishedAt.localeCompare(a.publishedAt);
      if (sortBy === 'duration') return (b.durationSeconds || 0) - (a.durationSeconds || 0);
      return b.publishedAt.localeCompare(a.publishedAt);
    });

    return { musicCount: music, liveCount: live, filtered: sorted };
  }, [allVideos, search, dateRange, artistFilter, genreFilter, category, sortBy]);

  async function handleSyncVideos() {
    setSyncing(true);
    try {
      const res = await api.triggerSync('youtube');
      onNotify?.(`YouTube sync: checked ${res.processed}, found ${res.found} new`);
      await loadAllVideos();
      onDataChanged?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'YouTube sync failed');
    } finally {
      setSyncing(false);
    }
  }

  function handleHide(video: FeedVideo) {
    setAllVideos((prev) => prev.filter((v) => v.id !== video.id));
    onHideVideo(video);
  }

  function resetFilters() {
    setCategory('all');
    setArtistFilter('all');
    setGenreFilter('all');
    setSortBy('newest');
    setDateRange('all');
  }

  const activeChips: Array<{ label: string; onClear: () => void }> = [];
  if (category !== 'all') {
    activeChips.push({
      label: category === 'live' ? 'Live Videos' : 'Music Videos',
      onClear: () => setCategory('all'),
    });
  }
  if (genreFilter !== 'all') activeChips.push({ label: genreFilter, onClear: () => setGenreFilter('all') });
  if (artistFilter !== 'all') activeChips.push({ label: artistFilter, onClear: () => setArtistFilter('all') });
  if (dateRange !== 'all') {
    const lbl = DATE_RANGES.find((r) => r.id === dateRange)?.label || dateRange;
    activeChips.push({ label: `Last ${lbl}`, onClear: () => setDateRange('all') });
  }
  if (sortBy !== 'newest') activeChips.push({ label: `Sort: ${sortBy}`, onClear: () => setSortBy('newest') });
  const activeFilterCount = activeChips.length;

  return (
    <div className="space-y-3.5 md:space-y-4">
      <div className="flex items-center justify-between gap-2 md:flex-wrap md:items-end md:gap-4 pt-0.5">
        <div className="flex items-center gap-3 min-w-0">
          {switcherSlot || (
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text)]">
              Music <span className="text-[var(--brand)]">Videos</span>
            </h1>
          )}
          <span className="hidden lg:inline font-mono-num text-xs text-[var(--text-muted)]">
            {filtered.length} videos
          </span>
        </div>

        {isAdmin && (
          <>
            {/* Mobile Sync */}
            <button
              type="button"
              disabled={syncing}
              onClick={handleSyncVideos}
              aria-label="Sync videos"
              className="md:hidden w-9 h-9 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] flex items-center justify-center cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 text-[var(--brand)] ${syncing ? 'animate-spin' : ''}`} />
            </button>

            {/* Desktop Sync */}
            <div className="hidden md:flex items-center gap-3">
              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncVideos}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)] text-xs font-semibold text-[var(--text)] transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-[var(--brand)]' : 'text-[var(--brand)]'}`} />
                {syncing ? 'Syncing…' : 'Sync videos'}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Always-visible category pills (Music Videos / Live Videos) */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'all', label: `All (${musicCount + liveCount})` },
            { id: 'music', label: `Music Videos (${musicCount})` },
            { id: 'live', label: `Live Videos (${liveCount})` },
          ] as const
        ).map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
              category === c.id
                ? c.id === 'live'
                  ? 'bg-[var(--live)]/15 border-[var(--live)]/50 text-[var(--live)] font-bold'
                  : 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)] font-bold'
                : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Mobile Row 2: Pill Search + Filter Drawer Button */}
      <div className="md:hidden flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search videos or channels…"
            className="w-full h-9 rounded-full border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]/70 focus:border-[var(--brand)] focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setFilterSheetOpen(true)}
          className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-bold border transition cursor-pointer ${
            activeFilterCount > 0
              ? 'bg-[var(--brand-soft)] border-[var(--brand)]/60 text-[var(--brand)]'
              : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text)]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span className="font-mono-num text-[10px] px-1.5 py-0.2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)]">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      {/* Mobile Active Chips */}
      {activeChips.length > 0 && (
        <div className="md:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {activeChips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.onClear}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface-raised)] border border-[var(--border-strong)] text-[11px] font-semibold text-[var(--text)] cursor-pointer"
            >
              <span>{chip.label}</span>
              <X className="w-3 h-3 text-[var(--text-muted)]" />
            </button>
          ))}
          <span className="ml-auto shrink-0 font-mono-num text-[11px] text-[var(--text-muted)] pl-1">
            {filtered.length}
          </span>
        </div>
      )}

      {/* Desktop Inline Filters */}
      <div className="hidden md:block space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <div className="flex flex-col lg:flex-row gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search videos or channels…"
              className="w-full h-9 rounded-full border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3.5 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--brand)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={artistFilter}
              onChange={(e) => setArtistFilter(e.target.value)}
              aria-label="Filter by artist"
              className="h-9 px-3 rounded-full bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
            >
              <option value="all">All artists</option>
              {artistOptions.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.label}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
              aria-label="Sort videos"
              className="h-9 px-3 rounded-full bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="artist">Artist A–Z</option>
              <option value="rating">Highest rated</option>
              <option value="duration">Longest</option>
            </select>

            <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-[var(--bg)] border border-[var(--border)]" role="group" aria-label="Date range">
              {DATE_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setDateRange(r.id)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                    dateRange === r.id
                      ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {genreOptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border)]">
            <button
              type="button"
              onClick={() => setGenreFilter('all')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                genreFilter === 'all'
                  ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)]'
                  : 'bg-[var(--bg)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              All genres
            </button>
            {genreOptions.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGenreFilter(g)}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                  genreFilter === g
                    ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)]'
                    : 'bg-[var(--bg)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
          <p className="text-sm font-semibold text-[var(--text)]">No videos found</p>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            {isAdmin
              ? 'Try adjusting your filters or click Sync videos above to pull recent uploads.'
              : 'Try adjusting your filters, or check back after the next automatic sync.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((v) => (
            <VideoCard key={v.id} video={v} onRate={onRate} onHide={handleHide} />
          ))}
        </div>
      )}

      {/* Mobile Bottom Filter Sheet */}
      {filterSheetOpen && (
        <div
          className="md:hidden fixed inset-0 z-[70] flex flex-col justify-end bg-black/70 backdrop-blur-sm"
          onClick={() => setFilterSheetOpen(false)}
        >
          <div
            className="rounded-t-3xl bg-[var(--surface)] border-t border-[var(--border-strong)] p-5 space-y-4 max-h-[82dvh] overflow-y-auto sheet-up safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-[var(--border-strong)] mx-auto" />
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-extrabold text-[var(--text)]">Filter Videos</h2>
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
              >
                Reset all
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Category</p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${musicCount + liveCount})` },
                    { id: 'music', label: `Music (${musicCount})` },
                    { id: 'live', label: `Live (${liveCount})` },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                      category === c.id
                        ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)] font-bold'
                        : 'bg-[var(--bg)] border-[var(--border)] text-[var(--text-muted)]'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            {genreOptions.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--text-muted)]">Genre</p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setGenreFilter('all')}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                      genreFilter === 'all'
                        ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)] font-bold'
                        : 'bg-[var(--bg)] border-[var(--border)] text-[var(--text-muted)]'
                    }`}
                  >
                    All genres
                  </button>
                  {genreOptions.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGenreFilter(g)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                        genreFilter === g
                          ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)] font-bold'
                          : 'bg-[var(--bg)] border-[var(--border)] text-[var(--text-muted)]'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">Artist</span>
                <select
                  value={artistFilter}
                  onChange={(e) => setArtistFilter(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
                >
                  <option value="all">All artists</option>
                  {artistOptions.map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">Sort</span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortMode)}
                  className="w-full h-9 px-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
                >
                  <option value="newest">Newest</option>
                  <option value="oldest">Oldest</option>
                  <option value="artist">Artist A–Z</option>
                  <option value="rating">Highest rated</option>
                  <option value="duration">Longest</option>
                </select>
              </label>
            </div>

            <div className="inline-flex rounded-full bg-[var(--bg)] border border-[var(--border)] p-0.5">
              {DATE_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setDateRange(r.id)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                    dateRange === r.id ? 'bg-[var(--brand)] text-[var(--brand-ink)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setFilterSheetOpen(false)}
              className="w-full py-3 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer"
            >
              Show {filtered.length} video{filtered.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
