import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, Bookmark, Calendar, CalendarDays, ChevronDown, ChevronUp, ExternalLink, EyeOff, Image as ImageIcon, LayoutGrid, MapPin, Maximize2, Pencil, Plus, RefreshCw, Search, Ticket, Users } from 'lucide-react';
import { api } from '../api';
import { ConcertEditModal } from '../components/ConcertEditModal';
import { ConcertPosterModal } from '../components/ConcertPosterModal';
import { ConcertsCalendar } from '../components/ConcertsCalendar';
import { CONCERT_LOCATIONS, findConcertLocation } from '../concertLocations';
import { useDateFormat } from '../dateFormat';
import type { ConcertItem } from '../types';

interface ConcertsViewProps {
  concertCity?: string;
  concertRegion?: string;
  concertCountry?: string;
  preferArtMode?: boolean;
  isAdmin?: boolean;
  onNotify: (msg: string, undo?: () => void) => void;
  onDataChanged: () => void;
}

const SOURCE_LABELS: Record<string, string> = {
  undertheradar: 'Under The Radar',
  moshtix: 'Moshtix',
  powerstation: 'Powerstation',
  galatos: 'Galatos',
  sparkarena: 'Spark Arena',
  tuningfork: 'Tuning Fork',
  edenpark: 'Eden Park',
  aucklandstadiums: 'Auckland Stadiums',
  trustsarena: 'The Trusts Arena',
  meownui: 'Meow Nui',
  skystadium: 'Hnry Stadium',
  totarastreet: 'Totara Street',
  dunedinvenues: 'Dunedin Venues',
  valhalla: 'Valhalla',
  neckofthewoods: 'Neck of the Woods',
  studio: 'Studio',
  bigfan: 'Big Fan',
  flicket: 'Flicket',
  oztix: 'Oztix',
  thetivoli: 'The Tivoli',
  fortitudemusichall: 'Fortitude Music Hall',
  thetriffid: 'The Triffid',
  crowbar: 'Crowbar',
  forummelbourne: 'Forum Melbourne',
  cornerhotel: 'Corner Hotel',
  northcotetheatre: 'Northcote Theatre',
  thecroxton: 'The Croxton',
  '170russell': '170 Russell',
  palaistheatre: 'Palais Theatre',
  enmoretheatre: 'Enmore Theatre',
  metrotheatre: 'Metro Theatre',
  oxfordartfactory: 'Oxford Art Factory',
  hordernpavilion: 'Hordern Pavilion',
  roundhouse: 'Roundhouse',
  astortheatre: 'Astor Theatre',
  freosocial: 'Freo.Social',
  metrocity: 'Metro City',
  thegov: 'The Gov',
  hindleystmh: 'Hindley St Music Hall',
  odeontheatre: 'Odeon Theatre',
  thebaso: 'The Baso',
  festivalhall: 'Festival Hall',
  anitastheatre: "Anita's Theatre",
  destroyalllines: 'Destroy All Lines',
  laneway: 'Laneway',
  musicfestivalsaustralia: 'Music Festivals AU',
  untitledgroup: 'Untitled Group',
  tmrw: 'TMRW Music',
  metropolistouring: 'Metropolis Touring',
  swdpresents: 'SWD Presents',
  frontiertouring: 'Frontier Touring',
  goodvibes: 'Goodvibes',
  thephoenix: 'ThePhoenix.au',
  yourmate: 'Your Mate Bookings',
  tegdainty: 'TEG Dainty',
  trademarklive: 'Trademark Live',
  officialfestival: 'Official Site',
  eventfinda: 'Eventfinda',
  ticketmaster: 'Ticketmaster',
  manual: 'Manual',
};

function isFestivalConcert(c: ConcertItem): boolean {
  const titleCheck = c.title.replace(/\bfestival\s+(?:hall|theatre|theater|centre|center)\b/gi, '');
  return c.id.startsWith('festival:') || /\b(?:festival|fest)\b/i.test(titleCheck);
}

function splitLineupNames(lineup: string, title?: string): string[] {
  const titleNorm = (title || '').trim().toLowerCase();
  return [
    ...new Set(
      lineup
        .split(/\s*(?:,|·|\||\n|\s\+\s)\s*/g)
        .map((s) => s.trim())
        .filter((s) => s && (!titleNorm || s.toLowerCase() !== titleNorm)),
    ),
  ];
}

export function ConcertsView({
  concertCity = 'Auckland',
  concertRegion = 'North Island',
  concertCountry = 'NZ',
  preferArtMode = false,
  isAdmin = true,
  onNotify,
  onDataChanged,
}: ConcertsViewProps) {
  const { formatDateRange } = useDateFormat();
  const homeCountry: 'NZ' | 'AU' = concertCountry.toUpperCase() === 'AU' ? 'AU' : 'NZ';
  const [viewCountry, setViewCountry] = useState<'NZ' | 'AU'>(homeCountry);
  const [travelCity, setTravelCity] = useState('');
  const [concerts, setConcerts] = useState<ConcertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [locationScope, setLocationScope] = useState<'city' | 'region' | 'country'>('country');
  const [trackedOnly, setTrackedOnly] = useState(true);
  const [festivalsOnly, setFestivalsOnly] = useState(false);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [selectedGenre, setSelectedGenre] = useState('all');
  const [sortBy, setSortBy] = useState<'date' | 'genre'>('date');
  const [search, setSearch] = useState('');
  const [editingConcert, setEditingConcert] = useState<ConcertItem | null | undefined>(undefined);
  const [posterConcert, setPosterConcert] = useState<ConcertItem | null>(null);
  const [expandedLineups, setExpandedLineups] = useState<Set<string>>(() => new Set());
  const [viewMode, setViewMode] = useState<'cards' | 'posters' | 'calendar'>(() => {
    const saved = localStorage.getItem('ds:concertViewMode');
    if (saved === 'posters' || saved === 'calendar') return saved;
    return 'cards';
  });
  const [artMode, setArtMode] = useState<boolean>(preferArtMode);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const lastPointerTouchRef = useRef(false);

  useEffect(() => {
    setArtMode(preferArtMode);
    setRevealedId(null);
  }, [preferArtMode]);

  function setConcertViewMode(next: 'cards' | 'posters' | 'calendar') {
    if (next === 'posters' && viewMode === 'posters') {
      setArtMode((v) => !v);
      setRevealedId(null);
      return;
    }
    setViewMode(next);
    setRevealedId(null);
    localStorage.setItem('ds:concertViewMode', next);
  }

  const isTravelingCountry = viewCountry !== homeCountry;
  const viewLocations = useMemo(
    () => CONCERT_LOCATIONS.filter((l) => l.country === viewCountry),
    [viewCountry],
  );

  function switchViewCountry(next: 'NZ' | 'AU') {
    if (next === viewCountry) return;
    setViewCountry(next);
    setTravelCity('');
    setLocationScope('country');
  }

  function toggleLineup(id: string) {
    setExpandedLineups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function load(country: 'NZ' | 'AU' = viewCountry) {
    setLoading(true);
    try {
      const res = await api.getConcerts(country);
      setConcerts(res.concerts);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setViewCountry(homeCountry);
    setTravelCity('');
    setLocationScope('country');
  }, [homeCountry]);

  useEffect(() => {
    load(viewCountry);
  }, [viewCountry]);

  async function handleScanConcerts() {
    setSyncing(true);
    const isAu = viewCountry === 'AU';
    const batches = isAu
      ? [
          { job: 'concerts_au_aggregators' as const, label: 'Moshtix AU, Frontier & Eventfinda' },
          { job: 'concerts_au_promoters' as const, label: 'Untitled Group & Destroy All Lines (1/2)' },
          { job: 'concerts_au_promoters_2' as const, label: 'Destroy All Lines (2/2)' },
          { job: 'concerts_au_venues_east' as const, label: 'Live Nation AU & flagship venues' },
          { job: 'concerts_au_venues_tickets' as const, label: 'Eventfinda & Moshtix AU venues' },
          { job: 'concerts_au_venues_other' as const, label: 'Music Festivals AU & regional cities' },
          { job: 'concerts_au_festivals' as const, label: 'Laneway & AU festival lineups' },
          { job: 'concerts_au_promoters_indie' as const, label: 'SWD, Phoenix & Your Mate' },
        ]
      : [
          { job: 'concerts_nz_aggregators' as const, label: 'aggregators & Flicket' },
          { job: 'concerts_nz_eventfinda' as const, label: 'Eventfinda' },
          { job: 'concerts_nz_venues' as const, label: 'venues & festivals' },
          { job: 'concerts_nz_promoters' as const, label: 'promoters & official festivals' },
        ];
    setSyncProgress(`Scanning ${viewCountry} gigs (1/${batches.length})…`);
    try {
      let totalProcessed = 0;
      let totalFound = 0;
      const failedLabels: string[] = [];

      for (let i = 0; i < batches.length; i++) {
        setSyncProgress(`Scanning ${viewCountry} gigs (${i + 1}/${batches.length}: ${batches[i].label})…`);
        try {
          const res = await api.triggerSync(batches[i].job);
          totalProcessed += res.processed;
          totalFound += res.found;
        } catch {
          failedLabels.push(batches[i].label);
        }
      }

      const failSuffix = failedLabels.length > 0 ? ` (${failedLabels.length} batch failed: ${failedLabels.join(', ')})` : '';
      onNotify(`${viewCountry} Gigs: scanned ${totalProcessed} events, matched ${totalFound} new${failSuffix}`);
      await load(viewCountry);
      onDataChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Concert scan failed');
    } finally {
      setSyncing(false);
      setSyncProgress(null);
    }
  }

  async function handleToggleWatchlist(c: ConcertItem) {
    const next = !c.watchlisted;
    setConcerts((prev) => prev.map((item) => (item.id === c.id ? { ...item, watchlisted: next } : item)));
    setPosterConcert((prev) => (prev && prev.id === c.id ? { ...prev, watchlisted: next } : prev));
    try {
      await api.setConcertWatchlist(c.id, next);
      onNotify(next ? `Added "${c.title}" to Watchlist` : `Removed "${c.title}" from Watchlist`);
    } catch (err) {
      setConcerts((prev) => prev.map((item) => (item.id === c.id ? { ...item, watchlisted: !next } : item)));
      setPosterConcert((prev) => (prev && prev.id === c.id ? { ...prev, watchlisted: !next } : prev));
      onNotify(err instanceof Error ? err.message : 'Failed to update watchlist');
    }
  }

  async function handleHide(c: ConcertItem) {
    setConcerts((prev) => prev.filter((item) => item.id !== c.id));
    await api.hideConcert(c.id);
    onNotify(`Hidden "${c.title}"`, async () => {
      await api.unhideConcert(c.id);
      load();
      onDataChanged();
    });
    onDataChanged();
  }

  function handleConcertSaved(saved: ConcertItem, mode: 'created' | 'updated' | 'unlocked') {
    setConcerts((prev) => {
      const exists = prev.some((c) => c.id === saved.id);
      const next = exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [...prev, saved];
      return next.sort((a, b) => a.date.localeCompare(b.date));
    });
    setEditingConcert(undefined);
    onNotify(
      mode === 'created'
        ? `Added "${saved.title}"`
        : mode === 'unlocked'
          ? `Unlocked "${saved.title}" for scraper updates`
          : `Saved edits to "${saved.title}"`,
    );
    onDataChanged();
  }

  const watchlistCount = useMemo(() => concerts.filter((c) => Boolean(c.watchlisted)).length, [concerts]);

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    for (const c of concerts) {
      const list = c.genres && c.genres.length > 0 ? c.genres : c.genre ? [c.genre] : [];
      for (const g of list) {
        if (g && g !== 'Other') set.add(g);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [concerts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const cityLower = concertCity.trim().toLowerCase();
    const regionLower = concertRegion.trim().toLowerCase();
    const cityAliases = findConcertLocation(concertCity)?.aliases || [];
    const list = concerts.filter((c) => {
      if (watchlistOnly) {
        if (!c.watchlisted) return false;
      } else if (trackedOnly && c.matchedArtists.length === 0) {
        return false;
      }
      if (festivalsOnly && !isFestivalConcert(c)) return false;
      if (selectedGenre !== 'all') {
        const cGenres = c.genres && c.genres.length > 0 ? c.genres : c.genre ? [c.genre] : [];
        if (!cGenres.includes(selectedGenre)) return false;
      }
      if (travelCity) {
        const travelLower = travelCity.trim().toLowerCase();
        const travelAliases = findConcertLocation(travelCity)?.aliases || [];
        const cCity = c.city.toLowerCase();
        const matchesTravel = cCity.includes(travelLower) || travelAliases.some((a) => cCity.includes(a));
        if (!matchesTravel) return false;
      } else if (!isTravelingCountry) {
        if (locationScope === 'city') {
          const cCity = c.city.toLowerCase();
          const matchesCity = cCity.includes(cityLower) || cityAliases.some((a) => cCity.includes(a));
          if (!matchesCity) return false;
        } else if (locationScope === 'region') {
          if (!c.region.toLowerCase().includes(regionLower)) return false;
        }
      }
      if (
        q &&
        !`${c.title} ${c.lineup || ''} ${c.matchedArtists.join(' ')} ${c.venue} ${c.city} ${(c.genres || []).join(' ')} ${c.genre || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
    if (sortBy === 'genre') {
      return [...list].sort((a, b) => {
        const ga = a.genre && a.genre !== 'Other' ? a.genre : 'zzz';
        const gb = b.genre && b.genre !== 'Other' ? b.genre : 'zzz';
        return ga.localeCompare(gb) || a.date.localeCompare(b.date);
      });
    }
    return list;
  }, [concerts, locationScope, travelCity, isTravelingCountry, concertCity, concertRegion, trackedOnly, festivalsOnly, watchlistOnly, selectedGenre, sortBy, search]);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text)] leading-none">
              {viewCountry} <span className="text-[var(--brand)]">Concerts</span>
            </h1>
            {isTravelingCountry && (
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-muted)]">
                Travel view · Home: {concertCity}
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-2 line-clamp-1">
            {viewCountry === 'AU'
              ? 'Music Festivals AU · Laneway · Untitled Group · Destroy All Lines · The Tivoli · Forum · Enmore · +7 venues'
              : 'Under The Radar · Moshtix · Eventfinda · Powerstation · Spark Arena · Meow Nui · +9 venues'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center p-0.5 rounded-full border border-[var(--border)] bg-[var(--surface)]"
            role="group"
            aria-label="Concert layout view"
          >
            {(
              [
                { id: 'cards', label: 'Cards', icon: LayoutGrid },
                { id: 'posters', label: 'Posters', icon: ImageIcon },
                { id: 'calendar', label: 'Calendar', icon: CalendarDays },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const isArtActive = opt.id === 'posters' && viewMode === 'posters' && artMode;
              const title =
                opt.id === 'posters'
                  ? isArtActive
                    ? 'Art Mode active — click Posters again to show all text'
                    : 'Posters view — click again for Art Mode'
                  : `${opt.label} view`;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setConcertViewMode(opt.id)}
                  aria-pressed={viewMode === opt.id}
                  title={title}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    viewMode === opt.id
                      ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-bold'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{isArtActive ? 'Posters · Art' : opt.label}</span>
                </button>
              );
            })}
          </div>
          <div
            className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5"
            role="group"
            aria-label="Browse country"
          >
            {(['NZ', 'AU'] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => switchViewCountry(code)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                  viewCountry === code
                    ? 'bg-[var(--text)] text-[var(--bg)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
                title={code === homeCountry ? `Hometown country (${concertCity})` : `Browse ${code} gigs (travel view — won't affect regular scans)`}
              >
                {code}
              </button>
            ))}
          </div>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setEditingConcert(null)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] text-xs font-semibold hover:border-[var(--border-strong)] transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add gig
              </button>
              <button
                type="button"
                onClick={handleScanConcerts}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold hover:opacity-90 active:scale-[0.99] transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? syncProgress || `Scanning ${viewCountry} gigs…` : `Scan ${viewCountry} gigs`}
              </button>
            </>
          )}
        </div>
      </header>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search artist, venue, city, or genre…"
            className="w-full h-9 rounded-full border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTrackedOnly((v) => !v)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
              trackedOnly
                ? 'bg-[var(--brand)] text-[var(--brand-ink)] border-[var(--brand)]'
                : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)]'
            }`}
          >
            {trackedOnly ? 'Tracked artists' : 'All venue shows'}
          </button>

          <button
            type="button"
            onClick={() => setFestivalsOnly((v) => !v)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
              festivalsOnly
                ? 'border-[var(--feature)]/40 text-[var(--feature)]'
                : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)]'
            }`}
            style={
              festivalsOnly
                ? { backgroundColor: 'color-mix(in srgb, var(--feature) 14%, transparent)' }
                : undefined
            }
          >
            Festivals
          </button>

          <button
            type="button"
            onClick={() => setWatchlistOnly((v) => !v)}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
              watchlistOnly
                ? 'bg-[var(--brand)] text-[var(--brand-ink)] border-[var(--brand)]'
                : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)]'
            }`}
          >
            <Bookmark className={`w-3 h-3 ${watchlistOnly ? 'fill-current' : ''}`} />
            Watchlist{watchlistCount > 0 ? ` (${watchlistCount})` : ''}
          </button>

          {!isTravelingCountry &&
            (
              [
                { id: 'city', label: concertCity },
                { id: 'region', label: concertRegion },
                { id: 'country', label: homeCountry },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setTravelCity('');
                  setLocationScope(r.id);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                  !travelCity && locationScope === r.id
                    ? 'bg-[var(--text)] text-[var(--bg)] border-[var(--text)]'
                    : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)]'
                }`}
              >
                {r.label}
              </button>
            ))}

          <select
            value={travelCity}
            onChange={(e) => setTravelCity(e.target.value)}
            aria-label={`Browse ${viewCountry} city`}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer focus:border-[var(--brand)] focus:outline-none ${
              travelCity
                ? 'bg-[var(--text)] text-[var(--bg)] border-[var(--text)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--border-strong)]'
            }`}
          >
            <option value="">{isTravelingCountry ? `All ${viewCountry}` : 'Other city…'}</option>
            {viewLocations.map((loc) => (
              <option key={`${loc.country}-${loc.city}`} value={loc.city}>
                {loc.city} ({loc.region})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setSortBy((s) => (s === 'date' ? 'genre' : 'date'))}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--border-strong)] transition cursor-pointer"
            title="Toggle sort by Date or Genre"
          >
            <ArrowUpDown className="w-3 h-3 text-[var(--text-muted)]" />
            {sortBy === 'date' ? 'By date' : 'By genre'}
          </button>

          {availableGenres.length > 0 && (
            <select
              value={selectedGenre}
              onChange={(e) => setSelectedGenre(e.target.value)}
              aria-label="Filter by genre"
              className="px-3 py-1.5 rounded-full text-xs font-semibold border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--border-strong)] focus:border-[var(--brand)] focus:outline-none transition cursor-pointer"
            >
              <option value="all">All genres</option>
              {availableGenres.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-[var(--text-muted)]">Loading upcoming concerts…</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-2">
          <Ticket className="w-7 h-7 text-[var(--text-muted)] mx-auto opacity-60" />
          <p className="text-sm font-semibold text-[var(--text)]">No matching gigs found yet</p>
          <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
            {viewCountry === 'AU' ? (
              <>
                Click <strong>Scan {viewCountry} gigs</strong> above to scan Music Festivals AU, Laneway Festival AU, Destroy All Lines tours, Moshtix AU, Eventfinda AU, Ticketmaster AU, Palais Theatre, Festival Hall, Fortitude Music Hall, Anita&apos;s Theatre, Enmore Theatre, Metro Theatre, Forum Melbourne, Hordern Pavilion, and Astor Theatre.
              </>
            ) : (
              <>
                Click <strong>Scan {viewCountry} gigs</strong> above to scan Under The Radar, Moshtix, Eventfinda, Powerstation, Galatos, Spark Arena, Tuning Fork, Eden Park, Go Media Stadium, Trusts Arena, Meow Nui, Hnry Stadium, Totara Street, and Dunedin Venues.
              </>
            )}
          </p>
        </div>
      ) : viewMode === 'calendar' ? (
        <ConcertsCalendar
          concerts={filtered}
          onSelectConcert={setPosterConcert}
          onToggleWatchlist={handleToggleWatchlist}
          isFestivalConcert={isFestivalConcert}
        />
      ) : viewMode === 'posters' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
          {filtered.map((c) => {
            const isFestival = isFestivalConcert(c);
            const isRevealed = revealedId === c.id;
            const hideChrome = artMode && Boolean(c.imageUrl);
            const overlayClass = hideChrome
              ? isRevealed
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto'
              : '';
            const scrimClass = hideChrome
              ? isRevealed
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100'
              : '';
            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onPointerDown={(e) => {
                  lastPointerTouchRef.current = e.pointerType === 'touch' || e.pointerType === 'pen';
                }}
                onClick={() => {
                  if (hideChrome && lastPointerTouchRef.current && !isRevealed) {
                    setRevealedId(c.id);
                    return;
                  }
                  setPosterConcert(c);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setPosterConcert(c);
                  }
                }}
                aria-label={`Open details for ${c.title}`}
                className="group relative aspect-[3/4] rounded-2xl overflow-hidden border border-[var(--border)] hover:border-[var(--brand)] bg-[var(--surface)] shadow-lg cursor-pointer transition-all duration-200 card-elevated"
              >
                <div className="absolute inset-0 flex items-center justify-center p-4 text-center">
                  <div className="space-y-2 opacity-60">
                    <Ticket className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
                    <p className="text-xs font-bold text-[var(--text)] line-clamp-3">{c.title}</p>
                  </div>
                </div>
                {c.imageUrl && (
                  <img
                    src={c.imageUrl}
                    alt={`${c.title} poster`}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                )}

                <div
                  className={`absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/45 pointer-events-none transition-opacity duration-200 ${scrimClass}`}
                />

                <div
                  className={`absolute top-2.5 left-2.5 right-2.5 flex items-start justify-between gap-1.5 z-10 transition-opacity duration-200 ${overlayClass}`}
                >
                  <div className="flex flex-wrap items-center gap-1 min-w-0">
                    <span className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded-full bg-black/75 text-[var(--brand)] backdrop-blur-md">
                      {formatDateRange(c.date, c.endDate)}
                    </span>
                    {isFestival && (
                      <span
                        className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-full backdrop-blur-md"
                        style={{
                          color: 'var(--feature)',
                          backgroundColor: 'rgba(6, 7, 8, 0.78)',
                        }}
                      >
                        Festival
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleWatchlist(c);
                    }}
                    aria-label={c.watchlisted ? `Remove ${c.title} from watchlist` : `Add ${c.title} to watchlist`}
                    title={c.watchlisted ? 'On Watchlist' : 'Add to Watchlist'}
                    className={`w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md transition cursor-pointer shrink-0 ${
                      c.watchlisted
                        ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                        : 'bg-black/65 text-white/85 hover:bg-black/90 hover:text-white'
                    }`}
                  >
                    <Bookmark className={`w-3.5 h-3.5 ${c.watchlisted ? 'fill-current' : ''}`} />
                  </button>
                </div>

                <div
                  className={`absolute bottom-0 inset-x-0 p-3 z-10 space-y-0.5 transition-opacity duration-200 ${overlayClass}`}
                >
                  <p className="text-xs sm:text-sm font-bold text-white leading-snug line-clamp-2 drop-shadow">
                    {c.title}
                  </p>
                  <p className="text-[11px] text-white/80 truncate">
                    {c.venue} · {c.city}
                  </p>
                  {c.matchedArtists.length > 0 && (
                    <p className="text-[10px] font-semibold text-[var(--brand)] truncate pt-0.5">
                      Tracked: {c.matchedArtists.join(', ')}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((c) => {
            const isFestival = isFestivalConcert(c);
            const hasExtraLineup = Boolean(
              c.lineup && c.lineup.trim().toLowerCase() !== c.title.trim().toLowerCase(),
            );
            const isLineupOpen = expandedLineups.has(c.id);
            const lineupArtists = hasExtraLineup && isLineupOpen ? splitLineupNames(c.lineup, c.title) : [];
            const matchedLower = new Set(c.matchedArtists.map((a) => a.trim().toLowerCase()));
            return (
            <article
              key={c.id}
              className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] p-3.5 flex gap-3.5 items-start transition-all duration-200 min-w-0 card-elevated"
            >
              {c.imageUrl ? (
                <button
                  type="button"
                  onClick={() => setPosterConcert(c)}
                  aria-label={`View high-resolution poster for ${c.title}`}
                  title="Click to view full-size poster"
                  className="group/poster relative w-20 h-26 sm:w-22 sm:h-28 rounded-lg overflow-hidden shrink-0 ring-1 ring-white/10 shadow-lg bg-[var(--bg)] flex items-center justify-center cursor-zoom-in"
                >
                  <Ticket className="w-5 h-5 text-[var(--text-muted)]/40" />
                  <img
                    src={c.imageUrl}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <span className="pointer-events-none absolute inset-0 bg-black/0 group-hover/poster:bg-black/35 transition-colors flex items-center justify-center">
                    <Maximize2 className="w-4 h-4 text-white opacity-0 group-hover/poster:opacity-100 transition-opacity drop-shadow" />
                  </span>
                </button>
              ) : (
                <a
                  href={c.ticketUrl || undefined}
                  target={c.ticketUrl ? '_blank' : undefined}
                  rel={c.ticketUrl ? 'noopener noreferrer' : undefined}
                  className="relative w-20 h-26 sm:w-22 sm:h-28 rounded-lg overflow-hidden shrink-0 ring-1 ring-white/10 shadow-lg bg-[var(--bg)] flex items-center justify-center"
                >
                  <Ticket className="w-5 h-5 text-[var(--text-muted)]/40" />
                </a>
              )}

              <div className="min-w-0 flex-1 flex flex-col self-stretch">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono-num text-[11px] font-bold text-[var(--brand)] inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {formatDateRange(c.date, c.endDate)}
                      {c.time ? ` · ${c.time}` : ''}
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-[var(--surface-raised)] text-[var(--text-muted)]">
                      {SOURCE_LABELS[c.source] || c.source}
                    </span>
                    {isFestival && (
                      <span
                        className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full leading-none shrink-0"
                        style={{
                          color: 'var(--feature)',
                          backgroundColor: 'color-mix(in srgb, var(--feature) 14%, transparent)',
                        }}
                      >
                        Festival
                      </span>
                    )}
                    {c.lockedFields && c.lockedFields.length > 0 && c.source !== 'manual' && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-[var(--surface-raised)] text-[var(--text-muted)] border border-[var(--border)]">
                        Edited
                      </span>
                    )}
                    {(c.genres && c.genres.length > 0
                      ? c.genres
                      : c.genre && c.genre !== 'Other'
                        ? [c.genre]
                        : []
                    )
                      .slice(0, 3)
                      .map((g) => (
                        <span
                          key={g}
                          className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-[var(--brand-soft)] text-[var(--brand)]"
                        >
                          {g}
                        </span>
                      ))}
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleWatchlist(c)}
                      aria-label={c.watchlisted ? `Remove ${c.title} from watchlist` : `Add ${c.title} to watchlist`}
                      title={c.watchlisted ? 'On Watchlist' : 'Add to Watchlist'}
                      className={`p-1 rounded-md hover:bg-white/5 transition cursor-pointer shrink-0 ${
                        c.watchlisted
                          ? 'text-[var(--brand)] opacity-100'
                          : 'opacity-60 group-hover:opacity-100 hover:opacity-100 focus:opacity-100 text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Bookmark className={`w-3.5 h-3.5 ${c.watchlisted ? 'fill-current' : ''}`} />
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setEditingConcert(c)}
                        title="Edit gig & poster"
                        aria-label={`Edit ${c.title}`}
                        className="opacity-60 group-hover:opacity-100 hover:opacity-100 focus:opacity-100 text-[var(--text-muted)] hover:text-[var(--text)] p-1 rounded-md hover:bg-white/5 transition cursor-pointer shrink-0"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleHide(c)}
                      title="Hide concert"
                      aria-label={`Hide ${c.title}`}
                      className="opacity-60 group-hover:opacity-100 hover:opacity-100 focus:opacity-100 text-[var(--text-muted)] hover:text-[var(--text)] p-1 rounded-md hover:bg-white/5 transition cursor-pointer shrink-0"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {c.ticketUrl ? (
                  <a
                    href={c.ticketUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-bold text-[var(--text)] hover:text-[var(--brand)] leading-snug line-clamp-2 mt-1 transition-colors"
                  >
                    {c.title}
                  </a>
                ) : (
                  <p className="text-sm font-bold text-[var(--text)] leading-snug line-clamp-2 mt-1">
                    {c.title}
                  </p>
                )}

                {hasExtraLineup && isLineupOpen && (
                  <div className="mt-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)]/60 p-2 flex flex-wrap gap-1">
                    {lineupArtists.map((artist) => {
                      const isTracked = matchedLower.has(artist.toLowerCase());
                      return (
                        <span
                          key={artist}
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                            isTracked
                              ? 'bg-[var(--brand-soft)] text-[var(--brand)] ring-1 ring-[var(--brand)]/30'
                              : 'bg-[var(--surface-raised)] text-[var(--text-muted)]'
                          }`}
                        >
                          {artist}
                        </span>
                      );
                    })}
                  </div>
                )}

                {c.matchedArtists.length > 0 && (
                  <p className="text-xs text-[var(--feature)] font-semibold truncate mt-0.5">
                    Tracked: {c.matchedArtists.join(', ')}
                  </p>
                )}

                <p className="text-xs text-[var(--text-muted)] flex items-center gap-1 mt-1">
                  <MapPin className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {c.venue} · {c.city}
                  </span>
                </p>

                <div className="mt-auto pt-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] text-[var(--text-muted)] truncate">{c.region}</span>
                    {hasExtraLineup && (
                      <button
                        type="button"
                        onClick={() => toggleLineup(c.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text)] transition cursor-pointer shrink-0"
                      >
                        <Users className="w-3 h-3" />
                        {isLineupOpen ? 'Hide lineup' : 'View lineup'}
                        {isLineupOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    )}
                  </div>
                  {c.ticketUrl && (
                    <a
                      href={c.ticketUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-md bg-[var(--brand-soft)] text-[var(--brand)] hover:opacity-85 transition shrink-0"
                    >
                      Tickets
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            </article>
            );
          })}
        </div>
      )}

      {editingConcert !== undefined && (
        <ConcertEditModal
          concert={editingConcert}
          defaultCity={
            travelCity ||
            (isTravelingCountry ? (viewCountry === 'AU' ? 'Sydney' : 'Auckland') : concertCity)
          }
          defaultRegion={
            (travelCity && findConcertLocation(travelCity)?.region) ||
            (isTravelingCountry ? (viewCountry === 'AU' ? 'NSW' : 'North Island') : concertRegion)
          }
          onClose={() => setEditingConcert(undefined)}
          onSaved={handleConcertSaved}
        />
      )}

      {posterConcert && (
        <ConcertPosterModal
          concert={posterConcert}
          sourceLabel={SOURCE_LABELS[posterConcert.source] || posterConcert.source}
          isAdmin={isAdmin}
          onClose={() => setPosterConcert(null)}
          onPosterUpgraded={(id, imageUrl) => {
            setConcerts((prev) =>
              prev.map((item) =>
                item.id === id ? { ...item, imageUrl, hasCustomPoster: !isAdmin } : item,
              ),
            );
            setPosterConcert((prev) =>
              prev && prev.id === id ? { ...prev, imageUrl, hasCustomPoster: !isAdmin } : prev,
            );
          }}
          onConcertUpdated={(updated) => {
            setConcerts((prev) =>
              prev.map((item) => (item.id === updated.id ? updated : item)),
            );
            setPosterConcert(updated);
            onNotify(isAdmin ? 'Poster updated and locked' : 'Personal poster saved');
          }}
          onToggleWatchlist={handleToggleWatchlist}
          onEdit={isAdmin ? (concert) => setEditingConcert(concert) : undefined}
          onHide={handleHide}
        />
      )}
    </div>
  );
}
