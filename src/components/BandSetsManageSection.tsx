import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search, Trash2, Video } from 'lucide-react';
import { api } from '../api';
import type { BandSetsPayload } from '../types';
import { BandSmartAddPanel } from './BandSmartAddPanel';

interface BandSetsManageSectionProps {
  onNotify: (msg: string) => void;
}

export function BandSetsManageSection({ onNotify }: BandSetsManageSectionProps) {
  const [data, setData] = useState<BandSetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingStarters, setLoadingStarters] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [backfillArtist, setBackfillArtist] = useState('');
  const [backfilling, setBackfilling] = useState(false);
  const [backfillingChannelId, setBackfillingChannelId] = useState<string | null>(null);
  const [scanningAllLabel, setScanningAllLabel] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await api.getBandSets();
      setData(payload);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load band channels');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleLoadStarters() {
    setLoadingStarters(true);
    try {
      const res = await api.loadStarterBandChannels();
      await load();
      onNotify(`Added/enabled ${res.added} approved pro-shot channels`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load starter channels');
    } finally {
      setLoadingStarters(false);
    }
  }

  async function handleToggle(channelId: string, enabled: boolean) {
    await api.updateBandChannel(channelId, { enabled });
    setData((prev) =>
      prev
        ? { ...prev, channels: prev.channels.map((c) => (c.channelId === channelId ? { ...c, enabled } : c)) }
        : prev,
    );
  }

  async function handleBackfillChannel(channelId: string, name: string) {
    setBackfillingChannelId(channelId);
    try {
      const res = await api.backfillBandChannel(channelId);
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
        const res = await api.backfillBandChannel(ch.channelId).catch(() => ({ found: 0, scanned: 0 }));
        totalFound += res.found;
        totalScanned += res.scanned;
      }
      onNotify(
        `Scanned ${totalScanned} uploads across ${enabled.length} approved channel${
          enabled.length === 1 ? '' : 's'
        } — found ${totalFound} new pro-shot set${totalFound === 1 ? '' : 's'}`,
      );
    } finally {
      setScanningAllLabel(null);
    }
  }

  async function handleDelete(channelId: string, name: string) {
    await api.deleteBandChannel(channelId);
    setData((prev) => (prev ? { ...prev, channels: prev.channels.filter((c) => c.channelId !== channelId) } : prev));
    onNotify(`Removed channel "${name}"`);
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await api.triggerSync('band_sets');
      await load();
      onNotify(`Band Sets synced — ${res.found} new pro-shot set${res.found === 1 ? '' : 's'} found`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }

  async function handleBackfill() {
    if (!backfillArtist.trim()) return;
    setBackfilling(true);
    try {
      const res = await api.backfillBandSets(backfillArtist.trim());
      onNotify(`Found ${res.found} pro-shot set${res.found === 1 ? '' : 's'} for ${backfillArtist.trim()}`);
      setBackfillArtist('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Pro-shot search failed');
    } finally {
      setBackfilling(false);
    }
  }

  if (loading || !data) {
    return <div className="text-xs text-[var(--text-muted)] py-4">Loading approved pro-shot channels…</div>;
  }

  return (
    <div className="space-y-4 pt-2">
      <p className="text-[11px] text-[var(--text-muted)]">
        Tracks <strong>full live concerts</strong> for your existing followed artists — only from approved festival /
        pro-shot channels (including <strong>aliveproduction.nz</strong>) and strict pro-shot major-festival broadcasts.
        Fan cams and Full Album Streams are rejected.
      </p>

      {/* Smart Add */}
      <BandSmartAddPanel onCommitted={load} onNotify={onNotify} />

      {/* Pro-shot backfill search */}
      {data.hasYoutubeKey && (
        <div className="flex flex-col sm:flex-row gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)]/50 p-3">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={backfillArtist}
              onChange={(e) => setBackfillArtist(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleBackfill()}
              placeholder="Find older pro-shot sets for a tracked band (e.g. Parkway Drive)…"
              className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)]"
            />
          </div>
          <button
            type="button"
            onClick={handleBackfill}
            disabled={backfilling || !backfillArtist.trim()}
            className="h-8 px-3 rounded-lg border border-sky-500/40 bg-sky-500/10 text-xs font-semibold text-sky-300 cursor-pointer disabled:opacity-50"
          >
            {backfilling ? 'Searching…' : 'Find Pro-Shot Sets'}
          </button>
        </div>
      )}

      {/* Channel list */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text)] inline-flex items-center gap-1.5">
            <Video className="w-3.5 h-3.5 text-[var(--brand)]" />
            Approved Channels ({data.channels.length})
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
              onClick={handleSync}
              disabled={syncing || Boolean(scanningAllLabel)}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[11px] font-semibold text-[var(--text)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 text-[var(--brand)] ${syncing ? 'animate-spin' : ''}`} />
              Sync Now
            </button>
            <button
              type="button"
              onClick={handleLoadStarters}
              disabled={loadingStarters}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] hover:border-[var(--brand)]/60 text-[11px] font-semibold text-[var(--text)] cursor-pointer disabled:opacity-50"
            >
              {loadingStarters ? 'Loading…' : '+ Load Starter Pack (16 channels)'}
            </button>
          </div>
        </div>

        {data.channels.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            No approved band channels yet. Click &ldquo;Load Starter Pack&rdquo; to add aliveproduction.nz, ARTE Concert,
            WackenTV, hate5six, Resurrection Fest, Download, KEXP, Audiotree, and more.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
            {data.channels.map((ch) => (
              <div
                key={ch.channelId}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)]/60 px-3 py-2"
              >
                <label className="inline-flex items-center gap-2 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    checked={ch.enabled}
                    onChange={(e) => handleToggle(ch.channelId, e.target.checked)}
                    className="accent-[var(--brand)]"
                  />
                  <span className="text-xs font-semibold text-[var(--text)] truncate">{ch.name}</span>
                  <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-[var(--surface-raised)] text-[var(--text-muted)]">
                    {ch.kind}
                  </span>
                </label>
                <div className="flex items-center gap-2 shrink-0">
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
                  <button
                    type="button"
                    onClick={() => handleDelete(ch.channelId, ch.name)}
                    className="p-1 rounded-lg text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                    aria-label={`Remove ${ch.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
