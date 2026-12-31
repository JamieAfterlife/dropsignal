import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Plus, RefreshCw, Search, SlidersHorizontal, Video, X } from 'lucide-react';
import { api } from '../api';
import type { BandSetItem, BandSetsPayload } from '../types';
import { BandSetCard } from './BandSetCard';
import { BandSmartAddPanel } from './BandSmartAddPanel';

interface BandSetsTabProps {
  switcherSlot?: ReactNode;
  subNavSlot?: ReactNode;
  onRate: (itemId: string, rating: number, snapshot: Record<string, unknown>) => void;
  onOpenManage: () => void;
  isAdmin?: boolean;
  onNotify: (msg: string, undo?: () => void) => void;
}

type GroupByMode = 'date' | 'genre' | 'artist' | 'festival';
type DateRangeId = '1w' | '1m' | '1y' | 'all';

const DATE_RANGE_OPTIONS: Array<{ id: DateRangeId; label: string; days: number }> = [
  { id: '1w', label: '1W', days: 7 },
  { id: '1m', label: '1M', days: 30 },
  { id: '1y', label: '1Y', days: 365 },
  { id: 'all', label: 'All', days: 0 },
];

export function BandSetsTab({ switcherSlot, subNavSlot, onRate, onOpenManage, isAdmin = true, onNotify }: BandSetsTabProps) {
  const [data, setData] = useState<BandSetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [showSmartAdd, setShowSmartAdd] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [groupBy, setGroupBy] = useState<GroupByMode>('date');
  const [dateRange, setDateRange] = useState<DateRangeId>('all');
  const [genreFilter, setGenreFilter] = useState<string>('all');
  const [festivalFilter, setFestivalFilter] = useState<string>('all');
  const [artistFilter, setArtistFilter] = useState<string>('all');

  const load = useCallback(async () => {
    try {
      const payload = await api.getBandSets();
      setData(payload);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Band Sets');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await api.triggerSync('band_sets');
      await load();
      onNotify(`Band Sets synced — ${res.found} new pro-shot set${res.found === 1 ? '' : 's'} found`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Band Sets sync failed');
    } finally {
      setSyncing(false);
    }
  }

  async function handleLoadStarters() {
    setSyncing(true);
    try {
      const res = await api.loadStarterBandChannels();
      await load();
      onNotify(`Added ${res.added} approved pro-shot channels (including aliveproduction.nz)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add starter channels');
    } finally {
      setSyncing(false);
    }
  }

  async function handleHide(set: BandSetItem) {
    setData((prev) => (prev ? { ...prev, sets: prev.sets.filter((s) => s.id !== set.id) } : prev));
    await api.hideBandSet(set.id);
    onNotify(`Hidden "${set.title}"`, async () => {
      await api.unhideBandSet(set.id);
      load();
    });
  }

  async function handleRateLocal(itemId: string, rating: number, snapshot: Record<string, unknown>) {
    setData((prev) =>
      prev ? { ...prev, sets: prev.sets.map((s) => (s.itemId === itemId ? { ...s, rating } : s)) } : prev,
    );
    onRate(itemId, rating, snapshot);
  }

  function resetFilters() {
    setGenreFilter('all');
    setFestivalFilter('all');
    setArtistFilter('all');
    setDateRange('all');
    setGroupBy('date');
  }

  const genres = useMemo(() => {
    const s = new Set<string>();
    for (const item of data?.sets || []) {
      if (item.genre) s.add(item.genre);
    }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [data?.sets]);

  const festivals = useMemo(() => {
    const s = new Set<string>();
    for (const item of data?.sets || []) {
      if (item.festival) s.add(item.festival);
    }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [data?.sets]);

  const artists = useMemo(() => {
    const s = new Set<string>();
    for (const item of data?.sets || []) {
      for (const a of item.matchedArtists) s.add(a);
    }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [data?.sets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rangeDays = DATE_RANGE_OPTIONS.find((o) => o.id === dateRange)?.days || 0;
    const cutoffMs = rangeDays > 0 ? Date.now() - rangeDays * 24 * 60 * 60 * 1000 : 0;
    return (data?.sets || []).filter((s) => {
      if (cutoffMs > 0) {
        const pubMs = Date.parse(s.publishedAt || s.date);
        if (!Number.isFinite(pubMs) || pubMs < cutoffMs) return false;
      }
      if (genreFilter !== 'all' && s.genre !== genreFilter) return false;
      if (festivalFilter !== 'all' && s.festival !== festivalFilter) return false;
      if (artistFilter !== 'all' && !s.matchedArtists.includes(artistFilter)) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.matchedArtists.some((a) => a.toLowerCase().includes(q)) ||
        (s.festival || '').toLowerCase().includes(q) ||
        s.channelName.toLowerCase().includes(q)
      );
    });
  }, [data?.sets, query, dateRange, genreFilter, festivalFilter, artistFilter]);

  const grouped = useMemo(() => {
    const map = new Map<string, BandSetItem[]>();
    const push = (k: string, item: BandSetItem) => {
      const list = map.get(k) || [];
      list.push(item);
      map.set(k, list);
    };
    for (const s of filtered) {
      if (groupBy === 'date') push(s.date.slice(0, 7) || 'Unknown', s);
      else if (groupBy === 'genre') push(s.genre || 'Other', s);
      else if (groupBy === 'artist') {
        if (s.matchedArtists.length === 0) push(s.channelName, s);
        else for (const a of s.matchedArtists) push(a, s);
      } else push(s.festival || 'Other Shows', s);
    }
    const entries = [...map.entries()];
    if (groupBy === 'date') entries.sort((a, b) => b[0].localeCompare(a[0]));
    else entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    return entries;
  }, [filtered, groupBy]);

  const activeChips: Array<{ label: string; onClear: () => void }> = [];
  if (genreFilter !== 'all') activeChips.push({ label: genreFilter, onClear: () => setGenreFilter('all') });
  if (festivalFilter !== 'all') activeChips.push({ label: festivalFilter, onClear: () => setFestivalFilter('all') });
  if (artistFilter !== 'all') activeChips.push({ label: artistFilter, onClear: () => setArtistFilter('all') });
  if (dateRange !== 'all') {
    const lbl = DATE_RANGE_OPTIONS.find((o) => o.id === dateRange)?.label || dateRange;
    activeChips.push({ label: `Last ${lbl}`, onClear: () => setDateRange('all') });
  }
  if (groupBy !== 'date') activeChips.push({ label: `By ${groupBy}`, onClear: () => setGroupBy('date') });
  const activeFilterCount = activeChips.length;

  if (loading) {
    return <div className="py-12 text-center text-sm text-[var(--text-muted)]">Loading Band Full Sets…</div>;
  }

  return (
    <div className="space-y-3.5 md:space-y-4">
      {/* Row 1: Compact Switcher + Icon Actions on mobile */}
      <div className="flex items-center justify-between gap-2 md:flex-wrap md:items-end md:gap-4 pt-0.5">
        <div className="flex items-center gap-3 min-w-0">
          {switcherSlot || (
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text)]">
              Band <span className="text-[var(--brand)]">Sets</span>
            </h1>
          )}
          <span className="hidden lg:inline text-xs text-[var(--text-muted)]">
            {data?.channels.filter((c) => c.enabled).length || 0} pro-shot channels ·{' '}
            <span className="font-mono-num text-[var(--text)] font-semibold">{filtered.length}</span> sets
          </span>
        </div>

        {isAdmin && (
          <>
            {/* Mobile icons */}
            <div className="flex md:hidden items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowSmartAdd((v) => !v)}
                aria-label="Smart Add band or set"
                className="w-9 h-9 rounded-full bg-[var(--brand-soft)] border border-[var(--brand)]/40 text-[var(--brand)] flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                aria-label="Sync band sets"
                className="w-9 h-9 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] flex items-center justify-center cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 text-[var(--brand)] ${syncing ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onOpenManage}
                aria-label="Manage band set channels"
                className="w-9 h-9 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] flex items-center justify-center cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            </div>

            {/* Desktop buttons */}
            <div className="hidden md:flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSmartAdd((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--brand)]/45 bg-[var(--brand-soft)] hover:bg-[var(--brand)]/20 text-xs font-semibold text-[var(--brand)] cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Smart Add
              </button>
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)]/60 text-xs font-semibold text-[var(--text)] cursor-pointer disabled:opacity-60 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[var(--brand)] ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing…' : 'Sync band sets'}
              </button>
              <button
                type="button"
                onClick={onOpenManage}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Manage Channels
              </button>
            </div>
          </>
        )}
      </div>

      {subNavSlot}

      {showSmartAdd && (
        <BandSmartAddPanel
          onCommitted={() => {
            setShowSmartAdd(false);
            load();
          }}
          onNotify={onNotify}
        />
      )}

      {/* Mobile Row 2: Pill Search + Filter Drawer Trigger */}
      <div className="md:hidden flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search bands, festivals…"
            className="w-full h-9 pl-9 pr-3 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]/70 focus:outline-none focus:border-[var(--brand)]"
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

      {/* Mobile active chips */}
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
            {filtered.length} sets
          </span>
        </div>
      )}

      {/* Desktop Inline Filters */}
      <div className="hidden md:block space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search bands, festivals, or channels…"
              className="w-full h-9 pl-9 pr-3.5 rounded-full bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={festivalFilter}
              onChange={(e) => setFestivalFilter(e.target.value)}
              className="h-9 px-3 rounded-full bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
            >
              <option value="all">All festivals</option>
              {festivals.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>

            <select
              value={artistFilter}
              onChange={(e) => setArtistFilter(e.target.value)}
              className="h-9 px-3 rounded-full bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
            >
              <option value="all">All artists</option>
              {artists.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>

            <div className="inline-flex rounded-full bg-[var(--bg)] border border-[var(--border)] p-0.5" role="group" aria-label="Date range">
              {DATE_RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateRange(opt.id)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                    dateRange === opt.id
                      ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-full bg-[var(--bg)] border border-[var(--border)] p-0.5">
              {(['date', 'genre', 'artist', 'festival'] as GroupByMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setGroupBy(mode)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold capitalize transition cursor-pointer ${
                    groupBy === mode
                      ? 'bg-[var(--surface-raised)] text-[var(--text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {genres.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setGenreFilter('all')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                genreFilter === 'all'
                  ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)] font-bold'
                  : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              All genres
            </button>
            {genres.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGenreFilter(g)}
                className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                  genreFilter === g
                    ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)] font-bold'
                    : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)]/60 py-14 px-6 text-center space-y-3">
          <Video className="w-8 h-8 text-[var(--brand)] mx-auto opacity-80" />
          <h2 className="font-display text-lg font-bold text-[var(--text)]">No pro-shot band sets yet</h2>
          <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
            Load the approved pro-shot starter pack (including <strong>aliveproduction.nz</strong>, ARTE Concert,
            WackenTV, hate5six, Resurrection Fest, KEXP, and Audiotree) to track full concerts for your followed artists.
          </p>
          {isAdmin && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {(data?.channels.length || 0) === 0 && (
                <button
                  type="button"
                  onClick={handleLoadStarters}
                  disabled={syncing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {syncing ? 'Loading…' : 'Load Approved Starter Pack (16 channels)'}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenManage}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[var(--border)] bg-[var(--surface)] text-xs font-semibold text-[var(--text)] hover:border-[var(--brand)]/60 cursor-pointer"
            >
              Manage Channels
            </button>
          </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {grouped.map(([groupLabel, items]) => (
            <section key={groupLabel} className="space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-1.5">
                <h2 className="font-display text-base font-bold text-[var(--text)]">{groupLabel}</h2>
                <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {items.length} set{items.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {items.map((set) => (
                  <BandSetCard
                    key={`${groupLabel}-${set.id}`}
                    set={set}
                    onRate={handleRateLocal}
                    onHide={handleHide}
                    onFilterByGenre={(g) => setGenreFilter(g)}
                    onFilterByFestival={(f) => setFestivalFilter(f)}
                  />
                ))}
              </div>
            </section>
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
              <h2 className="font-display text-base font-extrabold text-[var(--text)]">Filter &amp; Group Band Sets</h2>
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
              >
                Reset all
              </button>
            </div>

            {genres.length > 0 && (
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
                  {genres.map((g) => (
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
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">Festival</span>
                <select
                  value={festivalFilter}
                  onChange={(e) => setFestivalFilter(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
                >
                  <option value="all">All festivals</option>
                  {festivals.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">Artist</span>
                <select
                  value={artistFilter}
                  onChange={(e) => setArtistFilter(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
                >
                  <option value="all">All artists</option>
                  {artists.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="inline-flex rounded-full bg-[var(--bg)] border border-[var(--border)] p-0.5">
              {DATE_RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateRange(opt.id)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                    dateRange === opt.id ? 'bg-[var(--brand)] text-[var(--brand-ink)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">Group by</span>
              <div className="grid grid-cols-4 gap-1.5">
                {(['date', 'genre', 'artist', 'festival'] as GroupByMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setGroupBy(mode)}
                    className={`py-1.5 rounded-full text-xs font-semibold capitalize border cursor-pointer ${
                      groupBy === mode
                        ? 'bg-[var(--surface-raised)] border-[var(--border-strong)] text-[var(--text)]'
                        : 'bg-[var(--bg)] border-[var(--border)] text-[var(--text-muted)]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setFilterSheetOpen(false)}
              className="w-full py-3 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer"
            >
              Show {filtered.length} set{filtered.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
