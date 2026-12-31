import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  ExternalLink,
  Heart,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useDateFormat } from '../dateFormat';
import type { DiscoverCard, DiscoverSavedItem } from '../types';

interface DiscoverViewProps {
  onNotify: (msg: string) => void;
  onDataChanged: () => void;
}

function getNinetyDaysAgoIso(): string {
  return new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function DiscoverView({ onNotify, onDataChanged }: DiscoverViewProps) {
  const { formatDate } = useDateFormat();
  const [mode, setMode] = useState<'queue' | 'saved'>('queue');
  const [newOnly, setNewOnly] = useState(false);
  const [queue, setQueue] = useState<DiscoverCard[]>([]);
  const [savedItems, setSavedItems] = useState<DiscoverSavedItem[]>([]);
  const [swipedIds, setSwipedIds] = useState<Set<string>>(() => new Set());
  const [swipeHistory, setSwipeHistory] = useState<Array<{ card: DiscoverCard; dir: 'left' | 'right' }>>([]);
  const [loading, setLoading] = useState(true);
  const [likedCards, setLikedCards] = useState<DiscoverCard[]>([]);
  const [passedCount, setPassedCount] = useState(0);
  const [trackedArtists, setTrackedArtists] = useState<Set<string>>(new Set());
  const [imgLoadedId, setImgLoadedId] = useState<string | null>(null);
  const [imgErrorId, setImgErrorId] = useState<string | null>(null);

  // Drag / swipe state (refs ensure synchronous tracking on the very first move frame)
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [flyDirection, setFlyDirection] = useState<'left' | 'right' | null>(null);
  const isDraggingRef = useRef(false);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startTimeRef = useRef(0);
  const dragXRef = useRef(0);
  const pointerIdRef = useRef<number | null>(null);

  // 30-second audio preview state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [trackIdx, setTrackIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [autoPlayNext, setAutoPlayNext] = useState(true);
  const userUnlockedAudioRef = useRef(false);
  const didDragRef = useRef(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setSwipedIds(new Set());
    setSwipeHistory([]);
    setLikedCards([]);
    setPassedCount(0);
    dragXRef.current = 0;
    setDragX(0);
    setFlyDirection(null);
    setImgLoadedId(null);
    setImgErrorId(null);
    try {
      const res = await api.getDiscoverQueue();
      setQueue(res.queue);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to build discovery queue');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  const loadSaved = useCallback(async () => {
    try {
      const res = await api.getDiscoverSaved();
      setSavedItems(res.items);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadQueue();
    loadSaved();
    return () => {
      audioRef.current?.pause();
    };
  }, [loadQueue, loadSaved]);

  const remainingQueue = useMemo(
    () => queue.filter((c) => !swipedIds.has(c.id)),
    [queue, swipedIds],
  );

  const activeQueue = useMemo(() => {
    if (!newOnly) return remainingQueue;
    const cutoff = getNinetyDaysAgoIso();
    return remainingQueue.filter(
      (c) => c.reason === 'New from your watchlist' || (c.releaseDate && c.releaseDate >= cutoff),
    );
  }, [remainingQueue, newOnly]);

  const current = activeQueue[0] || null;
  const nextCard = activeQueue[1] || null;

  // Preload next 3 album covers so swiping reveals cached art immediately
  useEffect(() => {
    const upcoming = activeQueue.slice(1, 4);
    for (const card of upcoming) {
      if (card.coverUrl) {
        const img = new Image();
        img.src = card.coverUrl;
      }
    }
  }, [activeQueue]);

  const previews =
    current?.previews && current.previews.length > 0
      ? current.previews
      : current?.previewUrl
        ? [{ title: current.previewTrackTitle || '30s Preview', url: current.previewUrl }]
        : [];
  const activeTrack = previews[trackIdx % Math.max(1, previews.length)] || null;

  // Reset track index when card changes
  useEffect(() => {
    setTrackIdx(0);
  }, [current?.id]);

  // Sync audio element when current card or selected track changes
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    setPlaying(false);
    setProgress(0);

    if (activeTrack?.url && autoPlayNext && userUnlockedAudioRef.current) {
      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const el = audioRef.current;
      el.src = activeTrack.url;
      el.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  }, [current?.id, activeTrack?.url, autoPlayNext]);

  // Progress listener
  useEffect(() => {
    if (!audioRef.current) audioRef.current = new Audio();
    const el = audioRef.current;
    const onTime = () => {
      if (el.duration && Number.isFinite(el.duration)) {
        setProgress(Math.min(100, (el.currentTime / el.duration) * 100));
      }
    };
    const onEnd = () => {
      setPlaying(false);
      setProgress(0);
    };
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('ended', onEnd);
    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('ended', onEnd);
    };
  }, []);

  const togglePlay = useCallback(() => {
    if (!activeTrack?.url) return;
    userUnlockedAudioRef.current = true;
    if (!audioRef.current) audioRef.current = new Audio();
    const el = audioRef.current;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      if (el.src !== activeTrack.url) el.src = activeTrack.url;
      el.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  }, [activeTrack?.url, playing]);

  const cycleNextTrack = useCallback(() => {
    if (previews.length <= 1) return;
    userUnlockedAudioRef.current = true;
    setTrackIdx((i) => (i + 1) % previews.length);
  }, [previews.length]);

  const commitSwipe = useCallback(
    (dir: 'left' | 'right') => {
      if (!current || flyDirection) return;
      const card = current;
      setFlyDirection(dir);

      window.setTimeout(() => {
        setFlyDirection(null);
        dragXRef.current = 0;
        setDragX(0);
        setSwipedIds((prev) => {
          const next = new Set(prev);
          next.add(card.id);
          return next;
        });
        setSwipeHistory((prev) => [...prev, { card, dir }]);

        if (dir === 'right') {
          setLikedCards((prev) => [...prev, card]);
          const optimistic: DiscoverSavedItem = {
            id: card.id,
            title: card.title,
            artist: card.artist,
            release_date: card.releaseDate,
            type: card.type,
            cover_url: card.coverUrl,
            deezer_url: card.deezerUrl,
            spotify_url: card.spotifySearchUrl,
            youtube_music_url: card.youtubeMusicSearchUrl,
            genre: card.genre,
            reason: card.reason,
            saved_at: new Date().toISOString(),
          };
          setSavedItems((prev) => (prev.some((s) => s.id === card.id) ? prev : [optimistic, ...prev]));
          api.saveDiscoverAlbum(card).catch(() => loadSaved());
        } else {
          setPassedCount((c) => c + 1);
          api.passDiscoverAlbum(card.id).catch(() => {});
        }
      }, 220);
    },
    [current, flyDirection, loadSaved],
  );

  function handleUndoSwipe() {
    if (swipeHistory.length === 0 || flyDirection) return;
    const last = swipeHistory[swipeHistory.length - 1];
    setSwipeHistory((prev) => prev.slice(0, -1));
    setSwipedIds((prev) => {
      const next = new Set(prev);
      next.delete(last.card.id);
      return next;
    });
    if (last.dir === 'right') {
      setLikedCards((prev) => prev.filter((c) => c.id !== last.card.id));
    } else {
      setPassedCount((c) => Math.max(0, c - 1));
    }
    dragXRef.current = 0;
    setDragX(0);
  }

  function toggleNewOnly() {
    setNewOnly((v) => !v);
    setFlyDirection(null);
    dragXRef.current = 0;
    setDragX(0);
  }

  // Desktop keyboard shortcuts (ArrowLeft = Pass, ArrowRight = Like, ArrowUp = Next track, Space = Play/Pause)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        commitSwipe('left');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        commitSwipe('right');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        cycleNextTrack();
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commitSwipe, cycleNextTrack, togglePlay]);

  async function handleTrackArtist(name: string) {
    setTrackedArtists((prev) => new Set([...prev, name]));
    try {
      const res = await api.trackDiscoveredArtist(name);
      onNotify(`Added ${res.name || name} to your watchlist!`);
      onDataChanged();
    } catch {
      onNotify(`Could not find ${name} on MusicBrainz`);
    }
  }

  async function handleRemoveSaved(id: string) {
    setSavedItems((prev) => prev.filter((item) => item.id !== id));
    await api.removeDiscoverSaved(id);
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button, a, input, label')) return;
    didDragRef.current = false;
    isDraggingRef.current = true;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startTimeRef.current = performance.now();
    dragXRef.current = 0;
    pointerIdRef.current = e.pointerId;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!isDraggingRef.current) return;
    if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) didDragRef.current = true;
    dragXRef.current = dx;
    setDragX(dx);
  }

  function finishDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!isDraggingRef.current) return;
    if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return;
    isDraggingRef.current = false;
    pointerIdRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const dx = dragXRef.current;
    const elapsed = Math.max(1, performance.now() - startTimeRef.current);
    const velocity = Math.abs(dx) / elapsed;
    if (dx > 75 || (dx > 35 && velocity > 0.35)) commitSwipe('right');
    else if (dx < -75 || (dx < -35 && velocity > 0.35)) commitSwipe('left');
    else {
      dragXRef.current = 0;
      setDragX(0);
    }
  }

  const dragProgress = flyDirection ? 1 : Math.min(1, Math.abs(dragX) / 160);
  const cardTransform =
    flyDirection === 'right'
      ? 'translate3d(125%, -18px, 0) rotate(15deg)'
      : flyDirection === 'left'
        ? 'translate3d(-125%, -18px, 0) rotate(-15deg)'
        : `translate3d(${dragX}px, ${Math.abs(dragX) * -0.04}px, 0) rotate(${dragX * 0.045}deg)`;

  const nextCardTransform = `translate3d(0, ${(1 - dragProgress) * 14}px, 0) scale(${0.93 + dragProgress * 0.07})`;
  const nextCardOpacity = 0.45 + dragProgress * 0.55;

  const likeOpacity = flyDirection === 'right' ? 1 : Math.min(1, Math.max(0, (dragX - 24) / 80));
  const passOpacity = flyDirection === 'left' ? 1 : Math.min(1, Math.max(0, (-dragX - 24) / 80));

  const dragBorderColor =
    flyDirection === 'right' || dragX > 36
      ? 'color-mix(in srgb, var(--brand) 65%, transparent)'
      : flyDirection === 'left' || dragX < -36
        ? 'color-mix(in srgb, var(--dislike) 65%, transparent)'
        : 'var(--border-strong)';

  const currentImgLoaded = current ? imgLoadedId === current.id : false;
  const currentImgError = current ? imgErrorId === current.id : false;

  return (
    <div className="max-w-[440px] mx-auto space-y-3 sm:space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text)] leading-none">
            Discover
          </h1>
          <p className="hidden sm:block text-xs text-[var(--text-muted)] mt-1.5">
            Swipe right to save, left to skip · ←/→ keys on desktop
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {mode === 'queue' && (
            <button
              type="button"
              onClick={toggleNewOnly}
              aria-pressed={newOnly}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                newOnly
                  ? 'bg-[var(--brand-soft)] border-[var(--brand)]/60 text-[var(--brand)] font-bold'
                  : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              New only
            </button>
          )}
          <div className="inline-flex p-1 rounded-full bg-[var(--surface)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setMode('queue')}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                mode === 'queue'
                  ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-bold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Queue{activeQueue.length > 0 ? ` (${activeQueue.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setMode('saved')}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                mode === 'saved'
                  ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-bold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Saved ({savedItems.length})
            </button>
          </div>
        </div>
      </header>

      {mode === 'saved' ? (
        savedItems.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-12 text-center space-y-2 card-elevated">
            <Heart className="w-7 h-7 text-[var(--text-muted)] mx-auto opacity-50" />
            <p className="text-sm font-semibold text-[var(--text)]">No saved albums yet</p>
            <p className="text-xs text-[var(--text-muted)]">
              Swipe right on albums in your Discovery Queue to save them here for later.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {savedItems.map((item) => {
              const isTracked = trackedArtists.has(item.artist);
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] p-3.5 flex items-center gap-3.5 card-elevated transition-colors"
                >
                  {item.cover_url ? (
                    <img
                      src={item.cover_url}
                      alt=""
                      className="w-14 h-14 rounded-xl object-cover ring-1 ring-white/10 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-[var(--bg)] border border-[var(--border)] shrink-0" />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--brand)]">
                        {item.type}
                      </span>
                      {item.genre && item.genre !== 'Other' && (
                        <span className="text-[10px] text-[var(--text-muted)]">· {item.genre}</span>
                      )}
                      {item.reason && (
                        <span className="text-[10px] text-[var(--text-muted)] truncate">· {item.reason}</span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-[var(--text)] truncate mt-0.5">{item.title}</p>
                    <p className="text-xs text-[var(--text-muted)] truncate">{item.artist}</p>

                    <div className="flex flex-wrap items-center gap-2.5 mt-2 text-[11px]">
                      {item.spotify_url && (
                        <a
                          href={item.spotify_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#4ade80] font-semibold hover:underline"
                        >
                          Spotify
                        </a>
                      )}
                      {item.youtube_music_url && (
                        <a
                          href={item.youtube_music_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
                        >
                          YT Music
                        </a>
                      )}
                      {item.deezer_url && (
                        <a
                          href={item.deezer_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
                        >
                          Deezer
                        </a>
                      )}
                      {!isTracked && (
                        <button
                          type="button"
                          onClick={() => handleTrackArtist(item.artist)}
                          className="inline-flex items-center gap-1 text-[var(--brand)] font-bold hover:underline cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Track artist
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveSaved(item.id)}
                    aria-label={`Remove ${item.title} from saved`}
                    className="p-2 rounded-full text-[var(--text-muted)] hover:text-[var(--dislike)] hover:bg-white/5 transition cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )
      ) : loading ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-14 text-center space-y-3 card-elevated">
          <Compass className="w-8 h-8 text-[var(--brand)] mx-auto animate-spin" />
          <p className="text-sm font-semibold text-[var(--text)]">Building your Discovery Queue…</p>
          <p className="text-xs text-[var(--text-muted)]">
            Mixing unrated watchlist drops with similar bands &amp; 30-second previews
          </p>
        </div>
      ) : !current ? (
        newOnly && remainingQueue.length > 0 && activeQueue.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center space-y-3 card-elevated">
            <Sparkles className="w-7 h-7 text-[var(--brand)] mx-auto opacity-80" />
            <h2 className="font-display text-xl font-extrabold text-[var(--text)]">No new releases in this queue</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Nothing remaining in the current batch was released within the last 90 days.
            </p>
            <button
              type="button"
              onClick={toggleNewOnly}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold cursor-pointer"
            >
              Show all remaining ({remainingQueue.length})
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 space-y-6 card-elevated text-center">
            <div className="w-12 h-12 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand)]/25 flex items-center justify-center text-[var(--brand)] mx-auto">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-extrabold text-[var(--text)]">Queue Complete</h2>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Liked <span className="font-mono-num text-[var(--brand)] font-bold">{likedCards.length}</span> · Passed{' '}
                <span className="font-mono-num text-[var(--text)] font-bold">{passedCount}</span>
              </p>
            </div>

            {likedCards.length > 0 && (
              <div className="space-y-2 text-left">
                <p className="text-xs font-semibold text-[var(--text-muted)]">Added to your Saved list:</p>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {likedCards.map((c) => {
                    const isTracked = c.isTrackedArtist || trackedArtists.has(c.artist);
                    return (
                      <div
                        key={c.id}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)]"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {c.coverUrl && (
                            <img src={c.coverUrl} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[var(--text)] truncate">{c.title}</p>
                            <p className="text-[11px] text-[var(--text-muted)] truncate">{c.artist}</p>
                          </div>
                        </div>
                        {!isTracked ? (
                          <button
                            type="button"
                            onClick={() => handleTrackArtist(c.artist)}
                            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-xs font-bold cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            Track
                          </button>
                        ) : (
                          <span className="shrink-0 inline-flex items-center gap-1 text-[11px] text-[var(--feature)] font-semibold">
                            <Check className="w-3 h-3" />
                            Tracked
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={loadQueue}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] text-sm font-bold hover:opacity-90 transition cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Start Another Queue
            </button>
          </div>
        )
      ) : (
        /* Active Swipe Deck — Full square album artwork with smooth spring animations */
        <div className="space-y-4">
          <div className="relative select-none touch-none">
            {/* Next Card Preview Underneath (interpolates smoothly into place during drag) */}
            {nextCard && (
              <div
                key={nextCard.id}
                style={{
                  transform: nextCardTransform,
                  opacity: nextCardOpacity,
                  transition: isDragging
                    ? 'none'
                    : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out',
                }}
                className="absolute inset-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] pointer-events-none overflow-hidden flex flex-col will-change-transform"
              >
                <div className="relative aspect-square w-full max-h-[380px] sm:max-h-[420px] bg-[var(--bg)] overflow-hidden shrink-0">
                  {nextCard.coverUrl && (
                    <img
                      key={nextCard.id}
                      src={nextCard.coverUrl}
                      alt=""
                      draggable={false}
                      className="w-full h-full object-cover"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[var(--surface)]/80 via-transparent to-transparent" />
                </div>
                <div className="p-3.5 sm:p-4">
                  <p className="font-display text-lg font-extrabold text-[var(--text)] truncate">{nextCard.title}</p>
                  <p className="text-xs text-[var(--text-muted)] truncate">{nextCard.artist}</p>
                </div>
              </div>
            )}

            {/* Top Interactive Card (keyed by id so old <img> never persists between artists) */}
            <div
              key={current.id}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
              onDragStart={(e) => e.preventDefault()}
              style={{
                transform: cardTransform,
                opacity: flyDirection ? 0 : 1,
                borderColor: dragBorderColor,
                transition: isDragging
                  ? 'none'
                  : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out, border-color 180ms ease',
              }}
              className="relative rounded-2xl border bg-[var(--surface)] overflow-hidden card-elevated flex flex-col cursor-grab active:cursor-grabbing touch-none will-change-transform"
            >
              {/* Swipe Stamps */}
              {likeOpacity > 0 && (
                <div
                  style={{ opacity: likeOpacity }}
                  className="absolute top-4 left-4 z-20 px-3.5 py-1 rounded-xl border-2 border-[var(--brand)] bg-black/75 text-[var(--brand)] font-display font-extrabold text-lg tracking-wider -rotate-12 pointer-events-none"
                >
                  SAVE
                </div>
              )}
              {passOpacity > 0 && (
                <div
                  style={{ opacity: passOpacity }}
                  className="absolute top-4 right-4 z-20 px-3.5 py-1 rounded-xl border-2 border-[var(--dislike)] bg-black/75 text-[var(--dislike)] font-display font-extrabold text-lg tracking-wider rotate-12 pointer-events-none"
                >
                  PASS
                </div>
              )}

              {/* Full Square Album Artwork — tap to cycle to next track preview */}
              <div
                onClick={() => {
                  if (!didDragRef.current) cycleNextTrack();
                }}
                title={previews.length > 1 ? 'Tap artwork (or press ↑) for another track' : undefined}
                className={`relative aspect-square w-full max-h-[380px] sm:max-h-[420px] bg-[var(--surface-raised)] overflow-hidden shrink-0 ${
                  previews.length > 1 ? 'cursor-pointer' : ''
                }`}
              >
                {/* Instant Initials Fallback while new cover loads */}
                <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[var(--surface-raised)] to-[var(--bg)]">
                  <span className="font-display text-5xl font-extrabold text-[var(--text-muted)]/35 tracking-wide">
                    {current.artist.slice(0, 2).toUpperCase()}
                  </span>
                </div>

                {current.coverUrl && !currentImgError && (
                  <img
                    key={current.coverUrl}
                    src={current.coverUrl}
                    alt=""
                    draggable={false}
                    onLoad={() => setImgLoadedId(current.id)}
                    onError={() => setImgErrorId(current.id)}
                    className={`relative z-10 w-full h-full object-cover transition-opacity duration-200 ${
                      currentImgLoaded ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                )}

                <div className="absolute inset-0 z-10 bg-gradient-to-t from-black/55 via-transparent to-black/30 pointer-events-none" />

                {/* Reason + Genre pills */}
                <div className="absolute top-3 inset-x-3 z-10 flex items-center justify-between gap-2 pointer-events-none">
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-black/65 border border-white/15 backdrop-blur-md text-white truncate">
                    {current.reason}
                  </span>
                  {current.genre && current.genre !== 'Other' && (
                    <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[var(--brand-soft)] border border-[var(--brand)]/35 backdrop-blur-md text-[var(--brand)] shrink-0">
                      {current.genre}
                    </span>
                  )}
                </div>
              </div>

              {/* Card Body */}
              <div className="p-3.5 sm:p-4 space-y-3">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      {current.type} {current.releaseDate ? `· ${formatDate(current.releaseDate)}` : ''}
                    </span>
                    {!current.isTrackedArtist && !trackedArtists.has(current.artist) ? (
                      <button
                        type="button"
                        onClick={() => handleTrackArtist(current.artist)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] hover:opacity-85 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        Track artist
                      </button>
                    ) : !current.isTrackedArtist ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--feature)]">
                        <Check className="w-3 h-3" />
                        Tracked
                      </span>
                    ) : null}
                  </div>
                  <h2 className="font-display text-xl font-extrabold text-[var(--text)] truncate mt-0.5 leading-snug">
                    {current.title}
                  </h2>
                  <p className="text-sm text-[var(--text-muted)] truncate">{current.artist}</p>
                </div>

                {/* 30-Second Preview Player */}
                <div className="rounded-xl bg-[var(--bg)] border border-[var(--border)] p-2.5">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={!activeTrack?.url}
                      onClick={togglePlay}
                      aria-label={playing ? 'Pause 30s preview' : 'Play 30s preview'}
                      className="w-9 h-9 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] flex items-center justify-center shrink-0 cursor-pointer hover:scale-105 active:scale-95 transition disabled:opacity-40"
                    >
                      {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[var(--text)] truncate flex items-center gap-1.5">
                          {playing && <Volume2 className="w-3.5 h-3.5 text-[var(--brand)] shrink-0 animate-pulse" />}
                          {activeTrack?.title || 'No preview available'}
                        </p>
                        {previews.length > 1 && (
                          <span className="font-mono-num text-[10px] text-[var(--text-muted)] shrink-0">
                            {(trackIdx % previews.length) + 1}/{previews.length}
                          </span>
                        )}
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--surface-raised)] overflow-hidden mt-1.5">
                        <div
                          className="h-full bg-[var(--brand)] transition-[width] duration-150"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    </div>
                    {previews.length > 1 && (
                      <button
                        type="button"
                        onClick={cycleNextTrack}
                        title="Next track preview (↑)"
                        aria-label="Next track preview"
                        className="p-2 rounded-full text-[var(--text-muted)] hover:text-[var(--brand)] hover:bg-[var(--surface)] transition cursor-pointer shrink-0"
                      >
                        <SkipForward className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick streaming links */}
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <div className="flex items-center gap-3">
                    <a
                      href={current.spotifySearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#4ade80] font-semibold hover:underline"
                    >
                      Spotify <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={current.youtubeMusicSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:text-[var(--text)] hover:underline"
                    >
                      YT Music <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPlayNext}
                      onChange={(e) => setAutoPlayNext(e.target.checked)}
                      className="accent-[var(--brand)] rounded"
                    />
                    Auto-play
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Tactile Action Buttons */}
          <div className="flex items-center justify-center gap-5 pt-1">
            <button
              type="button"
              onClick={() => commitSwipe('left')}
              aria-label="Pass (Left Arrow)"
              className="w-13 h-13 sm:w-14 sm:h-14 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--dislike)] hover:bg-[var(--dislike)]/10 hover:text-[var(--dislike)] hover:scale-105 text-[var(--text-muted)] flex items-center justify-center transition-all active:scale-90 cursor-pointer card-elevated"
            >
              <X className="w-6 h-6" />
            </button>

            <button
              type="button"
              onClick={handleUndoSwipe}
              disabled={swipeHistory.length === 0}
              aria-label="Undo last swipe"
              className="w-10 h-10 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--border-strong)] hover:scale-105 flex items-center justify-center transition-all disabled:opacity-30 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => commitSwipe('right')}
              aria-label="Save (Right Arrow)"
              className="w-13 h-13 sm:w-14 sm:h-14 rounded-full border border-[var(--brand)]/40 bg-[var(--brand-soft)] hover:bg-[var(--brand)] hover:text-[var(--brand-ink)] hover:scale-105 text-[var(--brand)] flex items-center justify-center transition-all active:scale-90 cursor-pointer card-elevated"
            >
              <Heart className="w-6 h-6" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
