import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Headphones,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Video,
  X,
} from 'lucide-react';
import { api } from '../api';
import { ApiKeyHelpTooltip } from './ApiKeyHelpTooltip';
import {
  CONCERT_LOCATIONS,
  TIMEZONE_OPTIONS,
  detectBrowserTimezone,
  findConcertLocation,
  getTimezoneLabel,
  timezoneForConcertCity,
} from '../concertLocations';
import { DATE_FORMAT_OPTIONS } from '../dateFormat';
import type { DateFormat } from '../types';

interface OnboardingWizardProps {
  activeArtistsCount: number;
  initialConcertCity?: string;
  initialDateFormat?: DateFormat;
  initialTimezone?: string;
  initialListenBrainz?: string;
  userId?: string;
  isAdmin?: boolean;
  onSyncAll: () => Promise<void>;
  onDataChanged: () => Promise<void>;
  onComplete: () => void;
  onNotify: (msg: string) => void;
}

const STARTER_DJ_KEYS = ['tomorrowland', 'coachella', 'boiler_room', 'cercle', 'lost_lands'];

export function OnboardingWizard({
  activeArtistsCount,
  initialConcertCity = 'Auckland',
  initialDateFormat = 'DD/MM/YYYY',
  initialTimezone,
  initialListenBrainz = '',
  userId,
  isAdmin = true,
  onSyncAll,
  onDataChanged,
  onComplete,
  onNotify,
}: OnboardingWizardProps) {
  // Visual Step 1 (Password) is completed on LoginScreen, so the wizard walks Steps 2 → 4
  const [step, setStep] = useState<2 | 3 | 4>(2);

  // Step 2: Artists
  const [lbUsername, setLbUsername] = useState(initialListenBrainz);
  const [importingLb, setImportingLb] = useState(false);
  const [lbImported, setLbImported] = useState<number | null>(null);
  const [artistQuery, setArtistQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<Array<{ id: string; name: string; disambiguation?: string; country?: string; aliases?: string[] }>>([]);
  const [addingMbid, setAddingMbid] = useState<string | null>(null);
  const [addedArtists, setAddedArtists] = useState<string[]>([]);

  // Step 3: Starter channels + location/timezone/date format + optional API keys
  const detectedTz = initialTimezone || detectBrowserTimezone();
  const [enableDjPack, setEnableDjPack] = useState(true);
  const [enableBandPack, setEnableBandPack] = useState(true);
  const [concertCity, setConcertCity] = useState(initialConcertCity);
  const [dateFormat, setDateFormat] = useState<DateFormat>(initialDateFormat);
  const [timezone, setTimezone] = useState(detectedTz);
  const [tzTouched, setTzTouched] = useState(false);
  const [showApiKeys, setShowApiKeys] = useState(false);
  const [ytKey, setYtKey] = useState('');
  const [tmKey, setTmKey] = useState('');
  const [savingStep3, setSavingStep3] = useState(false);
  const [channelsApplied, setChannelsApplied] = useState(false);

  function handleCityChange(nextCity: string) {
    setConcertCity(nextCity);
    const suggested = timezoneForConcertCity(nextCity);
    if (!tzTouched && suggested) {
      setTimezone(suggested);
    }
  }

  // Step 4: Initial scan
  const [scanning, setScanning] = useState(false);
  const [scanDone, setScanDone] = useState(false);
  const [scanStatus, setScanStatus] = useState('');

  async function handleImportListenBrainz() {
    const user = lbUsername.trim();
    if (!user) return;
    setImportingLb(true);
    try {
      await api.updateSettings({ listenbrainz_username: user });
      const res = await api.triggerSync('listenbrainz');
      setLbImported(res.found);
      await onDataChanged();
      onNotify(`ListenBrainz synced — ${res.found} artist${res.found === 1 ? '' : 's'} imported`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ListenBrainz import failed');
    } finally {
      setImportingLb(false);
    }
  }

  async function handleSearchArtist() {
    if (artistQuery.trim().length < 2) return;
    setSearching(true);
    setSearchError(null);
    setHasSearched(true);
    try {
      const res = await api.searchArtists(artistQuery.trim());
      setResults(res.artists.slice(0, 6));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Artist search failed';
      setResults([]);
      setSearchError(msg);
      onNotify(msg);
    } finally {
      setSearching(false);
    }
  }

  async function handleAddArtist(mbid: string, name: string, aliases?: string[]) {
    setAddingMbid(mbid);
    try {
      await api.addArtist(mbid, name, aliases);
      setAddedArtists((prev) => (prev.includes(name) ? prev : [...prev, name]));
      setResults((prev) => prev.filter((r) => r.id !== mbid));
      await onDataChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `Failed to add ${name}`);
    } finally {
      setAddingMbid(null);
    }
  }

  async function applyStep3Choices() {
    if (savingStep3) return;
    setSavingStep3(true);
    try {
      const loc = findConcertLocation(concertCity);
      await api.updateSettings({
        ...(loc
          ? {
              concert_city: loc.city,
              concert_region: loc.region,
              concert_country: loc.country,
            }
          : {}),
        date_format: dateFormat,
        timezone: timezone.trim() || 'Pacific/Auckland',
      });

      if (isAdmin && (ytKey.trim() || tmKey.trim())) {
        await api.updateSecrets({
          youtubeApiKey: ytKey.trim() || undefined,
          ticketmasterApiKey: tmKey.trim() || undefined,
        });
      }

      if (isAdmin) {
        if (enableDjPack) {
          await api.loadStarterDjChannels(STARTER_DJ_KEYS).catch(() => null);
        }
        if (enableBandPack) {
          await api.loadStarterBandChannels().catch(() => null);
        }
      }

      setChannelsApplied(isAdmin);
      await onDataChanged();
      setStep(4);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save setup choices');
    } finally {
      setSavingStep3(false);
    }
  }

  async function runInitialScan() {
    if (scanning) return;
    setScanning(true);
    setScanDone(false);
    try {
      if (isAdmin) {
        setScanStatus('Scanning MusicBrainz, YouTube & Deezer batches…');
        await onSyncAll();

        if (enableDjPack && channelsApplied) {
          setScanStatus('Checking starter DJ festival channels…');
          await api.triggerSync('dj_sets').catch(() => null);
        }
        if (enableBandPack && channelsApplied) {
          setScanStatus('Checking pro-shot band set channels…');
          await api.triggerSync('band_sets').catch(() => null);
        }

        await onDataChanged();
        setScanStatus('First scan complete — auto-sync will quietly keep checking every 30 minutes.');
      } else {
        await onDataChanged();
        setScanStatus('Your account is ready — auto-sync checks new drops automatically every 30 minutes.');
      }
      setScanDone(true);
    } catch (err) {
      setScanStatus(err instanceof Error ? err.message : 'Scan interrupted — you can continue and sync anytime.');
    } finally {
      setScanning(false);
    }
  }

  function finish() {
    localStorage.setItem(userId ? `ds:onboarding_done:${userId}` : 'ds:onboarding_done', '1');
    onComplete();
  }

  const totalFollowedHint = Math.max(activeArtistsCount, addedArtists.length + (lbImported ?? 0));

  return (
    <div className="fixed inset-0 z-[80] bg-[var(--bg)]/95 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-3xl border border-[var(--border-strong)] bg-[var(--surface)] p-6 sm:p-7 card-elevated space-y-5 my-auto">
        {/* Progress Header */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-[var(--brand)]">Step {step} of 4</span>
            <button
              type="button"
              onClick={finish}
              className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text)] font-medium cursor-pointer"
            >
              Skip for now
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((n) => (
              <span
                key={n}
                className={`h-1.5 rounded-full transition-colors ${
                  n <= step ? 'bg-[var(--brand)]' : 'bg-[var(--surface-raised)]'
                }`}
              />
            ))}
          </div>
        </div>

        {/* STEP 2: FOLLOW ARTISTS */}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">
                Follow your <span className="text-[var(--brand)]">artists</span>
              </h1>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Import your listening history from ListenBrainz for free, or search and add artists directly.
              </p>
            </div>

            {/* ListenBrainz Import */}
            <div className="rounded-2xl border border-[var(--brand)]/35 bg-[var(--brand-soft)]/60 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[var(--text)]">Fastest: ListenBrainz Import (Free)</p>
                {lbImported !== null && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--brand)]">
                    <Check className="w-3.5 h-3.5" />
                    {lbImported} synced
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={lbUsername}
                  onChange={(e) => setLbUsername(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleImportListenBrainz()}
                  placeholder="Your ListenBrainz username"
                  className="flex-1 h-9 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={importingLb || !lbUsername.trim()}
                  onClick={handleImportListenBrainz}
                  className="px-4 h-9 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {importingLb ? 'Importing…' : 'Import'}
                </button>
              </div>
            </div>

            {/* Manual MusicBrainz Search */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Or search MusicBrainz</p>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={artistQuery}
                    onChange={(e) => setArtistQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSearchArtist()}
                    placeholder="e.g. Bicep, Turnstile, Fontaines D.C."
                    className="w-full h-9 rounded-full border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={searching || artistQuery.trim().length < 2}
                  onClick={handleSearchArtist}
                  className="px-4 h-9 rounded-full border border-[var(--border-strong)] bg-[var(--surface-raised)] text-xs font-semibold text-[var(--text)] cursor-pointer disabled:opacity-50"
                >
                  {searching ? '…' : 'Search'}
                </button>
              </div>

              {searchError && (
                <p className="text-[11px] text-[var(--dislike)] bg-[var(--dislike)]/10 border border-[var(--dislike)]/30 rounded-xl px-3 py-2">
                  {searchError}
                </p>
              )}

              {!searching && hasSearched && !searchError && results.length === 0 && (
                <p className="text-[11px] text-[var(--text-muted)] px-1">
                  No artists found for &ldquo;{artistQuery.trim()}&rdquo;. Try another spelling.
                </p>
              )}

              {results.length > 0 && (
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {results.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--bg)] border border-[var(--border)]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--text)] truncate">{r.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)] truncate">
                          {[r.country, r.disambiguation].filter(Boolean).join(' · ') || 'Artist'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={addingMbid === r.id}
                        onClick={() => handleAddArtist(r.id, r.name, r.aliases)}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-[11px] font-bold cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        {addingMbid === r.id ? 'Adding…' : 'Follow'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {addedArtists.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {addedArtists.map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-[11px] font-semibold"
                    >
                      <Check className="w-3 h-3" />
                      {name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[var(--border)]">
              <span className="text-xs text-[var(--text-muted)] font-mono-num">
                {totalFollowedHint} artist{totalFollowedHint === 1 ? '' : 's'} tracked
              </span>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
              >
                Next: Location & Channels
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: LOCATION, PREFERENCES & STARTER CHANNELS */}
        {step === 3 && (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">
                Location & <span className="text-[var(--brand)]">preferences</span>
              </h1>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Set your concert location, date format, timezone, and starter live-set packs.
              </p>
            </div>

            <div className="space-y-2.5">
              {isAdmin && (
                <>
              <button
                type="button"
                onClick={() => setEnableDjPack((v) => !v)}
                aria-pressed={enableDjPack}
                className={`w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left transition cursor-pointer ${
                  enableDjPack
                    ? 'border-[var(--brand)]/60 bg-[var(--brand-soft)]/50'
                    : 'border-[var(--border)] bg-[var(--bg)]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-[var(--surface)] flex items-center justify-center text-[var(--brand)] shrink-0">
                    <Headphones className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[var(--text)]">DJ Festival Starter Pack</p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      Tomorrowland, Coachella, Boiler Room, Cercle, Lost Lands
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    enableDjPack
                      ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'bg-[var(--surface-raised)] text-[var(--text-muted)]'
                  }`}
                >
                  {enableDjPack ? 'On' : 'Off'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setEnableBandPack((v) => !v)}
                aria-pressed={enableBandPack}
                className={`w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left transition cursor-pointer ${
                  enableBandPack
                    ? 'border-[var(--brand)]/60 bg-[var(--brand-soft)]/50'
                    : 'border-[var(--border)] bg-[var(--bg)]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-[var(--surface)] flex items-center justify-center text-[var(--brand)] shrink-0">
                    <Video className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[var(--text)]">Pro-Shot Band Sets Pack</p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      aliveproduction.nz, ARTE Concert, KEXP, WackenTV, hate5six
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    enableBandPack
                      ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'bg-[var(--surface-raised)] text-[var(--text-muted)]'
                  }`}
                >
                  {enableBandPack ? 'On' : 'Off'}
                </span>
              </button>
                </>
              )}

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-2.5">
                <label className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-[var(--text)]">Home concert city</span>
                  <select
                    value={concertCity}
                    onChange={(e) => handleCityChange(e.target.value)}
                    className="h-8 px-3 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)]"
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
                </label>

                <label className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-[var(--text)]">Date format</span>
                  <select
                    value={dateFormat}
                    onChange={(e) => setDateFormat(e.target.value as DateFormat)}
                    className="h-8 px-3 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)] max-w-[60%]"
                  >
                    {DATE_FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-[var(--text)]">Timezone</span>
                  <select
                    value={timezone}
                    onChange={(e) => {
                      setTimezone(e.target.value);
                      setTzTouched(true);
                    }}
                    className="h-8 px-3 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)] max-w-[60%]"
                  >
                    {!TIMEZONE_OPTIONS.some((opt) => opt.value === timezone) && (
                      <option value={timezone}>{timezone}</option>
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
                </label>
              </div>

              {/* Optional Collapsible API Keys (Admin Only) */}
              {isAdmin && (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowApiKeys((v) => !v)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-[var(--brand)]" />
                      Optional API keys (add now or later in Manage)
                    </span>
                    <ChevronDown className={`w-4 h-4 transition-transform ${showApiKeys ? 'rotate-180' : ''}`} />
                  </button>
                  {showApiKeys && (
                    <div className="px-3.5 pb-3.5 space-y-2.5 border-t border-[var(--border)]/60 pt-2.5">
                      <div className="space-y-1">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
                          YouTube Data API v3 Key
                          <ApiKeyHelpTooltip provider="youtube" />
                        </span>
                        <input
                          type="password"
                          value={ytKey}
                          onChange={(e) => setYtKey(e.target.value)}
                          placeholder="AIza…"
                          className="w-full h-9 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--text)]"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
                          Ticketmaster Consumer Key (optional)
                          <ApiKeyHelpTooltip provider="ticketmaster" />
                        </span>
                        <input
                          type="password"
                          value={tmKey}
                          onChange={(e) => setTmKey(e.target.value)}
                          placeholder="Optional Ticketmaster Consumer Key"
                          className="w-full h-9 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--text)]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1 px-4 py-2 rounded-full border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                disabled={savingStep3}
                onClick={applyStep3Choices}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {savingStep3 ? 'Saving…' : 'Next: First Scan'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: FIRST BATCHED SCAN */}
        {step === 4 && (
          <div className="space-y-5 text-center py-2">
            <div className="w-16 h-16 rounded-3xl bg-[var(--brand-soft)] border border-[var(--brand)]/30 text-[var(--brand)] flex items-center justify-center mx-auto">
              {scanDone ? (
                <Check className="w-8 h-8" />
              ) : (
                <RefreshCw className={`w-7 h-7 ${scanning ? 'animate-spin' : ''}`} />
              )}
            </div>

            <div className="space-y-1">
              <h1 className="font-display text-2xl font-extrabold text-[var(--text)]">
                {scanDone ? (
                  <>
                    You’re all <span className="text-[var(--brand)]">set</span>
                  </>
                ) : (
                  <>
                    Run your first <span className="text-[var(--brand)]">scan</span>
                  </>
                )}
              </h1>
              <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                {scanStatus ||
                  'DropSignal scans safely in free-tier batches and streams new releases straight into your feed.'}
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 text-left text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Tracked artists</span>
                <span className="font-mono-num font-bold text-[var(--text)]">{totalFollowedHint}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Concert city</span>
                <span className="font-semibold text-[var(--text)]">{concertCity}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Date format</span>
                <span className="font-mono-num font-semibold text-[var(--text)]">{dateFormat}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Timezone</span>
                <span className="font-semibold text-[var(--text)] text-right truncate">
                  {getTimezoneLabel(timezone)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Starter packs</span>
                <span className="font-semibold text-[var(--brand)]">
                  {[enableDjPack ? 'DJ Sets' : null, enableBandPack ? 'Band Sets' : null].filter(Boolean).join(' + ') || 'None'}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {!scanDone && (
                <button
                  type="button"
                  disabled={scanning}
                  onClick={runInitialScan}
                  className="w-full py-3 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-65"
                >
                  <RefreshCw className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
                  {scanning ? 'Scanning library…' : 'Start Initial Scan'}
                </button>
              )}

              <button
                type="button"
                onClick={finish}
                className={`w-full py-3 rounded-full text-xs font-bold cursor-pointer transition ${
                  scanDone
                    ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                    : 'border border-[var(--border-strong)] bg-transparent text-[var(--text)] hover:bg-[var(--surface-raised)]'
                }`}
              >
                {scanDone ? 'Open My Drops Feed' : 'Open Feed & Continue Later'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
