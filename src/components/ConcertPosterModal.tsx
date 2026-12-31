import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Calendar,
  ExternalLink,
  EyeOff,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Pencil,
  Search,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useDateFormat } from '../dateFormat';
import type { ConcertItem } from '../types';
import { buildPosterSearchUrl, getHighResPosterCandidates } from '../utils/posterUrl';

interface ConcertPosterModalProps {
  concert: ConcertItem;
  sourceLabel?: string;
  isAdmin?: boolean;
  onClose: () => void;
  onPosterUpgraded?: (concertId: string, imageUrl: string) => void;
  onConcertUpdated?: (concert: ConcertItem) => void;
  onToggleWatchlist?: (concert: ConcertItem) => void;
  onEdit?: (concert: ConcertItem) => void;
  onHide?: (concert: ConcertItem) => void;
}

function parseLineupChips(lineup: string, title: string): string[] {
  const titleKey = title.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of lineup.split(/\s*[,•·|/\n]\s*/)) {
    const cleaned = part.trim();
    if (!cleaned || cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (key === titleKey || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function ConcertPosterModal({
  concert,
  sourceLabel,
  isAdmin = true,
  onClose,
  onPosterUpgraded,
  onConcertUpdated,
  onToggleWatchlist,
  onEdit,
  onHide,
}: ConcertPosterModalProps) {
  const { formatDateRange } = useDateFormat();
  const [baseUrl, setBaseUrl] = useState<string | null>(concert.imageUrl);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [upgrading, setUpgrading] = useState(false);
  const [upgradeLabel, setUpgradeLabel] = useState('Checking higher-res…');
  const [editingPoster, setEditingPoster] = useState(false);
  const [customUrl, setCustomUrl] = useState('');
  const [savingPoster, setSavingPoster] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const upgradeAttemptedRef = useRef(false);
  const mountedRef = useRef(true);
  const editingPosterRef = useRef(false);

  const isLocked = Boolean(concert.lockedFields?.includes('image_url'));
  const candidates = useMemo(() => getHighResPosterCandidates(baseUrl), [baseUrl]);
  const currentSrc = candidates[candidateIdx] || null;
  const searchUrl = useMemo(
    () => buildPosterSearchUrl(concert.title, concert.date, concert.city),
    [concert.title, concert.date, concert.city],
  );
  const genres =
    concert.genres && concert.genres.length > 0
      ? concert.genres
      : concert.genre && concert.genre !== 'Other'
        ? [concert.genre]
        : [];
  const lineupChips = useMemo(
    () =>
      concert.lineup && concert.lineup.trim().toLowerCase() !== concert.title.trim().toLowerCase()
        ? parseLineupChips(concert.lineup, concert.title)
        : [],
    [concert.lineup, concert.title],
  );
  const matchedLower = useMemo(
    () => new Set(concert.matchedArtists.map((a) => a.trim().toLowerCase())),
    [concert.matchedArtists],
  );
  const hasDetailStrip = concert.matchedArtists.length > 0 || genres.length > 0 || lineupChips.length > 0;

  useEffect(() => {
    editingPosterRef.current = editingPoster;
  }, [editingPoster]);

  useEffect(() => {
    mountedRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingPosterRef.current) {
          setEditingPoster(false);
          setSaveError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      mountedRef.current = false;
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  function handleImageError() {
    if (candidateIdx + 1 < candidates.length) {
      setCandidateIdx((idx) => idx + 1);
    }
  }

  function handleImageLoad(e: React.SyntheticEvent<HTMLImageElement>) {
    const img = e.currentTarget;
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (width > 0 && height > 0) {
      setDimensions({ width, height });
    }

    if (!isLocked && concert.ticketUrl && !upgradeAttemptedRef.current) {
      const isTinyThumb = width > 0 && width < 500;
      const isLandscape = width > 0 && height > 0 && width > height * 1.2;
      if (isTinyThumb || isLandscape) {
        upgradeAttemptedRef.current = true;
        setUpgradeLabel(isTinyThumb ? 'Checking higher-res…' : 'Checking for portrait poster…');
        setUpgrading(true);
        api
          .upgradeConcertPoster(concert.id, { preferPortrait: !isTinyThumb })
          .then((res) => {
            if (!mountedRef.current) return;
            if (res.upgraded && res.imageUrl && res.imageUrl !== baseUrl) {
              setBaseUrl(res.imageUrl);
              setCandidateIdx(0);
              setDimensions(null);
              onPosterUpgraded?.(concert.id, res.imageUrl);
            }
          })
          .catch(() => {
            // Keep existing poster if on-demand lookup fails.
          })
          .finally(() => {
            if (mountedRef.current) setUpgrading(false);
          });
      }
    }
  }

  function handleToggleReplace() {
    if (editingPoster) {
      setEditingPoster(false);
      setSaveError(null);
    } else {
      setCustomUrl(baseUrl || '');
      setSaveError(null);
      setEditingPoster(true);
    }
  }

  async function handleSaveCustomPoster(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = customUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(trimmed)) {
      setSaveError('Please enter a valid http:// or https:// image URL.');
      return;
    }
    setSavingPoster(true);
    setSaveError(null);
    try {
      const res = await api.updateConcert(concert.id, { imageUrl: trimmed });
      if (!mountedRef.current) return;
      upgradeAttemptedRef.current = true;
      setBaseUrl(res.concert.imageUrl);
      setCandidateIdx(0);
      setDimensions(null);
      setEditingPoster(false);
      onConcertUpdated?.(res.concert);
    } catch (err) {
      if (!mountedRef.current) return;
      setSaveError(err instanceof Error ? err.message : 'Failed to save poster URL.');
    } finally {
      if (mountedRef.current) setSavingPoster(false);
    }
  }

  async function handleResetCustomPoster() {
    setSavingPoster(true);
    setSaveError(null);
    try {
      const res = await api.updateConcert(concert.id, { imageUrl: null });
      if (!mountedRef.current) return;
      setBaseUrl(res.concert.imageUrl);
      setCandidateIdx(0);
      setDimensions(null);
      setEditingPoster(false);
      onConcertUpdated?.(res.concert);
    } catch (err) {
      if (!mountedRef.current) return;
      setSaveError(err instanceof Error ? err.message : 'Failed to reset poster.');
    } finally {
      if (mountedRef.current) setSavingPoster(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${concert.title} poster`}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-3.5 border-b border-[var(--border)] shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[var(--text)] truncate">
              {concert.title}
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-[11px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1 font-mono-num text-[var(--brand)] font-semibold">
                <Calendar className="w-3 h-3" />
                {formatDateRange(concert.date, concert.endDate)}
                {concert.time ? ` · ${concert.time}` : ''}
              </span>
              <span className="inline-flex items-center gap-1 truncate">
                <MapPin className="w-3 h-3 shrink-0" />
                {concert.venue} · {concert.city}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && isLocked && (
              <span
                title="Locked — daily syncs won't overwrite this poster"
                className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)]"
              >
                <Lock className="w-2.5 h-2.5" />
                Locked
              </span>
            )}
            {!isAdmin && concert.hasCustomPoster && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)]">
                Custom poster
              </span>
            )}
            {upgrading ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--surface-raised)] text-[var(--text-muted)] border border-[var(--border)]">
                <Loader2 className="w-3 h-3 animate-spin" />
                {upgradeLabel}
              </span>
            ) : (
              dimensions && (
                <span className="font-mono-num text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--surface-raised)] text-[var(--text-muted)] border border-[var(--border)]">
                  {dimensions.width} × {dimensions.height}
                </span>
              )
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close poster view"
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/5 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="bg-black/50 flex-1 min-h-0 flex items-center justify-center p-4 overflow-auto">
          {currentSrc ? (
            <img
              key={currentSrc}
              src={currentSrc}
              alt={`${concert.title} poster`}
              referrerPolicy="no-referrer"
              onLoad={handleImageLoad}
              onError={handleImageError}
              className="max-h-[68vh] max-w-full w-auto h-auto object-contain rounded-lg shadow-2xl"
            />
          ) : (
            <div className="py-12 px-6 text-center space-y-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)]/50 max-w-sm">
              <Ticket className="w-8 h-8 text-[var(--text-muted)]/50 mx-auto" />
              <p className="text-xs font-semibold text-[var(--text)]">No poster yet</p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Use <strong>Find poster</strong> or <strong>Replace poster</strong> below to add artwork.
              </p>
            </div>
          )}
        </div>

        {hasDetailStrip && (
          <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg)]/40 space-y-2 max-h-36 overflow-y-auto shrink-0">
            {(concert.matchedArtists.length > 0 || genres.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {concert.matchedArtists.map((artist) => (
                  <span
                    key={`tracked-${artist}`}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)]"
                  >
                    Tracked: {artist}
                  </span>
                ))}
                {genres.slice(0, 4).map((g) => (
                  <span
                    key={`genre-${g}`}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--surface-raised)] text-[var(--text-muted)] border border-[var(--border)]"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}
            {lineupChips.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
                  <Users className="w-3 h-3" />
                  Lineup
                </p>
                <div className="flex flex-wrap gap-1">
                  {lineupChips.map((artist) => {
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
              </div>
            )}
          </div>
        )}

        {editingPoster && (
          <form
            onSubmit={handleSaveCustomPoster}
            className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg)]/60 space-y-2 shrink-0"
          >
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={customUrl}
                onChange={(e) => {
                  setCustomUrl(e.target.value);
                  if (saveError) setSaveError(null);
                }}
                placeholder="Paste high-res poster image URL (https://...)"
                autoFocus
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg text-xs bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand)]"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={savingPoster}
                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-[var(--brand)] text-black hover:opacity-90 disabled:opacity-60 transition cursor-pointer"
                >
                  {savingPoster ? <Loader2 className="w-3 h-3 animate-spin" /> : <Lock className="w-3 h-3" />}
                  {isAdmin ? 'Save & lock' : 'Save custom'}
                </button>
                {!isAdmin && concert.hasCustomPoster && (
                  <button
                    type="button"
                    disabled={savingPoster}
                    onClick={handleResetCustomPoster}
                    className="text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/5 transition cursor-pointer disabled:opacity-60"
                  >
                    Reset default
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditingPoster(false);
                    setSaveError(null);
                  }}
                  className="text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/5 transition cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
            {saveError && <p className="text-[11px] text-red-400">{saveError}</p>}
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-[var(--border)] shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[11px] text-[var(--text-muted)] uppercase tracking-wider font-semibold truncate">
              {sourceLabel || concert.source}
            </span>
            {onToggleWatchlist && (
              <button
                type="button"
                onClick={() => onToggleWatchlist(concert)}
                className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                  concert.watchlisted
                    ? 'border-[var(--brand)]/40 bg-[var(--brand-soft)] text-[var(--brand)]'
                    : 'border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <Bookmark className={`w-3 h-3 ${concert.watchlisted ? 'fill-current' : ''}`} />
                {concert.watchlisted ? 'Saved' : 'Watchlist'}
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(concert);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text-muted)] hover:text-[var(--text)] transition cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                Edit
              </button>
            )}
            {onHide && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onHide(concert);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text-muted)] hover:text-[var(--text)] transition cursor-pointer"
              >
                <EyeOff className="w-3 h-3" />
                Hide
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={searchUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Search Google Images for large portrait posters"
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text)] hover:bg-white/5 transition"
            >
              <Search className="w-3 h-3" />
              Find poster
            </a>
            <button
              type="button"
              onClick={handleToggleReplace}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text)] hover:bg-white/5 transition cursor-pointer"
            >
              <Link2 className="w-3 h-3" />
              Replace poster
            </button>
            {currentSrc && (
              <a
                href={currentSrc}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text)] hover:bg-white/5 transition"
              >
                Open original
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {concert.ticketUrl && (
              <a
                href={concert.ticketUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand)] hover:opacity-85 transition"
              >
                Tickets
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
