import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Calendar,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Ticket,
} from 'lucide-react';
import { useDateFormat } from '../dateFormat';
import type { ConcertItem } from '../types';

export interface CalendarCell {
  dateIso: string;
  day: number;
  inCurrentMonth: boolean;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toUtcIso(year: number, monthIndex: number, day: number): string {
  const d = new Date(Date.UTC(year, monthIndex, day));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/**
 * Builds a Monday-first 7-column calendar month grid (35 or 42 cells).
 * Uses UTC arithmetic so DST / local timezone shifts never cause off-by-one dates.
 */
export function buildCalendarMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  const firstDayOfMonth = new Date(Date.UTC(year, monthIndex, 1));
  const jsWeekday = firstDayOfMonth.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const leadingDays = (jsWeekday + 6) % 7; // Mon = 0, Sun = 6
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((leadingDays + daysInMonth) / 7) * 7;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const offset = i - leadingDays + 1;
    const d = new Date(Date.UTC(year, monthIndex, offset));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const day = d.getUTCDate();
    cells.push({
      dateIso: `${y}-${pad2(m + 1)}-${pad2(day)}`,
      day,
      inCurrentMonth: y === year && m === monthIndex,
    });
  }
  return cells;
}

interface ConcertsCalendarProps {
  concerts: ConcertItem[];
  onSelectConcert: (concert: ConcertItem) => void;
  onToggleWatchlist: (concert: ConcertItem) => void;
  isFestivalConcert: (concert: ConcertItem) => boolean;
}

export function ConcertsCalendar({
  concerts,
  onSelectConcert,
  onToggleWatchlist,
  isFestivalConcert,
}: ConcertsCalendarProps) {
  const { formatDate, formatDateRange } = useDateFormat();
  const todayIso = useMemo(() => getLocalTodayIso(), []);
  const initialNow = useMemo(() => new Date(), []);

  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() => ({
    year: initialNow.getFullYear(),
    month: initialNow.getMonth(),
  }));

  const byDate = useMemo(() => {
    const map = new Map<string, ConcertItem[]>();
    const pushDay = (key: string, c: ConcertItem) => {
      const list = map.get(key) || [];
      list.push(c);
      map.set(key, list);
    };
    for (const c of concerts) {
      const startKey = (c.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startKey)) continue;
      const endKey = (c.endDate || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(endKey) && endKey > startKey) {
        const startMs = Date.parse(`${startKey}T00:00:00Z`);
        const endMs = Date.parse(`${endKey}T00:00:00Z`);
        const days = Math.min(14, Math.round((endMs - startMs) / 86400000));
        for (let d = 0; d <= days; d++) {
          const dt = new Date(startMs + d * 86400000);
          const iso = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
          pushDay(iso, c);
        }
      } else {
        pushDay(startKey, c);
      }
    }
    return map;
  }, [concerts]);

  const monthPrefix = `${viewMonth.year}-${pad2(viewMonth.month + 1)}`;

  const monthGigCount = useMemo(() => {
    let count = 0;
    for (const [dateKey, list] of byDate.entries()) {
      if (dateKey.startsWith(monthPrefix)) count += list.length;
    }
    return count;
  }, [byDate, monthPrefix]);

  const firstGigInMonth = useMemo(() => {
    let earliest: string | null = null;
    for (const dateKey of byDate.keys()) {
      if (dateKey.startsWith(monthPrefix)) {
        if (!earliest || dateKey < earliest) earliest = dateKey;
      }
    }
    return earliest;
  }, [byDate, monthPrefix]);

  const nextUpcomingDate = useMemo(() => {
    const sorted = [...byDate.keys()].sort();
    return sorted.find((d) => d >= todayIso) || sorted[0] || null;
  }, [byDate, todayIso]);

  const [selectedDate, setSelectedDate] = useState<string | null>(() => {
    if (byDate.has(todayIso)) return todayIso;
    return firstGigInMonth;
  });

  useEffect(() => {
    if (selectedDate && selectedDate.startsWith(monthPrefix) && byDate.has(selectedDate)) {
      return;
    }
    if (todayIso.startsWith(monthPrefix) && byDate.has(todayIso)) {
      setSelectedDate(todayIso);
    } else {
      setSelectedDate(firstGigInMonth);
    }
  }, [monthPrefix, byDate, firstGigInMonth, todayIso, selectedDate]);

  const cells = useMemo(
    () => buildCalendarMonthGrid(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month],
  );

  function shiftMonth(delta: number) {
    setViewMonth((prev) => {
      const d = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });
  }

  function jumpToDate(iso: string) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!m) return;
    setViewMonth({ year: Number(m[1]), month: Number(m[2]) - 1 });
    setSelectedDate(iso.slice(0, 10));
  }

  const selectedGigs = selectedDate ? byDate.get(selectedDate) || [] : [];

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden card-elevated">
        {/* Calendar Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="w-8 h-8 rounded-full border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--border-strong)] flex items-center justify-center text-[var(--text)] transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <h2 className="font-display text-base sm:text-lg font-extrabold text-[var(--text)] min-w-[145px] text-center">
              {MONTH_NAMES[viewMonth.month]} {viewMonth.year}
            </h2>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="w-8 h-8 rounded-full border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--border-strong)] flex items-center justify-center text-[var(--text)] transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => jumpToDate(toUtcIso(initialNow.getFullYear(), initialNow.getMonth(), initialNow.getDate()))}
              className="px-2.5 py-1 rounded-full text-[11px] font-semibold border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--border-strong)] transition cursor-pointer"
            >
              Today
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono-num text-[var(--text-muted)]">
              {monthGigCount} {monthGigCount === 1 ? 'gig' : 'gigs'} this month
            </span>
            {monthGigCount === 0 && nextUpcomingDate && (
              <button
                type="button"
                onClick={() => jumpToDate(nextUpcomingDate)}
                className="px-3 py-1 rounded-full text-[11px] font-bold bg-[var(--brand-soft)] text-[var(--brand)] hover:opacity-85 transition cursor-pointer"
              >
                Jump to next gig
              </button>
            )}
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-3 px-4 py-2 border-b border-[var(--border)]/70 bg-[var(--bg)]/35 text-[10px] font-semibold text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--brand)]" />
            Watchlist
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--feature)]" />
            Tracked artist / Festival
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--text-muted)]/60" />
            Venue show
          </span>
        </div>

        {/* Weekday Header */}
        <div className="grid grid-cols-7 border-b border-[var(--border)] bg-[var(--bg)]/50">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="py-2 text-center text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]"
            >
              {day}
            </div>
          ))}
        </div>

        {/* Calendar Grid */}
        <div className="grid grid-cols-7 auto-rows-fr">
          {cells.map((cell, idx) => {
            const dayGigs = byDate.get(cell.dateIso) || [];
            const isToday = cell.dateIso === todayIso;
            const isSelected = cell.dateIso === selectedDate;
            const hasRightBorder = (idx + 1) % 7 !== 0;

            return (
              <div
                key={cell.dateIso}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedDate(cell.dateIso)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedDate(cell.dateIso);
                  }
                }}
                className={`min-h-[64px] sm:min-h-[104px] p-1 sm:p-1.5 border-b border-[var(--border)]/70 ${
                  hasRightBorder ? 'border-r border-[var(--border)]/70' : ''
                } text-left transition cursor-pointer flex flex-col ${
                  isSelected
                    ? 'bg-[var(--brand-soft)]/55 ring-1 ring-inset ring-[var(--brand)]'
                    : cell.inCurrentMonth
                      ? 'hover:bg-[var(--surface-hover)]'
                      : 'bg-[var(--bg)]/45 text-[var(--text-muted)]/45 hover:bg-[var(--surface-hover)]/60'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span
                    className={`font-mono-num text-[11px] sm:text-xs font-bold leading-none w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center ${
                      isToday
                        ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                        : cell.inCurrentMonth
                          ? 'text-[var(--text)]'
                          : 'text-[var(--text-muted)]/50'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {dayGigs.length > 0 && (
                    <span className="sm:hidden font-mono-num text-[9px] font-bold px-1 py-0.5 rounded bg-[var(--surface-raised)] text-[var(--text-muted)] leading-none">
                      {dayGigs.length}
                    </span>
                  )}
                </div>

                {/* Desktop chips */}
                <div className="hidden sm:flex flex-col gap-1 min-w-0">
                  {dayGigs.slice(0, 3).map((g) => {
                    const isFest = isFestivalConcert(g);
                    const isTracked = g.matchedArtists.length > 0;
                    const chipClass = g.watchlisted
                      ? 'bg-[var(--brand-soft)] text-[var(--brand)] border-[var(--brand)]/40'
                      : isTracked || isFest
                        ? 'border-[var(--feature)]/40 text-[var(--feature)]'
                        : 'bg-[var(--surface-raised)] text-[var(--text)] border-[var(--border)]';
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectConcert(g);
                        }}
                        title={`${g.title} — ${g.venue}, ${g.city}`}
                        className={`w-full text-left truncate px-1.5 py-0.5 rounded text-[10px] font-semibold border hover:opacity-85 transition cursor-pointer ${chipClass}`}
                        style={
                          !g.watchlisted && (isTracked || isFest)
                            ? { backgroundColor: 'color-mix(in srgb, var(--feature) 12%, transparent)' }
                            : undefined
                        }
                      >
                        {g.title}
                      </button>
                    );
                  })}
                  {dayGigs.length > 3 && (
                    <span className="text-[10px] font-semibold text-[var(--text-muted)] px-1">
                      +{dayGigs.length - 3} more
                    </span>
                  )}
                </div>

                {/* Mobile indicator dots */}
                {dayGigs.length > 0 && (
                  <div className="flex sm:hidden flex-wrap gap-1 mt-auto pt-1">
                    {dayGigs.slice(0, 4).map((g) => {
                      const isFest = isFestivalConcert(g);
                      const isTracked = g.matchedArtists.length > 0;
                      const dotClass = g.watchlisted
                        ? 'bg-[var(--brand)]'
                        : isTracked || isFest
                          ? 'bg-[var(--feature)]'
                          : 'bg-[var(--text-muted)]/60';
                      return <span key={g.id} className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />;
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Day Agenda */}
      {selectedDate && selectedGigs.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm sm:text-base font-bold text-[var(--text)] flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-[var(--brand)]" />
              {formatDate(selectedDate)}
              <span className="font-mono-num text-xs font-normal text-[var(--text-muted)]">
                ({selectedGigs.length} {selectedGigs.length === 1 ? 'gig' : 'gigs'})
              </span>
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {selectedGigs.map((c) => {
              const isFest = isFestivalConcert(c);
              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectConcert(c)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectConcert(c);
                    }
                  }}
                  className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] p-3 flex gap-3 items-center transition cursor-pointer card-elevated"
                >
                  <div className="relative w-12 h-16 rounded-lg overflow-hidden shrink-0 bg-[var(--bg)] ring-1 ring-white/10 flex items-center justify-center">
                    <Ticket className="w-4 h-4 text-[var(--text-muted)]/40" />
                    {c.imageUrl && (
                      <img
                        src={c.imageUrl}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {c.endDate && c.endDate > c.date && (
                        <span className="font-mono-num text-[10px] font-bold text-[var(--brand)]">
                          {formatDateRange(c.date, c.endDate)}
                        </span>
                      )}
                      {c.time && (
                        <span className="font-mono-num text-[10px] font-bold text-[var(--brand)]">
                          {c.time}
                        </span>
                      )}
                      {isFest && (
                        <span
                          className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-full leading-none"
                          style={{
                            color: 'var(--feature)',
                            backgroundColor: 'color-mix(in srgb, var(--feature) 14%, transparent)',
                          }}
                        >
                          Festival
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-[var(--text)] truncate group-hover:text-[var(--brand)] transition-colors">
                      {c.title}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {c.venue} · {c.city}
                      </span>
                    </p>
                    {c.matchedArtists.length > 0 && (
                      <p className="text-[11px] font-semibold text-[var(--feature)] truncate">
                        Tracked: {c.matchedArtists.join(', ')}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleWatchlist(c);
                    }}
                    aria-label={c.watchlisted ? `Remove ${c.title} from watchlist` : `Add ${c.title} to watchlist`}
                    title={c.watchlisted ? 'On Watchlist' : 'Add to Watchlist'}
                    className={`p-1.5 rounded-full hover:bg-white/5 transition cursor-pointer shrink-0 ${
                      c.watchlisted ? 'text-[var(--brand)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Bookmark className={`w-4 h-4 ${c.watchlisted ? 'fill-current' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
