import { useEffect, useState, type FormEvent } from 'react';
import { Check, ExternalLink, Loader2, Search, Video, X } from 'lucide-react';
import { api } from '../api';
import type { YoutubeChannelCandidate } from '../types';

interface YoutubeChannelPickerModalProps {
  artistName: string;
  onClose: () => void;
  onSelectChannel: (channelIdOrHandle: string) => Promise<void>;
  onMarkNoYoutube?: () => Promise<void>;
}

export function YoutubeChannelPickerModal({
  artistName,
  onClose,
  onSelectChannel,
  onMarkNoYoutube,
}: YoutubeChannelPickerModalProps) {
  const [query, setQuery] = useState(artistName);
  const [loading, setLoading] = useState(true);
  const [candidates, setCandidates] = useState<YoutubeChannelCandidate[]>([]);
  const [usedApi, setUsedApi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [markingNoYt, setMarkingNoYt] = useState(false);

  async function runSearch(input: string) {
    const trimmed = input.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.previewYoutubeChannels(trimmed);
      setCandidates(res.candidates);
      setUsedApi(res.usedApi);
    } catch (err) {
      setCandidates([]);
      setError(err instanceof Error ? err.message : 'Could not search YouTube channels');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void runSearch(artistName);
  }, [artistName]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runSearch(query);
  }

  async function handlePick(channelId: string) {
    setSelectingId(channelId);
    setError(null);
    try {
      await onSelectChannel(channelId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to map channel');
      setSelectingId(null);
    }
  }

  async function handleMarkNoYoutube() {
    if (!onMarkNoYoutube) return;
    setMarkingNoYt(true);
    setError(null);
    try {
      await onMarkNoYoutube();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark as No YT');
      setMarkingNoYt(false);
    }
  }

  const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${artistName} official channel`,
  )}&sp=EgIQAg%253D%253D`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Map YouTube channel for ${artistName}`}
      className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border)] shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-base font-extrabold text-[var(--text)] truncate">
              Map YouTube channel
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
              Preview recent uploads for <strong className="text-[var(--text)]">{artistName}</strong> before saving
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close channel picker"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-5 py-3.5 border-b border-[var(--border)] flex gap-2 shrink-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or paste @handle / channel URL"
              className="w-full h-9 rounded-full border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="px-4 h-9 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {loading ? 'Searching…' : 'Preview'}
          </button>
        </form>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
          {error && (
            <p className="text-xs text-[var(--dislike)] bg-[var(--dislike)]/10 border border-[var(--dislike)]/30 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--brand)]" />
              Checking YouTube channels and recent uploads…
            </div>
          ) : candidates.length === 0 ? (
            <div className="py-8 text-center space-y-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)]/50 px-4">
              <Video className="w-7 h-7 text-[var(--text-muted)]/50 mx-auto" />
              <p className="text-xs font-semibold text-[var(--text)]">No matching channels found</p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {usedApi
                  ? 'Try pasting a direct @handle or channel URL above.'
                  : 'Try pasting the exact @handle or channel URL above (or add a YouTube API key for full search).'}
              </p>
            </div>
          ) : (
            candidates.map((ch) => (
              <div
                key={ch.channelId}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/70 p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {ch.thumbnailUrl && (
                      <img
                        src={ch.thumbnailUrl}
                        alt=""
                        className="w-9 h-9 rounded-full object-cover shrink-0 border border-[var(--border)]"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--text)] truncate">{ch.channelName}</p>
                      <p className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                        {ch.handle ? `${ch.handle} · ` : ''}
                        {ch.channelId}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={selectingId !== null}
                    onClick={() => handlePick(ch.channelId)}
                    className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold hover:opacity-90 cursor-pointer disabled:opacity-50"
                  >
                    {selectingId === ch.channelId ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Mapping…
                      </>
                    ) : (
                      <>
                        <Check className="w-3 h-3" />
                        Map Channel
                      </>
                    )}
                  </button>
                </div>

                {ch.preview.length > 0 ? (
                  <ul className="space-y-1 border-t border-[var(--border)]/60 pt-2">
                    {ch.preview.map((v) => (
                      <li key={v.videoId} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[var(--text)] truncate">{v.title}</span>
                        <span className="text-[10px] font-mono-num text-[var(--text-muted)] shrink-0">
                          {v.publishedAt ? v.publishedAt.slice(0, 10) : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-[var(--text-muted)] border-t border-[var(--border)]/60 pt-2">
                    No recent public uploads returned by RSS.
                  </p>
                )}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--border)] bg-[var(--bg)]/40 shrink-0">
          <a
            href={ytSearchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--brand)] transition"
          >
            Open YouTube search
            <ExternalLink className="w-3 h-3" />
          </a>
          <div className="flex items-center gap-2">
            {onMarkNoYoutube && (
              <button
                type="button"
                disabled={markingNoYt || selectingId !== null}
                onClick={handleMarkNoYoutube}
                className="px-3.5 py-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-raised)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer disabled:opacity-50"
              >
                {markingNoYt ? 'Saving…' : 'No YT'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-full border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
