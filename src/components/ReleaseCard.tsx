import { useEffect, useRef, useState } from 'react';
import { EyeOff, ListMusic, Play } from 'lucide-react';
import { api, getCachedReleaseCover } from '../api';
import type { FeedRelease, StreamingService } from '../types';
import { OrdinalDate } from '../dateFormat';
import { getYoutubeLinkProps } from '../utils/youtubeLinks';
import { StarRating } from './StarRating';

export const STREAMING_SERVICE_OPTIONS: Array<{ value: StreamingService; label: string; shortLabel: string }> = [
  { value: 'spotify', label: 'Spotify', shortLabel: 'Spotify' },
  { value: 'youtube_music', label: 'YouTube Music', shortLabel: 'YT Music' },
  { value: 'youtube', label: 'YouTube', shortLabel: 'YouTube' },
  { value: 'deezer', label: 'Deezer', shortLabel: 'Deezer' },
];

export function resolvePrimaryReleaseLink(
  release: FeedRelease,
  preferredService: StreamingService = 'spotify',
): { url: string; label: string; isYoutube: boolean } {
  const spotifyUrl = release.links.spotify || release.links.spotify_search;
  const ytMusicUrl = release.links.youtube_music || release.links.youtube_music_search;
  const youtubeUrl = release.links.youtube || release.links.youtube_search;
  const deezerUrl =
    release.links.deezer ||
    `https://www.deezer.com/search/${encodeURIComponent(`${release.artist} ${release.title}`)}`;

  const pick = (
    order: Array<{ url: string | null | undefined; label: string; isYoutube?: boolean }>,
  ): { url: string; label: string; isYoutube: boolean } => {
    for (const candidate of order) {
      if (candidate.url) {
        return { url: candidate.url, label: candidate.label, isYoutube: Boolean(candidate.isYoutube) };
      }
    }
    return { url: '#', label: 'Release', isYoutube: false };
  };

  if (preferredService === 'youtube_music') {
    return pick([
      { url: ytMusicUrl, label: 'YouTube Music' },
      { url: youtubeUrl, label: 'YouTube', isYoutube: true },
      { url: spotifyUrl, label: 'Spotify' },
      { url: deezerUrl, label: 'Deezer' },
      { url: release.musicbrainzUrl, label: 'MusicBrainz' },
    ]);
  }
  if (preferredService === 'youtube') {
    return pick([
      { url: youtubeUrl, label: 'YouTube', isYoutube: true },
      { url: ytMusicUrl, label: 'YouTube Music' },
      { url: spotifyUrl, label: 'Spotify' },
      { url: deezerUrl, label: 'Deezer' },
      { url: release.musicbrainzUrl, label: 'MusicBrainz' },
    ]);
  }
  if (preferredService === 'deezer') {
    return pick([
      { url: deezerUrl, label: 'Deezer' },
      { url: spotifyUrl, label: 'Spotify' },
      { url: ytMusicUrl, label: 'YouTube Music' },
      { url: youtubeUrl, label: 'YouTube', isYoutube: true },
      { url: release.musicbrainzUrl, label: 'MusicBrainz' },
    ]);
  }
  return pick([
    { url: spotifyUrl, label: 'Spotify' },
    { url: release.links.deezer, label: 'Deezer' },
    { url: ytMusicUrl, label: 'YouTube Music' },
    { url: youtubeUrl, label: 'YouTube', isYoutube: true },
    { url: release.musicbrainzUrl, label: 'MusicBrainz' },
  ]);
}

interface ReleaseCardProps {
  release: FeedRelease;
  layout?: 'grid' | 'list';
  preferredService?: StreamingService;
  artMode?: boolean;
  artRevealed?: boolean;
  onArtReveal?: (releaseId: string) => void;
  onRate: (itemId: string, rating: number) => void;
  onHide: (release: FeedRelease) => void;
  onOpenTracks: (release: FeedRelease) => void;
}

function accentFor(release: FeedRelease): string {
  if (release.isAppearance) return 'var(--feature)';
  const t = release.type.toLowerCase();
  if (t === 'album') return 'var(--album)';
  if (t === 'ep') return 'var(--ep)';
  return 'var(--single)';
}

export function ReleaseCard({
  release,
  layout = 'grid',
  preferredService = 'spotify',
  artMode = false,
  artRevealed = false,
  onArtReveal,
  onRate,
  onHide,
  onOpenTracks,
}: ReleaseCardProps) {
  const cachedCover = getCachedReleaseCover(release.id);
  const [coverSrc, setCoverSrc] = useState<string | null>(cachedCover ?? release.coverUrl);
  const [imgError, setImgError] = useState(false);
  const [triedFallback, setTriedFallback] = useState(cachedCover !== undefined);
  const mountedRef = useRef(true);
  const cardRef = useRef<HTMLElement | null>(null);
  const lastPointerTouchRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const cached = getCachedReleaseCover(release.id);
    setCoverSrc(cached ?? release.coverUrl);
    setImgError(false);
    setTriedFallback(cached !== undefined);
  }, [release.id, release.coverUrl]);

  useEffect(() => {
    if (coverSrc || triedFallback) return;
    let cancelled = false;
    const triggerResolve = () => {
      if (cancelled) return;
      setTriedFallback(true);
      void api.resolveReleaseCover(release.id).then((resolvedUrl) => {
        if (cancelled || !mountedRef.current) return;
        if (resolvedUrl) {
          setCoverSrc(resolvedUrl);
          setImgError(false);
        }
      });
    };

    if (typeof IntersectionObserver === 'undefined' || !cardRef.current) {
      triggerResolve();
      return () => {
        cancelled = true;
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          triggerResolve();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(cardRef.current);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [release.id, coverSrc, triedFallback]);

  const handleImgError = () => {
    if (triedFallback) {
      setImgError(true);
      return;
    }
    const failedUrl = coverSrc || undefined;
    const currentId = release.id;
    setTriedFallback(true);
    setImgError(true);
    void api.resolveReleaseCover(currentId, failedUrl).then((fallbackUrl) => {
      if (!mountedRef.current) return;
      if (fallbackUrl && fallbackUrl !== failedUrl) {
        setCoverSrc(fallbackUrl);
        setImgError(false);
      }
    });
  };
  const accent = accentFor(release);
  const initials = release.artist
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();

  const spotifyUrl = release.links.spotify || release.links.spotify_search;
  const ytMusicUrl = release.links.youtube_music || release.links.youtube_music_search;
  const youtubeUrl = release.links.youtube || release.links.youtube_search;
  const primary = resolvePrimaryReleaseLink(release, preferredService);
  const primaryLinkProps = primary.isYoutube
    ? getYoutubeLinkProps(primary.url)
    : { href: primary.url, target: '_blank' as const, rel: 'noopener noreferrer' };
  const showMatch =
    release.isAppearance &&
    release.watchedArtist &&
    release.watchedArtist.toLowerCase() !== release.artist.toLowerCase();

  const badgeLabel = release.isAppearance
    ? 'Feature'
    : release.isLive
      ? 'Live'
      : release.isUpcoming
        ? 'Upcoming'
        : release.type;

  if (layout === 'grid') {
    const revealClass = artMode
      ? artRevealed
        ? 'opacity-100 pointer-events-auto'
        : 'opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto'
      : '';
    const scrimClass = artMode
      ? artRevealed
        ? 'opacity-100'
        : 'opacity-0 group-hover:opacity-100'
      : '';

    return (
      <article ref={cardRef} className="group flex flex-col gap-2.5 min-w-0 max-w-full">
        {/* Big Square Sleeve Artwork */}
        <div
          onPointerDown={(e) => {
            lastPointerTouchRef.current = e.pointerType === 'touch' || e.pointerType === 'pen';
          }}
          className="relative aspect-square w-full rounded-2xl overflow-hidden shadow-lg card-elevated flex items-center justify-center border border-[var(--border)] group-hover:border-[var(--border-strong)] transition-colors"
          style={{ background: `color-mix(in srgb, ${accent} 16%, var(--surface))` }}
        >
          <a
            {...primaryLinkProps}
            onClick={(e) => {
              if (artMode && lastPointerTouchRef.current && !artRevealed) {
                e.preventDefault();
                onArtReveal?.(release.id);
              }
            }}
            className="absolute inset-0 flex items-center justify-center"
            aria-label={`Open ${release.title} by ${release.artist} on ${primary.label}`}
          >
            <span className="font-display text-2xl font-extrabold tracking-wide opacity-80" style={{ color: accent }}>
              {initials || '♪'}
            </span>
            {coverSrc && !imgError && (
              <img
                src={coverSrc}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={handleImgError}
                className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
            )}
            <div
              className={`absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-black/30 pointer-events-none transition-opacity duration-200 ${scrimClass}`}
            />
          </a>

          {/* Top-left Type Badge */}
          <div className={`absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 pointer-events-none transition-opacity duration-200 ${artMode ? scrimClass : ''}`}>
            <span
              className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full backdrop-blur-md leading-none"
              style={{
                color: accent,
                backgroundColor: 'rgba(6, 7, 8, 0.72)',
              }}
            >
              {badgeLabel}
            </span>
          </div>

          {/* Top-right New Dot + Hide button */}
          <div className={`absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5 transition-opacity duration-200 ${revealClass}`}>
            {release.isNew && (
              <span
                title="New since your last visit"
                className="w-2.5 h-2.5 rounded-full bg-[var(--brand)] ring-2 ring-black/60 shrink-0"
              />
            )}
            <button
              type="button"
              onClick={() => onHide(release)}
              title="Hide release"
              aria-label={`Hide ${release.title}`}
              className="opacity-75 sm:opacity-55 group-hover:opacity-100 hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full bg-black/70 hover:bg-black/90 text-white/85 hover:text-white flex items-center justify-center transition cursor-pointer backdrop-blur-md"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>
          </div>

          {artMode ? (
            <div
              className={`absolute bottom-0 inset-x-0 z-10 p-2.5 flex items-end justify-between gap-2 transition-opacity duration-200 ${revealClass}`}
            >
              <div className="min-w-0 space-y-0.5">
                <a
                  {...primaryLinkProps}
                  className="block text-xs font-bold text-white hover:text-[var(--brand)] truncate transition-colors leading-snug drop-shadow"
                  title={release.title}
                >
                  {release.title}
                </a>
                <p className="text-[11px] text-white/80 truncate leading-snug">
                  {release.artist}
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTracks(release);
                  }}
                  title="View tracklist, previews & streaming links"
                  className="mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/70 hover:bg-[var(--brand-soft)] border border-white/15 text-[10px] font-semibold text-white/90 hover:text-[var(--brand)] transition-colors cursor-pointer backdrop-blur-md"
                >
                  <ListMusic className="w-2.5 h-2.5" />
                  <span>Tracks</span>
                </button>
              </div>
              <a
                {...primaryLinkProps}
                title={`Listen on ${primary.label}`}
                aria-label={`Open ${release.title} on ${primary.label}`}
                className="shrink-0 w-8 h-8 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-transform"
              >
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              </a>
            </div>
          ) : (
            /* Bottom-right Play/Open Button */
            <a
              {...primaryLinkProps}
              title={`Listen on ${primary.label}`}
              aria-label={`Open ${release.title} on ${primary.label}`}
              className="absolute bottom-2.5 right-2.5 z-10 w-9 h-9 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-transform"
            >
              <Play className="w-4 h-4 fill-current ml-0.5" />
            </a>
          )}
        </div>

        {/* Clean Metadata Stack */}
        {!artMode && (
          <div className="px-0.5 min-w-0 space-y-1">
            <a
              {...primaryLinkProps}
              className="block text-[13px] sm:text-sm font-bold text-[var(--text)] hover:text-[var(--brand)] truncate transition-colors leading-snug"
              title={release.title}
            >
              {release.title}
            </a>

            <p className="text-xs text-[var(--text-muted)] truncate leading-snug">
              {release.artist}
              {showMatch && <span className="text-[var(--feature)] font-medium"> · via {release.watchedArtist}</span>}
            </p>

            <div className="flex items-center justify-between gap-1.5 pt-0.5">
              {!release.isUpcoming ? (
                <StarRating value={release.rating} onChange={(r) => onRate(release.itemId, r)} size="sm" compact />
              ) : (
                <span className="font-mono-num text-[11px] text-[var(--upcoming)] truncate"><OrdinalDate iso={release.date} /></span>
              )}
              <button
                type="button"
                onClick={() => onOpenTracks(release)}
                title="View tracklist, previews & streaming links"
                className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface)] hover:bg-[var(--brand-soft)] border border-[var(--border)] text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--brand)] transition-colors cursor-pointer"
              >
                <ListMusic className="w-3 h-3" />
                <span>Tracks</span>
              </button>
            </div>
          </div>
        )}
      </article>
    );
  }

  // Sleek Horizontal List Row Mode
  return (
    <article ref={cardRef} className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] p-3 transition-all duration-200 flex gap-3.5 items-center min-w-0 max-w-full overflow-hidden card-elevated">
      {/* Sleeve Artwork */}
      <a
        {...primaryLinkProps}
        className="relative w-16 h-16 sm:w-[76px] sm:h-[76px] rounded-xl overflow-hidden shrink-0 ring-1 ring-white/10 shadow-md flex items-center justify-center"
        style={{ background: `color-mix(in srgb, ${accent} 16%, var(--bg))` }}
      >
        <span className="font-display text-sm font-extrabold tracking-wide" style={{ color: accent }}>
          {initials || '♪'}
        </span>
        {coverSrc && !imgError && (
          <img
            src={coverSrc}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={handleImgError}
            className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        )}
      </a>

      {/* Content Stack */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {release.isNew && (
              <span
                title="New since your last visit"
                className="w-2 h-2 rounded-full bg-[var(--brand)] shrink-0"
              />
            )}
            <span
              className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-full leading-none"
              style={{
                color: accent,
                backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)`,
              }}
            >
              {release.type}
            </span>
            {release.isAppearance && (
              <span className="text-[10px] font-bold uppercase tracking-wider leading-none text-[var(--feature)]">
                · Feature
              </span>
            )}
            {release.isLive && (
              <span className="text-[10px] font-bold uppercase tracking-wider leading-none text-[var(--live)]">
                · Live
              </span>
            )}
            {release.isUpcoming && (
              <span className="text-[10px] font-bold uppercase tracking-wider leading-none text-[var(--upcoming)]">
                · Upcoming
              </span>
            )}
            {release.genre && release.genre !== 'Other' && (
              <span className="text-[10px] font-medium leading-none text-[var(--text-muted)] truncate">
                · {release.genre}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => onHide(release)}
            title="Hide release"
            aria-label={`Hide ${release.title}`}
            className="opacity-60 group-hover:opacity-100 hover:opacity-100 focus:opacity-100 inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] px-1.5 py-0.5 rounded-full hover:bg-white/5 transition cursor-pointer shrink-0"
          >
            <EyeOff className="w-3 h-3" />
            <span className="hidden sm:inline">Hide</span>
          </button>
        </div>

        <a
          {...primaryLinkProps}
          className="block text-[14px] font-bold text-[var(--text)] hover:text-[var(--brand)] truncate transition-colors leading-snug mt-1"
        >
          {release.title}
        </a>

        <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
          {release.artist}
          {showMatch && <span className="text-[var(--feature)] font-medium"> · via {release.watchedArtist}</span>}
        </p>

        {/* Bottom row: Action Pills + Inline Stars */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-2">
          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            <button
              type="button"
              onClick={() => onOpenTracks(release)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-white/[0.05] hover:bg-[var(--brand-soft)] text-[var(--text-muted)] hover:text-[var(--brand)] font-medium transition-colors cursor-pointer"
              title="View tracklist & 30s previews"
            >
              <ListMusic className="w-3 h-3" />
              Tracks
            </button>
            {spotifyUrl && (
              <a
                href={spotifyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={
                  preferredService === 'spotify'
                    ? 'px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-[#1db954]/12 hover:bg-[#1db954]/22 font-semibold text-[#4ade80] transition-colors'
                    : 'hidden sm:inline-block px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.05] transition-colors'
                }
              >
                Spotify
              </a>
            )}
            {ytMusicUrl && (
              <a
                href={ytMusicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={
                  preferredService === 'youtube_music'
                    ? 'px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-[#ff0033]/15 hover:bg-[#ff0033]/25 font-semibold text-[#ff6b81] transition-colors'
                    : 'hidden sm:inline-block px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.05] transition-colors'
                }
              >
                YT Music
              </a>
            )}
            {youtubeUrl && (
              <a
                {...getYoutubeLinkProps(youtubeUrl)}
                className={
                  preferredService === 'youtube'
                    ? 'px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-[#ff0000]/15 hover:bg-[#ff0000]/25 font-semibold text-[#ff6b6b] transition-colors'
                    : 'hidden sm:inline-block px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.05] transition-colors'
                }
              >
                YouTube
              </a>
            )}
            {release.links.deezer && (
              <a
                href={release.links.deezer}
                target="_blank"
                rel="noopener noreferrer"
                className={
                  preferredService === 'deezer'
                    ? 'px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-[#a238ff]/18 hover:bg-[#a238ff]/28 font-semibold text-[#c48aff] transition-colors'
                    : 'hidden sm:inline-block px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.05] transition-colors'
                }
              >
                Deezer
              </a>
            )}
          </div>

          {!release.isUpcoming ? (
            <StarRating value={release.rating} onChange={(r) => onRate(release.itemId, r)} size="sm" compact />
          ) : (
            <span className="font-mono-num text-[10px] text-[var(--upcoming)]"><OrdinalDate iso={release.date} /></span>
          )}
        </div>
      </div>
    </article>
  );
}
