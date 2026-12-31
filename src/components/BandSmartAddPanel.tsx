import { useState } from 'react';
import { Check, Disc3, Plus, Radio, Search, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { BandSmartAddPreview } from '../types';

interface BandSmartAddPanelProps {
  onCommitted: () => void;
  onNotify: (msg: string) => void;
}

function formatDuration(sec: number | null): string | null {
  if (!sec || sec <= 0) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function BandSmartAddPanel({ onCommitted, onNotify }: BandSmartAddPanelProps) {
  const [input, setInput] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [preview, setPreview] = useState<BandSmartAddPreview | null>(null);
  const [selectedArtistMbids, setSelectedArtistMbids] = useState<Set<string>>(new Set());
  const [followChannel, setFollowChannel] = useState(true);
  const [channelKind, setChannelKind] = useState<'festival' | 'proshot' | 'session'>('festival');
  const [saveVideo, setSaveVideo] = useState(true);
  const [importPlaylist, setImportPlaylist] = useState(true);
  const [committing, setCommitting] = useState(false);

  async function handleInspect() {
    const q = input.trim();
    if (!q) return;
    setInspecting(true);
    try {
      const res = await api.inspectBandInput(q);
      setPreview(res);

      const nextSelected = new Set<string>();
      for (const a of res.suggestedArtists) {
        if (a.mbid && !a.alreadyTracked) {
          if (res.kind === 'search') {
            if (nextSelected.size === 0) nextSelected.add(a.mbid);
          } else {
            nextSelected.add(a.mbid);
          }
        }
      }
      setSelectedArtistMbids(nextSelected);

      if (res.suggestedChannel) {
        setFollowChannel(!res.suggestedChannel.alreadyTracked);
        setChannelKind(res.suggestedChannel.kind);
      } else {
        setFollowChannel(false);
      }

      const isShort = res.video?.durationSeconds != null && res.video.durationSeconds < 900;
      setSaveVideo(Boolean(res.video) && !isShort);
      setImportPlaylist(Boolean(res.playlistId));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not inspect input');
    } finally {
      setInspecting(false);
    }
  }

  function toggleArtist(mbid: string) {
    setSelectedArtistMbids((prev) => {
      const next = new Set(prev);
      if (next.has(mbid)) next.delete(mbid);
      else next.add(mbid);
      return next;
    });
  }

  async function handleCommit() {
    if (!preview) return;
    setCommitting(true);
    try {
      const artistsToAdd = preview.suggestedArtists
        .filter((a) => a.mbid && selectedArtistMbids.has(a.mbid))
        .map((a) => ({ mbid: a.mbid as string, name: a.name }));

      const videoArtistNames = preview.suggestedArtists
        .filter((a) => a.alreadyTracked || (a.mbid && selectedArtistMbids.has(a.mbid)))
        .map((a) => a.name);

      const channelToAdd =
        followChannel && preview.suggestedChannel
          ? {
              channelId: preview.suggestedChannel.channelId,
              name: preview.suggestedChannel.name,
              handle: preview.suggestedChannel.handle,
              kind: channelKind,
              festivalBrand: preview.suggestedChannel.festivalBrand,
            }
          : null;

      const res = await api.commitBandSmartAdd({
        artists: artistsToAdd,
        channel: channelToAdd,
        saveVideo: saveVideo && preview.video ? preview.video : null,
        videoArtistNames,
        playlistId: importPlaylist && preview.playlistId ? preview.playlistId : null,
      });

      const parts: string[] = [];
      if (res.addedArtists > 0) parts.push(`${res.addedArtists} band${res.addedArtists === 1 ? '' : 's'}`);
      if (res.addedChannel) parts.push('channel');
      if (res.found > 0) parts.push(`${res.found} set${res.found === 1 ? '' : 's'} imported`);
      onNotify(parts.length > 0 ? `Saved ${parts.join(' · ')}` : 'Saved');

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
    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg)]/50 p-3.5">
      <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
        <Sparkles className="w-3.5 h-3.5 text-[var(--brand)]" />
        Smart Add (band, full-show video, playlist, or pro-shot channel)
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleInspect()}
            placeholder="Paste YouTube video/channel/playlist URL or type a band name…"
            className="w-full h-9 pl-8 pr-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text)] focus:outline-none focus:border-[var(--brand)]"
          />
        </div>
        <button
          type="button"
          onClick={handleInspect}
          disabled={inspecting || !input.trim()}
          className="h-9 px-3.5 rounded-lg bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {inspecting ? 'Inspecting…' : 'Inspect'}
        </button>
      </div>

      {preview && (
        <div className="space-y-3 rounded-lg border border-[var(--brand)]/30 bg-[var(--surface)] p-3">
          {preview.video && (
            <div className="flex items-start gap-3">
              <img
                src={preview.video.thumbnailUrl}
                alt=""
                className="w-24 h-14 rounded-lg object-cover bg-[var(--bg)] shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-xs font-semibold text-[var(--text)] line-clamp-2">{preview.video.title}</div>
                <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-2">
                  <span>{preview.video.channelName}</span>
                  {formatDuration(preview.video.durationSeconds) && (
                    <span>· {formatDuration(preview.video.durationSeconds)}</span>
                  )}
                  {preview.video.festival && (
                    <span className="px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand)] font-semibold">
                      {preview.video.festival}
                    </span>
                  )}
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)] cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={saveVideo}
                    onChange={(e) => setSaveVideo(e.target.checked)}
                    className="accent-[var(--brand)]"
                  />
                  Save this set to Band Full Sets
                </label>
              </div>
            </div>
          )}

          {preview.playlistId && (
            <label className="flex items-center gap-2 text-xs text-[var(--text)] cursor-pointer">
              <input
                type="checkbox"
                checked={importPlaylist}
                onChange={(e) => setImportPlaylist(e.target.checked)}
                className="accent-[var(--brand)]"
              />
              <Disc3 className="w-3.5 h-3.5 text-[var(--brand)]" />
              Import full sets from this playlist ({preview.playlistCount ?? 0} videos)
            </label>
          )}

          {preview.suggestedArtists.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                Detected Band{preview.suggestedArtists.length === 1 ? '' : 's'}
              </div>
              <div className="space-y-1">
                {preview.suggestedArtists.map((a) => (
                  <label
                    key={a.mbid || a.name}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)]/60 px-2.5 py-1.5 text-xs cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        disabled={a.alreadyTracked || !a.mbid}
                        checked={a.alreadyTracked || (a.mbid ? selectedArtistMbids.has(a.mbid) : false)}
                        onChange={() => a.mbid && toggleArtist(a.mbid)}
                        className="accent-[var(--brand)]"
                      />
                      <span className="font-semibold text-[var(--text)] truncate">{a.name}</span>
                      {a.genre && <span className="text-[10px] text-[var(--text-muted)]">{a.genre}</span>}
                    </span>
                    {a.alreadyTracked && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--brand)]">
                        <Check className="w-3 h-3" />
                        Tracked
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </div>
          )}

          {preview.suggestedChannel && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                Pro-Shot / Festival Channel
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)]/60 px-2.5 py-2 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    disabled={preview.suggestedChannel.alreadyTracked}
                    checked={preview.suggestedChannel.alreadyTracked || followChannel}
                    onChange={(e) => setFollowChannel(e.target.checked)}
                    className="accent-[var(--brand)]"
                  />
                  <Radio className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                  <span className="font-semibold text-[var(--text)] truncate">{preview.suggestedChannel.name}</span>
                  {preview.suggestedChannel.recentSampleCount !== undefined && (
                    <span className="text-[10px] text-[var(--text-muted)]">
                      ({preview.suggestedChannel.recentSampleCount} recent)
                    </span>
                  )}
                </label>

                {preview.suggestedChannel.alreadyTracked ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--brand)]">
                    <Check className="w-3 h-3" />
                    Already approved
                  </span>
                ) : (
                  <select
                    value={channelKind}
                    onChange={(e) => setChannelKind(e.target.value as 'festival' | 'proshot' | 'session')}
                    className="h-7 px-2 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[11px] text-[var(--text)]"
                  >
                    <option value="festival">Festival</option>
                    <option value="proshot">Pro-Shot Crew</option>
                    <option value="session">Session (KEXP/etc.)</option>
                  </select>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Clear
            </button>
            <button
              type="button"
              onClick={handleCommit}
              disabled={
                committing ||
                (selectedArtistMbids.size === 0 &&
                  !(followChannel && preview.suggestedChannel && !preview.suggestedChannel.alreadyTracked) &&
                  !(saveVideo && preview.video) &&
                  !(importPlaylist && preview.playlistId))
              }
              className="px-3.5 py-1.5 rounded-lg bg-[var(--brand)] text-[var(--brand-ink)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {committing ? 'Saving…' : 'Confirm & Save'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
