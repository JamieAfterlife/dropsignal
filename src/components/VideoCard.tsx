import { EyeOff, Play } from 'lucide-react';
import type { FeedVideo } from '../types';
import { useDateFormat } from '../dateFormat';
import { getYoutubeLinkProps } from '../utils/youtubeLinks';
import { StarRating } from './StarRating';

interface VideoCardProps {
  video: FeedVideo;
  onRate: (itemId: string, rating: number) => void;
  onHide: (video: FeedVideo) => void;
}

const LIVE_VIDEO_RE =
  /\b(?:live\s+(?:in|at|from|on|session|performance|concert|video)|studio\s+live|pro[\s-]?shot|full\s+(?:concert|show|set)|tiny\s+desk|kexp|audiotree|blackboard\s+version|the\s+first\s+take)\b|(?:\(|\[)\s*live\s*(?:\)|\])/i;

export function isLiveVideo(title: string): boolean {
  return LIVE_VIDEO_RE.test(title);
}

function formatDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function VideoCard({ video, onRate, onHide }: VideoCardProps) {
  const { formatDate } = useDateFormat();
  const duration = formatDuration(video.durationSeconds);
  const live = isLiveVideo(video.title);
  const accent = live ? 'var(--live)' : 'var(--video)';

  return (
    <article className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] p-3 transition-all duration-200 flex gap-3.5 items-center min-w-0 max-w-full overflow-hidden card-elevated">
      {/* Compact 16:9 Thumbnail matching ReleaseCard height */}
      <a
        {...getYoutubeLinkProps(video.url)}
        className="relative w-24 h-[54px] sm:w-[120px] sm:h-[68px] rounded-xl bg-[var(--bg)] shrink-0 block overflow-hidden ring-1 ring-white/10 shadow-md"
      >
        {video.thumbnailUrl && (
          <img
            src={video.thumbnailUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        )}
        <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
          <span className="w-7 h-7 rounded-full bg-black/70 border border-white/20 text-white flex items-center justify-center backdrop-blur-md group-hover:scale-110 group-hover:bg-[var(--brand)] group-hover:text-[var(--brand-ink)] group-hover:border-transparent transition-all duration-200">
            <Play className="w-3 h-3 fill-current ml-0.5" />
          </span>
        </div>
        {duration && (
          <span className="font-mono-num absolute bottom-1 right-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-black/80 text-white leading-none">
            {duration}
          </span>
        )}
      </a>

      {/* Content Stack */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {video.isNew && (
              <span
                title="New since your last visit"
                className="w-2 h-2 rounded-full bg-[var(--brand)] shrink-0"
              />
            )}
            <span
              className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full leading-none shrink-0"
              style={{
                color: accent,
                backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)`,
              }}
            >
              {live ? 'Live' : 'Video'}
            </span>
            <span className="font-mono-num text-[10px] text-[var(--text-muted)] truncate">
              {formatDate(video.date)}
              {video.genre && video.genre !== 'Other' ? ` · ${video.genre}` : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onHide(video)}
            title="Hide video"
            aria-label={`Hide ${video.title}`}
            className="opacity-60 group-hover:opacity-100 hover:opacity-100 focus:opacity-100 inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] px-1.5 py-0.5 rounded-full hover:bg-white/5 transition cursor-pointer shrink-0"
          >
            <EyeOff className="w-3 h-3" />
            <span className="hidden sm:inline">Hide</span>
          </button>
        </div>

        <a
          {...getYoutubeLinkProps(video.url)}
          className="block text-sm font-bold text-[var(--text)] hover:text-[var(--brand)] truncate leading-snug mt-0.5 transition-colors"
          title={video.title}
        >
          {video.title}
        </a>

        <p className="text-xs text-[var(--text-muted)] truncate">
          {video.artist}
          {video.channelName && video.channelName !== video.artist ? ` · ${video.channelName}` : ''}
        </p>

        <div className="flex items-center justify-between gap-2 mt-1">
          <StarRating value={video.rating} onChange={(r) => onRate(video.itemId, r)} compact />
        </div>
      </div>
    </article>
  );
}
