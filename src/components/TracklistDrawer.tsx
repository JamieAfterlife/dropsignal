import { useEffect, useRef, useState } from 'react';
import { X, Play, Pause, ExternalLink } from 'lucide-react';
import { api, getCachedReleaseCover } from '../api';
import { useDateFormat } from '../dateFormat';
import { getYoutubeLinkProps } from '../utils/youtubeLinks';
import type { FeedRelease, TrackPreview } from '../types';

interface TracklistDrawerProps {
  release: FeedRelease | null;
  onClose: () => void;
}

function fmtTime(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function TracklistDrawer({ release, onClose }: TracklistDrawerProps) {
  const { formatDate } = useDateFormat();
  const [tracks, setTracks] = useState<TrackPreview[]>([]);
  const [loading, setLoading] = useState(false);
  const [playingUrl, setPlayingUrl] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setImgError(false);
  }, [release?.id]);

  useEffect(() => {
    if (!release) {
      audioRef.current?.pause();
      setPlayingUrl(null);
      return;
    }
    setLoading(true);
    setTracks([]);
    api
      .getReleaseTracks(release.id)
      .then((res) => setTracks(res.tracks))
      .catch(() => setTracks([]))
      .finally(() => setLoading(false));

    return () => {
      audioRef.current?.pause();
      setPlayingUrl(null);
    };
  }, [release]);

  function togglePreview(url: string) {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.addEventListener('ended', () => setPlayingUrl(null));
    }
    if (playingUrl === url) {
      audioRef.current.pause();
      setPlayingUrl(null);
    } else {
      audioRef.current.src = url;
      audioRef.current.play().catch(() => setPlayingUrl(null));
      setPlayingUrl(url);
    }
  }

  if (!release) return null;

  const coverSrc = getCachedReleaseCover(release.id) ?? release.coverUrl;
  const spotifyUrl = release.links.spotify || release.links.spotify_search;
  const ytMusicUrl = release.links.youtube_music || release.links.youtube_music_search;
  const youtubeUrl = release.links.youtube || release.links.youtube_search;
  const deezerUrl = release.links.deezer;
  const mbUrl = release.musicbrainzUrl;
  const hasAnyLink = Boolean(spotifyUrl || ytMusicUrl || youtubeUrl || deezerUrl || mbUrl);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-[var(--surface)] border-t sm:border-t-0 sm:border-l border-[var(--border)] rounded-t-3xl sm:rounded-none max-h-[86dvh] sm:max-h-dvh flex flex-col shadow-2xl overflow-hidden sheet-up sm:animate-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Atmospheric blurred artwork header */}
        <div className="relative flex items-start gap-3.5 p-4 border-b border-[var(--border)] overflow-hidden">
          {coverSrc && !imgError && (
            <img
              src={coverSrc}
              alt=""
              aria-hidden="true"
              onError={() => setImgError(true)}
              className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-25 scale-125 pointer-events-none"
            />
          )}
          <div className="relative z-10 flex items-start gap-3.5 w-full">
            {coverSrc && !imgError && (
              <img
                src={coverSrc}
                alt=""
                onError={() => setImgError(true)}
                className="w-16 h-16 rounded-xl object-cover ring-1 ring-white/15 shadow-lg shrink-0"
              />
            )}
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-lg font-extrabold text-[var(--text)] truncate leading-tight">
                {release.title}
              </h2>
              <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">{release.artist}</p>
              <p className="font-mono-num text-[11px] text-[var(--brand)] mt-1">
                {release.type} · {formatDate(release.date)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close tracklist"
              className="w-8 h-8 rounded-full flex items-center justify-center bg-black/35 text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/55 cursor-pointer transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Listen On Streaming Links Bar */}
        {hasAnyLink && (
          <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--bg)]/50 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-[var(--text-muted)] mr-1">Listen on:</span>
            {spotifyUrl && (
              <a
                href={spotifyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1db954]/15 hover:bg-[#1db954]/25 text-[#4ade80] text-xs font-semibold transition-colors"
              >
                Spotify
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {ytMusicUrl && (
              <a
                href={ytMusicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface-raised)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text)] text-xs font-semibold transition-colors"
              >
                YT Music
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {youtubeUrl && (
              <a
                {...getYoutubeLinkProps(youtubeUrl)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface-raised)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text)] text-xs font-semibold transition-colors"
              >
                YouTube
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {deezerUrl && (
              <a
                href={deezerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface-raised)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text)] text-xs font-semibold transition-colors"
              >
                Deezer
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {mbUrl && (
              <a
                href={mbUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface-raised)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] text-xs font-semibold transition-colors"
              >
                MusicBrainz
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {loading ? (
            <div className="py-12 text-center text-xs text-[var(--text-muted)]">
              Loading tracklist &amp; 30s previews…
            </div>
          ) : tracks.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--text-muted)]">
              No tracklist available yet for this release.
            </div>
          ) : (
            tracks.map((t, idx) => {
              const isPlaying = Boolean(t.previewUrl && playingUrl === t.previewUrl);
              return (
                <div
                  key={`${t.position}-${idx}`}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors ${
                    isPlaying ? 'bg-[var(--brand-soft)] border border-[var(--brand)]/25' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  {t.previewUrl ? (
                    <button
                      type="button"
                      onClick={() => togglePreview(t.previewUrl!)}
                      aria-label={isPlaying ? `Pause ${t.title}` : `Preview ${t.title}`}
                      className="w-7 h-7 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] flex items-center justify-center shrink-0 cursor-pointer hover:scale-105 transition-transform shadow-sm"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                    </button>
                  ) : (
                    <span className="font-mono-num text-xs text-[var(--text-muted)] w-7 text-center shrink-0">
                      {t.position}
                    </span>
                  )}

                  <span className={`text-sm truncate flex-1 ${isPlaying ? 'font-bold text-[var(--brand)]' : 'text-[var(--text)]'}`}>
                    {t.title}
                  </span>

                  {isPlaying && (
                    <span className="inline-flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                      <span className="w-0.5 h-full bg-[var(--brand)] rounded-full origin-bottom eq-bar-1" />
                      <span className="w-0.5 h-full bg-[var(--brand)] rounded-full origin-bottom eq-bar-2" />
                      <span className="w-0.5 h-full bg-[var(--brand)] rounded-full origin-bottom eq-bar-3" />
                    </span>
                  )}
                  {t.durationSec > 0 && (
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)] shrink-0">
                      {fmtTime(t.durationSec)}
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
