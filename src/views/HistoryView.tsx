import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Search, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useDateFormat } from '../dateFormat';
import type { HistoryItem } from '../types';
import { StarRating } from '../components/StarRating';

interface HistoryViewProps {
  onRateGlobal: (itemId: string, rating: number) => void;
}

export function HistoryView({ onRateGlobal }: HistoryViewProps) {
  const { formatDate } = useDateFormat();
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'liked' | 'disliked'>('all');

  useEffect(() => {
    api
      .getHistory()
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, []);

  async function handleRate(item: HistoryItem, rating: number) {
    if (rating === 0) {
      setItems((prev) => prev.filter((i) => i.itemId !== item.itemId));
      onRateGlobal(item.itemId, 0);
      await api.deleteRating(item.itemId);
    } else {
      setItems((prev) =>
        prev.map((i) => (i.itemId === item.itemId ? { ...i, rating, ratedAt: new Date().toISOString() } : i)),
      );
      onRateGlobal(item.itemId, rating);
      await api.rateItem(item.itemId, rating);
    }
  }

  const likes = items.filter((i) => i.rating >= 4).length;
  const dislikes = items.filter((i) => i.rating <= 3).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (filter === 'liked' && i.rating < 4) return false;
      if (filter === 'disliked' && i.rating > 3) return false;
      if (q && !`${i.artist} ${i.title} ${i.type}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, search, filter]);

  return (
    <div className="space-y-5">
      <header className="pt-1">
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text)] leading-none">
          Listening <span className="text-[var(--brand)]">History</span>
        </h1>
        <p className="text-xs text-[var(--text-muted)] mt-2">
          <span className="font-mono-num text-[var(--text)] font-semibold">{items.length}</span> rated ·{' '}
          <span className="font-mono-num text-[var(--brand)] font-semibold">{likes}</span> liked ·{' '}
          <span className="font-mono-num text-[var(--dislike)] font-semibold">{dislikes}</span> disliked
        </p>
      </header>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter rated releases or videos…"
            className="w-full h-10 rounded-full border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--brand)] focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {(['all', 'liked', 'disliked'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold border capitalize transition cursor-pointer ${
                filter === f
                  ? 'bg-[var(--brand)] text-[var(--brand-ink)] border-[var(--brand)] font-bold'
                  : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="text-sm text-[var(--text-muted)] py-10 text-center">Loading listening history…</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
          <p className="text-sm font-semibold text-[var(--text)]">No rated items yet</p>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Tap any star on a release or music video to log it here instantly.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((item) => (
            <div
              key={item.itemId}
              className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] p-3.5 flex items-center gap-3.5 card-elevated transition-colors"
            >
              {item.image ? (
                <img
                  src={item.image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-lg object-cover shrink-0 border border-[var(--border)]"
                />
              ) : (
                <div className="w-12 h-12 rounded-lg bg-[var(--surface-raised)] border border-[var(--border)] shrink-0 flex items-center justify-center text-xs font-bold text-[var(--text-muted)]">
                  ♪
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <a
                    href={item.url || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-bold text-[var(--text)] hover:text-[var(--brand)] truncate inline-flex items-center gap-1"
                  >
                    {item.title}
                    {item.url && <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />}
                  </a>
                </div>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {item.artist} · {item.type}
                  {item.releaseDate ? ` · ${formatDate(item.releaseDate)}` : ''}
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <StarRating value={item.rating} onChange={(r) => handleRate(item, r)} />
                  <button
                    type="button"
                    onClick={() => handleRate(item, 0)}
                    aria-label="Remove rating"
                    className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--dislike)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
