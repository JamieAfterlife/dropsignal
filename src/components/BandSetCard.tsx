import { EyeOff, Play, Video } from 'lucide-react';
import type { BandSetItem } from '../types';
import { useDateFormat } from '../dateFormat';
import { getYoutubeLinkProps } from '../utils/youtubeLinks';
import { StarRating } from './StarRating';

interface BandSetCardProps {
  set: BandSetItem;
  onRate: (itemId: string, rating: number, snapshot: Record<string, unknown>) => void;
  onHide: (set: BandSetItem) => void;
  onFilterByGenre?: (genre: string) => void;
  onFilterByFestival?: (festival: string) => void;
}

function formatDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function BandSetCard({
  set,
  onRate,
  onHide,
  onFilterByGenre,
  onFilterByFestival,
}: BandSetCardProps) {
  const { formatDate } = useDateFormat();
  const duration = formatDuration(set.durationSeconds);

  return (
    <article className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] overflow-hidden transition-all duration-200 flex flex-col card-elevated">
      <a
        {...getYoutubeLinkProps(set.url)}
        className="relative aspect-video bg-[var(--bg)] block overflow-hidden"
      >
        {set.thumbnailUrl && (
          <img
            src={set.thumbnailUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent flex items-center justify-center">
          <span className="w-11 h-11 rounded-full bg-black/65 border border-white/20 text-white flex items-center justify-center backdrop-blur-md group-hover:scale-110 group-hover:bg-[var(--brand)] group-hover:text-[var(--brand-ink)] group-hover:border-transparent transition-all duration-200 shadow-xl">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </span>
        </div>

        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] shadow">
            <Video className="w-2.5 h-2.5" />
            Pro-Shot
          </span>
          {set.festival && (
            <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-black/70 border border-white/15 backdrop-blur-md text-white max-w-[160px] truncate">
              {set.festival}
            </span>
          )}
        </div>

        {duration && (
          <span className="font-mono-num absolute bottom-2.5 right-2.5 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-black/75 border border-white/10 backdrop-blur-md text-white">
            {duration}
          </span>
        )}
      </a>

      <div className="p-3.5 flex-1 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => set.festival && onFilterByFestival?.(set.festival)}
            disabled={!set.festival || !onFilterByFestival}
            className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-[var(--brand-soft)] text-[var(--brand)] truncate max-w-[180px] cursor-pointer disabled:cursor-default"
          >
            {set.festival || 'Live Set'}
          </button>
          <span className="font-mono-num text-[11px] text-[var(--text-muted)] shrink-0">{formatDate(set.date)}</span>
        </div>

        <a
          {...getYoutubeLinkProps(set.url)}
          className="text-sm font-bold text-[var(--text)] hover:text-[var(--brand)] line-clamp-2 leading-snug transition-colors"
        >
          {set.title}
        </a>

        <div className="flex flex-wrap items-center gap-1.5">
          {set.matchedArtists.map((artist) => (
            <span
              key={artist}
              className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--surface-raised)] text-[var(--text)] border border-[var(--border-strong)]"
            >
              {artist}
            </span>
          ))}
          {set.genre && (
            <button
              type="button"
              onClick={() => onFilterByGenre?.(set.genre)}
              className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white/5 text-[var(--text-muted)] hover:text-[var(--text)] border border-[var(--border)] cursor-pointer"
            >
              {set.genre}
            </button>
          )}
        </div>

        <p className="text-[11px] text-[var(--text-muted)]/70 truncate">{set.channelName}</p>

        <div className="flex items-center justify-between gap-2 mt-auto pt-2.5 border-t border-[var(--border)]">
          <StarRating
            value={set.rating}
            onChange={(r) =>
              onRate(set.itemId, r, {
                title: set.title,
                artist: set.matchedArtists.join(', ') || set.channelName,
                type: 'Live Set',
                release_date: set.date,
                image: set.thumbnailUrl,
                url: set.url,
              })
            }
          />
          <button
            type="button"
            onClick={() => onHide(set)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text)] px-2 py-1 rounded-md hover:bg-white/5 transition-colors cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" />
            Hide
          </button>
        </div>
      </div>
    </article>
  );
}
