import { useMemo, useState } from 'react';
import { Check, ExternalLink, Link2, Plus, Search, X } from 'lucide-react';
import { api } from '../api';
import type { VideoSourceItem } from '../types';
import { getYoutubeLinkProps } from '../utils/youtubeLinks';

interface VideoSourcesManageSectionProps {
  sources: VideoSourceItem[];
  onUpdateSources: (updater: (prev: VideoSourceItem[]) => VideoSourceItem[]) => void;
  onNotify: (msg: string) => void;
}

export function VideoSourcesManageSection({
  sources,
  onUpdateSources,
  onNotify,
}: VideoSourcesManageSectionProps) {
  const [search, setSearch] = useState('');
  const [pendingSearch, setPendingSearch] = useState('');
  const [pendingLimit, setPendingLimit] = useState(50);
  const [filter, setFilter] = useState<'approved' | 'labels' | 'rejected' | 'all'>('approved');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState('');
  const [newKind, setNewKind] = useState<'artist' | 'label'>('label');
  const [newArtist, setNewArtist] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [adding, setAdding] = useState(false);

  const pendingAll = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    return sources.filter((s) => {
      if (s.status !== 'pending') return false;
      if (!q) return true;
      return `${s.channelName || ''} ${s.handle || ''} ${s.channelId} ${s.artistNames.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [sources, pendingSearch]);
  const pendingTotal = useMemo(() => sources.filter((s) => s.status === 'pending').length, [sources]);
  const pending = useMemo(
    () => (pendingSearch.trim() ? pendingAll : pendingAll.slice(0, pendingLimit)),
    [pendingAll, pendingSearch, pendingLimit],
  );
  const others = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sources.filter((s) => {
      if (s.status === 'pending') return false;
      if (filter === 'approved' && s.status !== 'approved') return false;
      if (filter === 'labels' && s.kind !== 'label') return false;
      if (filter === 'rejected' && s.status !== 'rejected') return false;
      if (!q) return true;
      return `${s.channelName || ''} ${s.handle || ''} ${s.channelId} ${s.artistNames.join(' ')} ${s.kind}`
        .toLowerCase()
        .includes(q);
    });
  }, [sources, search, filter]);

  async function handleReview(channelId: string, action: 'approve' | 'reject') {
    setBusyId(channelId);
    try {
      await api.reviewVideoSource(channelId, action);
      const nextStatus = action === 'approve' ? 'approved' : 'rejected';
      onUpdateSources((prev) =>
        prev.map((s) =>
          s.channelId === channelId
            ? { ...s, status: nextStatus, enabled: action === 'approve' }
            : s,
        ),
      );
      onNotify(action === 'approve' ? 'Channel approved' : 'Channel rejected and uploads removed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update channel');
    } finally {
      setBusyId(null);
    }
  }

  async function handleReplace(source: VideoSourceItem) {
    const artistName = source.artistNames[0] || '';
    if (!artistName || !editUrl.trim()) return;
    setBusyId(source.channelId);
    try {
      const res = await api.setArtistVideoSource({
        artistName,
        urlOrHandle: editUrl.trim(),
        replaceChannelId: source.channelId,
      });
      onUpdateSources((prev) => {
        const updated = prev.map((s) =>
          s.channelId === source.channelId && s.channelId !== res.channelId
            ? { ...s, status: 'rejected' as const, enabled: false }
            : s,
        );
        const exists = updated.some((s) => s.channelId === res.channelId);
        if (exists) {
          return updated.map((s) =>
            s.channelId === res.channelId
              ? {
                  ...s,
                  status: 'approved' as const,
                  enabled: true,
                  kind: 'artist',
                  artistNames: [artistName],
                  channelName: res.channelName || s.channelName,
                }
              : s,
          );
        }
        return [
          {
            channelId: res.channelId,
            handle: editUrl.trim().startsWith('@') ? editUrl.trim() : null,
            kind: 'artist',
            artistNames: [artistName],
            enabled: true,
            discovered: false,
            status: 'approved',
            channelName: res.channelName,
            preview: [],
            lastCheckedAt: null,
          },
          ...updated,
        ];
      });
      onNotify(`Mapped ${artistName} → ${res.channelName || res.channelId}`);
      setEditingId(null);
      setEditUrl('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to map channel');
    } finally {
      setBusyId(null);
    }
  }

  async function handleManualAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!newUrl.trim() || (newKind === 'artist' && !newArtist.trim())) return;
    setAdding(true);
    try {
      const artistName = newKind === 'artist' ? newArtist.trim() : undefined;
      const res = await api.setArtistVideoSource({
        kind: newKind,
        artistName,
        urlOrHandle: newUrl.trim(),
      });
      onUpdateSources((prev) => {
        const exists = prev.some((s) => s.channelId === res.channelId);
        if (exists) {
          return prev.map((s) =>
            s.channelId === res.channelId
              ? {
                  ...s,
                  status: 'approved' as const,
                  enabled: true,
                  kind: newKind,
                  artistNames: artistName ? [artistName] : [],
                  channelName: res.channelName || s.channelName,
                }
              : s,
          );
        }
        return [
          {
            channelId: res.channelId,
            handle: newUrl.trim().startsWith('@') ? newUrl.trim() : null,
            kind: newKind,
            artistNames: artistName ? [artistName] : [],
            enabled: true,
            discovered: false,
            status: 'approved',
            channelName: res.channelName,
            preview: [],
            lastCheckedAt: null,
          },
          ...prev,
        ];
      });
      onNotify(
        newKind === 'label'
          ? `Added label channel: ${res.channelName || res.channelId}`
          : `Mapped ${artistName} → ${res.channelName || res.channelId}`,
      );
      setNewArtist('');
      setNewUrl('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add channel');
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-4 pt-2">
      {/* Pending approvals */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Pending approval ({pendingTotal})
          </h3>
          {pendingTotal > 10 && (
            <div className="relative flex-1 max-w-[240px]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={pendingSearch}
                onChange={(e) => setPendingSearch(e.target.value)}
                placeholder="Filter pending…"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-8 pr-2.5 py-1 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
              />
            </div>
          )}
        </div>
        {pending.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            No newly discovered artist channels waiting for review. Click <strong className="text-[var(--text)]">Sync Discover YT Channels</strong> above to scan for more.
          </p>
        ) : (
          <div className="space-y-2">
            {pending.map((s) => {
              const artistLabel = s.artistNames.join(', ') || 'Unknown artist';
              const isEditing = editingId === s.channelId;
              const isBusy = busyId === s.channelId;
              return (
                <div
                  key={s.channelId}
                  className="rounded-xl border border-[var(--brand)]/30 bg-[var(--surface-raised)] p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text)]">
                        {artistLabel}{' '}
                        <span className="text-[var(--text-muted)] font-normal">→</span>{' '}
                        <a
                          {...getYoutubeLinkProps(`https://www.youtube.com/channel/${s.channelId}`)}
                          className="inline-flex items-center gap-1 text-[var(--brand)] hover:underline"
                        >
                          {s.channelName || s.handle || s.channelId}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      {s.handle && (
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{s.handle}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleReview(s.channelId, 'approve')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--brand)]/15 border border-[var(--brand)]/40 text-[var(--brand)] text-xs font-semibold hover:bg-[var(--brand)]/25 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleReview(s.channelId, 'reject')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] text-[var(--dislike)] text-xs font-semibold hover:border-[var(--dislike)]/50 cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingId(isEditing ? null : s.channelId);
                          setEditUrl('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] text-[var(--text-muted)] text-xs font-semibold hover:text-[var(--text)] cursor-pointer disabled:opacity-50"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        Set URL
                      </button>
                    </div>
                  </div>

                  {s.preview.length > 0 && (
                    <ul className="space-y-0.5 pl-1 border-l-2 border-[var(--border)] text-[11px] text-[var(--text-muted)]">
                      {s.preview.map((p) => (
                        <li key={p.videoId} className="truncate">
                          <a
                            {...getYoutubeLinkProps(`https://www.youtube.com/watch?v=${p.videoId}`)}
                            className="hover:text-[var(--text)] hover:underline"
                          >
                            {p.title}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}

                  {isEditing && (
                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        value={editUrl}
                        onChange={(e) => setEditUrl(e.target.value)}
                        placeholder="https://www.youtube.com/@correcthandle"
                        className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !editUrl.trim()}
                        onClick={() => handleReplace(s)}
                        className="px-3 py-1.5 rounded-lg bg-[var(--brand)] text-[var(--bg)] text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Save
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {!pendingSearch.trim() && pending.length < pendingAll.length && (
              <button
                type="button"
                onClick={() => setPendingLimit((n) => n + 50)}
                className="w-full py-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)] text-xs font-semibold text-[var(--text)] cursor-pointer"
              >
                Show more ({pending.length} of {pendingAll.length})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Manual add / map */}
      <form onSubmit={handleManualAdd} className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
        <select
          value={newKind}
          onChange={(e) => setNewKind(e.target.value as 'artist' | 'label')}
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
        >
          <option value="label">Label</option>
          <option value="artist">Artist</option>
        </select>
        {newKind === 'artist' && (
          <input
            type="text"
            value={newArtist}
            onChange={(e) => setNewArtist(e.target.value)}
            placeholder="Artist name (e.g. Face Yourself)"
            className="flex-1 min-w-[160px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
          />
        )}
        <input
          type="text"
          value={newUrl}
          onChange={(e) => setNewUrl(e.target.value)}
          placeholder={newKind === 'label' ? 'Label YouTube URL or @handle (e.g. @SharpToneRecords)' : 'YouTube channel URL or @handle'}
          className="flex-[1.4] min-w-[200px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={adding || !newUrl.trim() || (newKind === 'artist' && !newArtist.trim())}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-raised)] border border-[var(--border)] hover:border-[var(--brand)] text-xs font-semibold text-[var(--text)] cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          {adding ? 'Adding…' : newKind === 'label' ? 'Add label' : 'Map channel'}
        </button>
      </form>

      {/* Approved & rejected channels list */}
      <div className="space-y-2 pt-2 border-t border-[var(--border)]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter channels…"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 py-1.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>
          <div className="flex gap-1">
            {(['approved', 'labels', 'rejected', 'all'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold capitalize cursor-pointer border ${
                  filter === f
                    ? 'bg-[var(--brand-soft)] border-[var(--brand)]/40 text-[var(--brand)]'
                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
          {others.slice(0, 120).map((s) => {
            const isEditing = editingId === s.channelId;
            const isBusy = busyId === s.channelId;
            return (
              <div
                key={s.channelId}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 truncate">
                    <a
                      {...getYoutubeLinkProps(`https://www.youtube.com/channel/${s.channelId}`)}
                      className="font-semibold text-[var(--text)] hover:text-[var(--brand)] hover:underline"
                    >
                      {s.artistNames.length > 0
                        ? s.artistNames.join(', ')
                        : s.channelName || s.handle || s.channelId}
                    </a>
                    <span className="ml-2 text-[11px] text-[var(--text-muted)]">
                      {s.kind}
                      {s.handle ? ` · ${s.handle}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {s.artistNames.length > 0 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingId(isEditing ? null : s.channelId);
                          setEditUrl('');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border)] text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer disabled:opacity-50"
                      >
                        <Link2 className="w-3 h-3" />
                        Set URL
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleReview(s.channelId, s.status === 'approved' ? 'reject' : 'approve')}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                        s.status === 'approved'
                          ? 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--dislike)] hover:border-[var(--dislike)]/50'
                          : 'border-[var(--brand)]/40 text-[var(--brand)] hover:bg-[var(--brand)]/10'
                      }`}
                    >
                      {s.status === 'approved' ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                </div>
                {isEditing && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editUrl}
                      onChange={(e) => setEditUrl(e.target.value)}
                      placeholder="https://www.youtube.com/@correcthandle"
                      className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--text)] focus:border-[var(--brand)] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={isBusy || !editUrl.trim()}
                      onClick={() => handleReplace(s)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Save
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
