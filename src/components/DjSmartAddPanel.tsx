import { useState } from 'react';
import { Search, Check, Plus, Sparkles, Radio, Disc3, X } from 'lucide-react';
import { api } from '../api';
import type { DjChannelFilterMode, SmartAddPreview } from '../types';

interface DjSmartAddPanelProps {
  taxonomy: Record<string, string[]>;
  onCommitted: () => void;
  onNotify: (msg: string) => void;
}

export function DjSmartAddPanel({ taxonomy, onCommitted, onNotify }: DjSmartAddPanelProps) {
  const [input, setInput] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [preview, setPreview] = useState<SmartAddPreview | null>(null);
  const [selectedDjIds, setSelectedDjIds] = useState<Set<string>>(new Set());
  const [djNamesMap, setDjNamesMap] = useState<Record<string, string>>({});
  const [djAliasesMap, setDjAliasesMap] = useState<Record<string, string>>({});
  const [djGenresMap, setDjGenresMap] = useState<Record<string, string[]>>({});
  const [followChannel, setFollowChannel] = useState(true);
  const [channelFilterMode, setChannelFilterMode] = useState<DjChannelFilterMode>('tracked_djs');
  const [channelAllowedGenres, setChannelAllowedGenres] = useState<string[]>([]);
  const [saveVideo, setSaveVideo] = useState(true);
  const [committing, setCommitting] = useState(false);

  const parentGenres = Object.keys(taxonomy);

  async function handleInspect() {
    const q = input.trim();
    if (!q) return;
    setInspecting(true);
    try {
      const res = await api.inspectDjInput(q);
      setPreview(res);

      const nextSelected = new Set<string>();
      const nextNames: Record<string, string> = {};
      const nextAliases: Record<string, string> = {};
      const nextGenres: Record<string, string[]> = {};
      for (const dj of res.suggestedDjs) {
        if (res.kind === 'search') {
          if (res.suggestedDjs.length > 0 && dj.id === res.suggestedDjs[0].id && !dj.alreadyTracked) {
            nextSelected.add(dj.id);
          }
        } else if (res.kind === 'channel' && res.suggestedChannel && res.defaultAsChannel !== false) {
          // Leave DJs discovered from festival/curator channels unchecked by default so user opts in cleanly
        } else if (!dj.alreadyTracked) {
          nextSelected.add(dj.id);
        }
        nextNames[dj.id] = dj.name;
        nextAliases[dj.id] = '';
        nextGenres[dj.id] = [...dj.defaultGenres];
      }
      setSelectedDjIds(nextSelected);
      setDjNamesMap(nextNames);
      setDjAliasesMap(nextAliases);
      setDjGenresMap(nextGenres);

      if (res.suggestedChannel) {
        setFollowChannel((res.defaultAsChannel ?? true) && !res.suggestedChannel.alreadyTracked);
        setChannelFilterMode(res.suggestedChannel.filterMode);
        setChannelAllowedGenres(res.suggestedChannel.allowedGenres || []);
      } else {
        setFollowChannel(false);
      }
      const isShortClip =
        res.video?.durationSeconds != null && res.video.durationSeconds < 1200;
      setSaveVideo(Boolean(res.video) && !isShortClip);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not inspect input');
    } finally {
      setInspecting(false);
    }
  }

  function toggleDj(id: string) {
    setSelectedDjIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleDjGenre(djId: string, genre: string) {
    setDjGenresMap((prev) => {
      const list = prev[djId] || [];
      const exists = list.includes(genre);
      return {
        ...prev,
        [djId]: exists ? list.filter((g) => g !== genre) : [...list, genre],
      };
    });
  }

  function toggleAllowedGenre(genre: string) {
    setChannelAllowedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre],
    );
  }

  async function handleCommit() {
    if (!preview) return;
    setCommitting(true);
    try {
      const djsToAdd = preview.suggestedDjs
        .filter((d) => selectedDjIds.has(d.id))
        .map((d) => {
          const editedName = (djNamesMap[d.id] ?? d.name).trim() || d.name;
          const nextId =
            editedName === d.name
              ? d.id
              : editedName
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-+|-+$/g, '') || d.id;
          return {
            id: nextId,
            name: editedName,
            aliases: (djAliasesMap[d.id] || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            mbid: editedName === d.name ? d.mbid : null,
            youtubeChannelId: d.youtubeChannelId,
            youtubeChannelName: d.youtubeChannelName,
            defaultGenres: djGenresMap[d.id] || d.defaultGenres,
          };
        });

      const channelToAdd =
        followChannel && preview.suggestedChannel
          ? {
              channelId: preview.suggestedChannel.channelId,
              name: preview.suggestedChannel.name,
              handle: preview.suggestedChannel.handle,
              kind: preview.suggestedChannel.kind,
              festivalBrand: preview.suggestedChannel.festivalBrand,
              filterMode: channelFilterMode,
              allowedGenres: channelFilterMode === 'tracked_or_genres' ? channelAllowedGenres : [],
            }
          : null;

      const res = await api.commitDjSmartAdd({
        djs: djsToAdd,
        channel: channelToAdd,
        saveVideo: saveVideo && preview.video ? preview.video : null,
      });

      onNotify(
        `Saved ${res.addedDjs} DJ${res.addedDjs === 1 ? '' : 's'}${res.addedChannel ? ' + channel' : ''}${
          res.found > 0 ? ` (${res.found} set${res.found === 1 ? '' : 's'} synced)` : ''
        }`,
      );
      setPreview(null);
      setInput('');
      onCommitted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save selection');
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleInspect()}
            placeholder="Paste YouTube set, festival channel, @handle, playlist URL, or DJ name…"
            className="w-full h-10 pl-9 pr-3 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand)]"
          />
        </div>
        <button
          type="button"
          onClick={handleInspect}
          disabled={inspecting || !input.trim()}
          className="h-10 px-4 rounded-xl bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {inspecting ? 'Inspecting…' : 'Smart Add'}
        </button>
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        Tip: Paste a single set (even a B2B or Tomorrowland link) and DropSignal will detect the DJ(s), festival channel,
        and genres so you can pick what to follow in one click.
      </p>

      {preview && (
        <div className="rounded-xl border border-[var(--brand)]/40 bg-[var(--bg)]/80 p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--brand)]">
                {preview.kind === 'video'
                  ? 'YouTube Set Detected'
                  : preview.kind === 'channel'
                    ? 'YouTube Channel Detected'
                    : preview.kind === 'playlist'
                      ? 'Playlist Detected'
                      : 'DJ Search Results'}
              </p>
              {preview.video && (
                <p className="text-sm font-bold text-[var(--text)] mt-0.5">{preview.video.title}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
              aria-label="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {preview.video && (
            <div className="flex flex-col sm:flex-row gap-3 p-3 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
              <img
                src={preview.video.thumbnailUrl}
                alt=""
                className="w-full sm:w-40 aspect-video rounded-md object-cover shrink-0"
              />
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {preview.video.isB2b && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">B2B</span>
                  )}
                  {preview.video.festival && (
                    <span className="px-2 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand)] font-semibold">
                      {preview.video.eventTitle || preview.video.festival}
                    </span>
                  )}
                  {preview.video.genres.map((g) => (
                    <span key={g} className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-semibold">
                      {g}
                    </span>
                  ))}
                  <span className="text-[var(--text-muted)]">
                    Genre source: {preview.video.genreSource.replace('_', ' ')}
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-[var(--text)] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={saveVideo}
                    onChange={(e) => setSaveVideo(e.target.checked)}
                    className="accent-[var(--brand)]"
                  />
                  Save this set to my DJ Sets feed now
                </label>
                {preview.video.durationSeconds != null && preview.video.durationSeconds < 1200 && (
                  <p className="text-[11px] font-medium text-amber-300">
                    Shorter than 20 min ({Math.round(preview.video.durationSeconds / 60)}m) — looks like a clip, not a full set.
                  </p>
                )}
              </div>
            </div>
          )}

          {preview.suggestedDjs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text)] inline-flex items-center gap-1.5">
                  <Disc3 className="w-3.5 h-3.5 text-[var(--brand)]" />
                  DJs to follow ({selectedDjIds.size}/{preview.suggestedDjs.length})
                </span>
                {preview.suggestedDjs.length > 1 && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedDjIds(new Set(preview.suggestedDjs.map((d) => d.id)))}
                      className="text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedDjIds(new Set())}
                      className="text-[var(--text-muted)] hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {preview.suggestedDjs.map((dj) => {
                  const checked = selectedDjIds.has(dj.id);
                  const currentGenres = djGenresMap[dj.id] || [];
                  return (
                    <div
                      key={dj.id}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 space-y-2"
                    >
                      <label className="flex items-center justify-between gap-2 cursor-pointer">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDj(dj.id)}
                            className="accent-[var(--brand)]"
                          />
                          <span className="text-sm font-semibold text-[var(--text)] truncate">{dj.name}</span>
                          {dj.disambiguation && (
                            <span className="text-[11px] text-[var(--text-muted)] truncate">
                              ({dj.disambiguation})
                            </span>
                          )}
                        </div>
                        {dj.alreadyTracked && (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand)]">
                            Tracked
                          </span>
                        )}
                      </label>

                      {checked && (
                        <div className="space-y-2 pl-6">
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={djNamesMap[dj.id] ?? dj.name}
                              onChange={(e) =>
                                setDjNamesMap((prev) => ({ ...prev, [dj.id]: e.target.value }))
                              }
                              aria-label="DJ name"
                              placeholder="DJ name"
                              className="w-full sm:w-56 h-8 px-2.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-xs font-medium text-[var(--text)] focus:outline-none focus:border-[var(--brand)]"
                            />
                            <input
                              type="text"
                              value={djAliasesMap[dj.id] ?? ''}
                              onChange={(e) =>
                                setDjAliasesMap((prev) => ({ ...prev, [dj.id]: e.target.value }))
                              }
                              aria-label="Aliases"
                              placeholder="Aliases (optional, comma-separated)"
                              className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)] focus:outline-none focus:border-[var(--brand)]"
                            />
                          </div>
                          <div className="flex flex-wrap gap-1">
                          {parentGenres.map((pg) => {
                            const active = currentGenres.includes(pg);
                            return (
                              <button
                                key={pg}
                                type="button"
                                onClick={() => toggleDjGenre(dj.id, pg)}
                                className={`text-[10px] px-2 py-0.5 rounded-full border transition cursor-pointer ${
                                  active
                                    ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)] font-semibold'
                                    : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                                }`}
                              >
                                {pg}
                              </button>
                            );
                          })}
                          {currentGenres
                            .filter((g) => !parentGenres.includes(g))
                            .map((sub) => (
                              <button
                                key={sub}
                                type="button"
                                onClick={() => toggleDjGenre(dj.id, sub)}
                                className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 font-semibold cursor-pointer"
                              >
                                {sub} ×
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {preview.suggestedChannel && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={followChannel}
                    onChange={(e) => setFollowChannel(e.target.checked)}
                    className="accent-[var(--brand)]"
                  />
                  <Radio className="w-3.5 h-3.5 text-[var(--brand)]" />
                  <span className="text-sm font-semibold text-[var(--text)]">
                    Follow {preview.suggestedChannel.kind} channel: {preview.suggestedChannel.name}
                  </span>
                </div>
                {preview.suggestedChannel.alreadyTracked && (
                  <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand)]">
                    Tracked
                  </span>
                )}
              </label>

              {followChannel && (
                <div className="pl-6 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-[var(--text-muted)]">Show sets from:</span>
                    <select
                      value={channelFilterMode}
                      onChange={(e) => setChannelFilterMode(e.target.value as DjChannelFilterMode)}
                      className="h-8 px-2.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]"
                    >
                      <option value="tracked_djs">My tracked DJs only</option>
                      <option value="tracked_or_genres">My DJs + selected genres</option>
                      <option value="all">All full sets</option>
                    </select>
                  </div>

                  {channelFilterMode === 'tracked_or_genres' && (
                    <div className="flex flex-wrap gap-1.5">
                      {parentGenres.map((pg) => {
                        const active = channelAllowedGenres.includes(pg);
                        return (
                          <button
                            key={pg}
                            type="button"
                            onClick={() => toggleAllowedGenre(pg)}
                            className={`text-[11px] px-2.5 py-1 rounded-full border cursor-pointer transition ${
                              active
                                ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)] font-semibold'
                                : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                            }`}
                          >
                            {active && <Check className="w-3 h-3 inline mr-1" />}
                            {pg}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCommit}
              disabled={committing || (selectedDjIds.size === 0 && !followChannel && !(saveVideo && preview.video))}
              className="px-4 py-2 rounded-xl bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {committing ? 'Saving…' : 'Follow Selected'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
