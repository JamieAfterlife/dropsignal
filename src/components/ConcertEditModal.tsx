import { useEffect, useState } from 'react';
import { Lock, Unlock, X } from 'lucide-react';
import { api } from '../api';
import type { ConcertItem } from '../types';

interface ConcertEditModalProps {
  concert: ConcertItem | null;
  defaultCity?: string;
  defaultRegion?: string;
  onClose: () => void;
  onSaved: (concert: ConcertItem, mode: 'created' | 'updated' | 'unlocked') => void;
}

export function ConcertEditModal({
  concert,
  defaultCity = 'Auckland',
  defaultRegion = 'North Island',
  onClose,
  onSaved,
}: ConcertEditModalProps) {
  const isEdit = concert !== null;
  const [title, setTitle] = useState(concert?.title || '');
  const [date, setDate] = useState(concert?.date || new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(concert?.endDate || '');
  const [time, setTime] = useState(concert?.time || '');
  const [venue, setVenue] = useState(concert?.venue || '');
  const [city, setCity] = useState(concert?.city || defaultCity);
  const [region, setRegion] = useState(concert?.region || defaultRegion);
  const [lineup, setLineup] = useState(concert?.lineup || '');
  const [genre, setGenre] = useState(concert?.genre && concert.genre !== 'Other' ? concert.genre : '');
  const [ticketUrl, setTicketUrl] = useState(concert?.ticketUrl || '');
  const [imageUrl, setImageUrl] = useState(concert?.imageUrl || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !venue.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      setError('Title, venue, and a valid date (YYYY-MM-DD) are required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: title.trim(),
        date: date.trim(),
        endDate: endDate.trim() && endDate.trim() > date.trim() ? endDate.trim() : null,
        time: time.trim() || null,
        venue: venue.trim(),
        city: city.trim() || defaultCity,
        region: region.trim() || defaultRegion,
        lineup: lineup.trim(),
        genre: genre.trim() || 'Other',
        ticketUrl: ticketUrl.trim(),
        imageUrl: imageUrl.trim() || null,
      };
      if (isEdit && concert) {
        const res = await api.updateConcert(concert.id, payload);
        onSaved(res.concert, 'updated');
      } else {
        const res = await api.createConcert(payload);
        onSaved(res.concert, 'created');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save concert');
    } finally {
      setSaving(false);
    }
  }

  async function handleUnlock() {
    if (!concert) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.updateConcert(concert.id, { unlockAll: true });
      onSaved(res.concert, 'unlocked');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock concert');
    } finally {
      setSaving(false);
    }
  }

  const hasLocks = Boolean(isEdit && concert?.lockedFields && concert.lockedFields.length > 0 && concert.source !== 'manual');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
          <div>
            <h2 className="text-sm font-bold text-[var(--text)]">
              {isEdit ? 'Edit concert' : 'Add gig manually'}
            </h2>
            {hasLocks && (
              <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1 mt-0.5">
                <Lock className="w-3 h-3 text-[var(--brand)]" />
                Edited fields are locked so daily syncs won&apos;t overwrite them.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
              Title *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Cancer Bats (CAN)"
              required
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                Start date *
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                End date (optional)
              </label>
              <input
                type="date"
                value={endDate}
                min={date}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                Time (optional)
              </label>
              <input
                type="text"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                placeholder="19:30"
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
              Venue *
            </label>
            <input
              type="text"
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="e.g. Whammy Bar"
              required
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                City
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Auckland"
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                Region
              </label>
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="North Island"
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
              Lineup / Openers
            </label>
            <textarea
              value={lineup}
              onChange={(e) => setLineup(e.target.value)}
              rows={2}
              placeholder="e.g. Cancer Bats, Drop Off Point, Chasing South"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
            />
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              Add openers or full bill — tracked artists match automatically on save.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                Genre
              </label>
              <input
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="Metal / Hardcore"
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                Ticket URL
              </label>
              <input
                type="url"
                value={ticketUrl}
                onChange={(e) => setTicketUrl(e.target.value)}
                placeholder="https://..."
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
              Poster / Image URL (optional)
            </label>
            <input
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://..."
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]">
            <div>
              {hasLocks && (
                <button
                  type="button"
                  onClick={handleUnlock}
                  disabled={saving}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] px-2.5 py-1.5 rounded-lg hover:bg-white/5 transition cursor-pointer disabled:opacity-60"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Unlock for scraper
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-3.5 py-1.5 rounded-full border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Add gig'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
