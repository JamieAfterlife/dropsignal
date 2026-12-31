import { useCallback, useEffect, useState } from 'react';
import { Headphones, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { DjChannelFilterMode, DjSetsPayload } from '../types';
import { DjSmartAddPanel } from './DjSmartAddPanel';

interface DjSetsManageSectionProps {
  isAdmin?: boolean;
  onNotify: (msg: string) => void;
}

export function DjSetsManageSection({ isAdmin = true, onNotify }: DjSetsManageSectionProps) {
  const [data, setData] = useState<DjSetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [djFilter, setDjFilter] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [loadingStarters, setLoadingStarters] = useState(false);
  const [editingDjId, setEditingDjId] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  const [backfillingDjId, setBackfillingDjId] = useState<string | null>(null);
  const [backfillingChannelId, setBackfillingChannelId] = useState<string | null>(null);
  const [scanningAllLabel, setScanningAllLabel] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await api.getDjSets();
      setData(payload);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load DJ settings');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleToggleDj(id: string, active: boolean) {
    await api.updateDjArtist(id, { active });
    setData((prev) =>
      prev ? { ...prev, djs: prev.djs.map((d) => (d.id === id ? { ...d, active } : d)) } : prev,
    );
  }

  async function handleDeleteDj(id: string, name: string) {
    await api.deleteDjArtist(id);
    setData((prev) => (prev ? { ...prev, djs: prev.djs.filter((d) => d.id !== id) } : prev));
    onNotify(`Removed DJ "${name}"`);
  }

  async function handleToggleDjGenre(djId: string, currentGenres: string[], genre: string) {
    const next = currentGenres.includes(genre)
      ? currentGenres.filter((g) => g !== genre)
      : [...currentGenres, genre];
    await api.updateDjArtist(djId, { defaultGenres: next });
    setData((prev) =>
      prev ? { ...prev, djs: prev.djs.map((d) => (d.id === djId ? { ...d, defaultGenres: next } : d)) } : prev,
    );
  }

  async function handleSaveAliases(djId: string) {
    const aliases = aliasDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await api.updateDjArtist(djId, { aliases });
    setData((prev) =>
      prev ? { ...prev, djs: prev.djs.map((d) => (d.id === djId ? { ...d, aliases } : d)) } : prev,
    );
    onNotify('Saved aliases & reclassified sets');
  }

  async function handleBackfillDj(djId: string, djName: string) {
    setBackfillingDjId(djId);
    try {
      const res = await api.backfillDjArtist(djId);
      onNotify(
        `Searched older sets for ${djName} — found ${res.found} new set${res.found === 1 ? '' : 's'}`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backfill failed');
    } finally {
      setBackfillingDjId(null);
    }
  }

  async function handleLoadStarters() {
    setLoadingStarters(true);
    try {
      const res = await api.loadStarterDjChannels();
      await load();
      onNotify(`Added/enabled ${res.added} starter festival & curator channels`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load starter channels');
    } finally {
      setLoadingStarters(false);
    }
  }

  async function handleUpdateChannel(
    channelId: string,
    patch: { enabled?: boolean; filterMode?: DjChannelFilterMode; allowedGenres?: string[] },
  ) {
    await api.updateDjChannel(channelId, patch);
    setData((prev) =>
      prev
        ? {
            ...prev,
            channels: prev.channels.map((ch) => (ch.channelId === channelId ? { ...ch, ...patch } : ch)),
          }
        : prev,
    );
  }

  async function handleBackfillChannel(channelId: string, name: string) {
    setBackfillingChannelId(channelId);
    try {
      const res = await api.backfillDjChannel(channelId);
      onNotify(
        `Scanned ${res.scanned} recent uploads on ${name} — found ${res.found} new set${res.found === 1 ? '' : 's'}`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Channel scan failed');
    } finally {
      setBackfillingChannelId(null);
    }
  }

  async function handleBackfillAllChannels() {
    if (!data || scanningAllLabel) return;
    const enabled = data.channels.filter((c) => c.enabled);
    if (enabled.length === 0) return;
    let totalFound = 0;
    let totalScanned = 0;
    try {
      for (let i = 0; i < enabled.length; i++) {
        const ch = enabled[i];
        setScanningAllLabel(`Scanning ${i + 1}/${enabled.length}: ${ch.name}…`);
        const res = await api.backfillDjChannel(ch.channelId).catch(() => ({ found: 0, scanned: 0 }));
        totalFound += res.found;
        totalScanned += res.scanned;
      }
      onNotify(
        `Scanned ${totalScanned} uploads across ${enabled.length} festival/curator channel${
          enabled.length === 1 ? '' : 's'
        } — found ${totalFound} new set${totalFound === 1 ? '' : 's'}`,
      );
    } finally {
      setScanningAllLabel(null);
    }
  }

  async function handleDeleteChannel(channelId: string, name: string) {
    await api.deleteDjChannel(channelId);
    setData((prev) => (prev ? { ...prev, channels: prev.channels.filter((c) => c.channelId !== channelId) } : prev));
    onNotify(`Removed channel "${name}"`);
  }

  async function handleToggleSearchFallback(enabled: boolean) {
    await api.updateSettings({ dj_sets_youtube_search_fallback: enabled });
    setData((prev) =>
      prev ? { ...prev, settings: { ...prev.settings, searchFallbackEnabled: enabled } } : prev,
    );
    onNotify(enabled ? 'YouTube Search fallback enabled' : 'YouTube Search fallback disabled');
  }

  async function handleMinDurationChange(minDurationMin: number) {
    await api.updateSettings({ dj_sets_min_duration_min: minDurationMin });
    setData((prev) => (prev ? { ...prev, settings: { ...prev.settings, minDurationMin } } : prev));
  }

  async function handleSync(job: 'dj_sets' | 'dj_sets_search') {
    setSyncing(true);
    try {
      const res = await api.triggerSync(job);
      await load();
      onNotify(
        job === 'dj_sets_search'
          ? `Search fallback finished — ${res.found} new set${res.found === 1 ? '' : 's'} found`
          : `DJ Sets synced — ${res.found} new set${res.found === 1 ? '' : 's'} found`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }

  if (loading || !data) {
    return <div className="text-xs text-[var(--text-muted)] py-4">Loading DJ roster &amp; festivals…</div>;
  }

  const parentGenres = Object.keys(data.taxonomy);
  const filteredDjs = djFilter.trim()
    ? data.djs.filter((d) => d.name.toLowerCase().includes(djFilter.trim().toLowerCase()))
    : data.djs;

  return (
    <div className="space-y-5 pt-2">
      {/* Smart Add */}
      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--brand)] inline-flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" />
          Smart Add (Video, Festival Channel, @handle, Playlist, or DJ Name)
        </h3>
        <DjSmartAddPanel taxonomy={data.taxonomy} onCommitted={load} onNotify={onNotify} />
      </div>

      {/* Sync Settings */}
      {isAdmin && (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-[var(--text)]">DJ Sets Sync Options</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              RSS-first scanning costs 0 YouTube search quota. Optional search fallback catches sets on random channels
              (~100 quota units/DJ).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSync('dj_sets')}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs font-semibold text-[var(--text)] hover:border-[var(--brand)]/60 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[var(--brand)] ${syncing ? 'animate-spin' : ''}`} />
              Sync RSS Now
            </button>
            {data.settings.searchFallbackEnabled && data.hasYoutubeKey && (
              <button
                type="button"
                onClick={() => handleSync('dj_sets_search')}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs font-semibold text-amber-300 cursor-pointer disabled:opacity-50"
              >
                Run Search Fallback
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={data.settings.searchFallbackEnabled}
              onChange={(e) => handleToggleSearchFallback(e.target.checked)}
              className="accent-[var(--brand)]"
            />
            <span className="text-[var(--text)] font-medium">
              Enable optional YouTube Search fallback
              {!data.hasYoutubeKey && ' (requires YouTube API key)'}
            </span>
          </label>

          <label className="inline-flex items-center gap-2">
            <span className="text-[var(--text-muted)]">Min set length:</span>
            <select
              value={data.settings.minDurationMin}
              onChange={(e) => handleMinDurationChange(Number(e.target.value))}
              className="h-8 px-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)]"
            >
              <option value={15}>15 min</option>
              <option value={20}>20 min</option>
              <option value={30}>30 min</option>
              <option value={45}>45 min</option>
              <option value={60}>60 min</option>
            </select>
          </label>
        </div>
      </div>
      )}

      {/* Festival & Curator Channels */}
      {isAdmin && (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
            Festival &amp; Curator Channels ({data.channels.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {data.hasYoutubeKey && data.channels.some((c) => c.enabled) && (
              <button
                type="button"
                onClick={handleBackfillAllChannels}
                disabled={Boolean(scanningAllLabel)}
                className="px-2.5 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-[11px] font-semibold text-sky-300 cursor-pointer disabled:opacity-60"
              >
                {scanningAllLabel || 'Find All Sets'}
              </button>
            )}
            <button
              type="button"
              onClick={handleLoadStarters}
              disabled={loadingStarters || Boolean(scanningAllLabel)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] hover:border-[var(--brand)]/60 text-[11px] font-semibold text-[var(--text)] cursor-pointer disabled:opacity-50"
            >
              {loadingStarters ? 'Loading starters…' : '+ Load Starter Pack (14 channels)'}
            </button>
          </div>
        </div>

        {data.channels.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            No festival channels added yet. Click &ldquo;Load Starter Pack&rdquo; or paste a link in Smart Add above.
          </p>
        ) : (
          <div className="space-y-2">
            {data.channels.map((ch) => (
              <div
                key={ch.channelId}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ch.enabled}
                      onChange={(e) => handleUpdateChannel(ch.channelId, { enabled: e.target.checked })}
                      className="accent-[var(--brand)]"
                    />
                    <span className="text-sm font-semibold text-[var(--text)]">{ch.name}</span>
                    <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-[var(--surface-raised)] text-[var(--text-muted)]">
                      {ch.kind}
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    {data.hasYoutubeKey && (
                      <button
                        type="button"
                        onClick={() => handleBackfillChannel(ch.channelId, ch.name)}
                        disabled={backfillingChannelId === ch.channelId}
                        className="text-[11px] font-semibold text-sky-300 hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {backfillingChannelId === ch.channelId ? 'Scanning…' : 'Find sets'}
                      </button>
                    )}
                    <select
                      value={ch.filterMode}
                      onChange={(e) =>
                        handleUpdateChannel(ch.channelId, { filterMode: e.target.value as DjChannelFilterMode })
                      }
                      className="h-8 px-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[11px] text-[var(--text)]"
                    >
                      <option value="tracked_djs">My DJs only</option>
                      <option value="tracked_or_genres">My DJs + Selected Genres</option>
                      <option value="all">All full sets</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleDeleteChannel(ch.channelId, ch.name)}
                      className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                      aria-label={`Remove ${ch.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {ch.filterMode === 'tracked_or_genres' && (
                  <div className="flex flex-wrap gap-1.5 pl-6">
                    {parentGenres.map((pg) => {
                      const active = ch.allowedGenres.includes(pg);
                      return (
                        <button
                          key={pg}
                          type="button"
                          onClick={() => {
                            const next = active
                              ? ch.allowedGenres.filter((g) => g !== pg)
                              : [...ch.allowedGenres, pg];
                            handleUpdateChannel(ch.channelId, { allowedGenres: next });
                          }}
                          className={`text-[10px] px-2 py-0.5 rounded-full border cursor-pointer transition ${
                            active
                              ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)] font-semibold'
                              : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                          }`}
                        >
                          {pg}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* Tracked DJs */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text)] inline-flex items-center gap-1.5">
            <Headphones className="w-3.5 h-3.5 text-[var(--brand)]" />
            Tracked DJs ({data.djs.filter((d) => d.active).length} active)
          </h3>
          {data.djs.length > 5 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={djFilter}
                onChange={(e) => setDjFilter(e.target.value)}
                placeholder="Filter DJs…"
                className="h-8 pl-8 pr-2.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
              />
            </div>
          )}
        </div>

        {filteredDjs.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            No DJs tracked yet. This list is separate from your main release tracker.
          </p>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {filteredDjs.map((dj) => {
              const isEditing = editingDjId === dj.id;
              return (
                <div
                  key={dj.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={dj.active}
                        onChange={(e) => handleToggleDj(dj.id, e.target.checked)}
                        className="accent-[var(--brand)]"
                      />
                      <span className="text-sm font-semibold text-[var(--text)]">{dj.name}</span>
                      {dj.aliases.length > 0 && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          aka {dj.aliases.join(', ')}
                        </span>
                      )}
                      {dj.youtubeChannelId && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-raised)] text-[var(--text-muted)]">
                          YT linked
                        </span>
                      )}
                    </label>
                    <div className="flex items-center gap-2">
                      {isAdmin && data.hasYoutubeKey && (
                        <button
                          type="button"
                          onClick={() => handleBackfillDj(dj.id, dj.name)}
                          disabled={backfillingDjId === dj.id}
                          className="text-[11px] font-semibold text-sky-300 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {backfillingDjId === dj.id ? 'Searching…' : 'Find sets'}
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditing) {
                              setEditingDjId(null);
                            } else {
                              setEditingDjId(dj.id);
                              setAliasDraft(dj.aliases.join(', '));
                            }
                          }}
                          className="text-[11px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                        >
                          {isEditing ? 'Done' : 'Edit'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteDj(dj.id, dj.name)}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                        aria-label={`Remove ${dj.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {!isEditing && dj.defaultGenres.length > 0 && (
                    <div className="flex flex-wrap gap-1 pl-6">
                      {dj.defaultGenres.map((g) => (
                        <span
                          key={g}
                          className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-[var(--border)] text-[var(--text-muted)]"
                        >
                          {g}
                        </span>
                      ))}
                    </div>
                  )}

                  {isEditing && (
                    <div className="pl-6 space-y-3 pt-1">
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Aliases / Also known as (comma-separated, used for matching festival sets &amp; concerts):
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={aliasDraft}
                            onChange={(e) => setAliasDraft(e.target.value)}
                            placeholder="e.g. Joanna Kuchta, joanna ☆"
                            className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)] focus:outline-none focus:border-[var(--brand)]"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveAliases(dj.id)}
                            className="h-8 px-3 rounded-lg bg-[var(--surface-raised)] border border-[var(--border)] hover:border-[var(--brand)]/60 text-xs font-semibold text-[var(--text)] cursor-pointer"
                          >
                            Save aliases
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Default fallback genres (used when a set title/description doesn&apos;t specify one):
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {Object.entries(data.taxonomy).flatMap(([parent, subs]) => [
                          parent,
                          ...subs.filter((s) => s !== parent),
                        ]).map((g) => {
                          const active = dj.defaultGenres.includes(g);
                          return (
                            <button
                              key={g}
                              type="button"
                              onClick={() => handleToggleDjGenre(dj.id, dj.defaultGenres, g)}
                              className={`text-[10px] px-2 py-0.5 rounded-full border cursor-pointer transition ${
                                active
                                  ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)] font-semibold'
                                  : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                              }`}
                            >
                              {g}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
