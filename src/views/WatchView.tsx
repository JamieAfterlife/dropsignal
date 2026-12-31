import { Headphones, PlaySquare, Video } from 'lucide-react';
import type { FeedVideo, ManageChannelsSubTab, WatchSubTab } from '../types';
import { DjSetsView } from './DjSetsView';
import { BandSetsTab } from '../components/BandSetsTab';
import { VideosView } from './VideosView';

interface WatchViewProps {
  subTab: WatchSubTab;
  onSubTabChange: (tab: WatchSubTab) => void;
  videos: FeedVideo[];
  onRate: (itemId: string, rating: number, snapshot?: Record<string, unknown>) => void;
  onHideVideo: (video: FeedVideo) => void;
  onOpenManageSets: (channelsTab: ManageChannelsSubTab) => void;
  isAdmin?: boolean;
  onDataChanged: () => void;
  onNotify: (msg: string, undo?: () => void) => void;
}

export function WatchView({
  subTab,
  onSubTabChange,
  videos,
  onRate,
  onHideVideo,
  onOpenManageSets,
  isAdmin = true,
  onDataChanged,
  onNotify,
}: WatchViewProps) {
  const isFullSets = subTab === 'dj' || subTab === 'band';

  const switcher = (
    <div
      className="inline-flex items-center rounded-full bg-[var(--surface)] border border-[var(--border)] p-1 shrink-0"
      role="tablist"
      aria-label="Watch category"
    >
      <button
        type="button"
        role="tab"
        aria-selected={!isFullSets}
        onClick={() => onSubTabChange('videos')}
        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
          !isFullSets
            ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-bold shadow-sm'
            : 'text-[var(--text-muted)] hover:text-[var(--text)]'
        }`}
      >
        <PlaySquare className="w-3.5 h-3.5" />
        Music Videos
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={isFullSets}
        onClick={() => onSubTabChange(isFullSets ? subTab : 'dj')}
        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
          isFullSets
            ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-bold shadow-sm'
            : 'text-[var(--text-muted)] hover:text-[var(--text)]'
        }`}
      >
        <Headphones className="w-3.5 h-3.5" />
        Full Sets
      </button>
    </div>
  );

  const setsSubNav = (
    <div className="flex items-center gap-1.5" role="tablist" aria-label="Full sets type">
      <button
        type="button"
        role="tab"
        aria-selected={subTab === 'dj'}
        onClick={() => onSubTabChange('dj')}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
          subTab === 'dj'
            ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)] font-bold'
            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
        }`}
      >
        <Headphones className="w-3.5 h-3.5" />
        DJ Sets
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={subTab === 'band'}
        onClick={() => onSubTabChange('band')}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
          subTab === 'band'
            ? 'bg-[var(--brand-soft)] border-[var(--brand)]/50 text-[var(--brand)] font-bold'
            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
        }`}
      >
        <Video className="w-3.5 h-3.5" />
        Band Sets
      </button>
    </div>
  );

  // Lazy-mount ONLY the active sub-tab so we never fetch unused feeds from D1
  if (subTab === 'dj') {
    return (
      <DjSetsView
        switcherSlot={switcher}
        subNavSlot={setsSubNav}
        onRate={onRate}
        onOpenManageDjSets={() => onOpenManageSets('dj')}
        isAdmin={isAdmin}
        onNotify={onNotify}
      />
    );
  }

  if (subTab === 'band') {
    return (
      <BandSetsTab
        switcherSlot={switcher}
        subNavSlot={setsSubNav}
        onRate={onRate}
        onOpenManage={() => onOpenManageSets('band')}
        isAdmin={isAdmin}
        onNotify={onNotify}
      />
    );
  }

  return (
    <VideosView
      switcherSlot={switcher}
      videos={videos}
      onRate={(itemId, rating) => onRate(itemId, rating)}
      onHideVideo={onHideVideo}
      isAdmin={isAdmin}
      onDataChanged={onDataChanged}
      onNotify={(msg) => onNotify(msg)}
    />
  );
}
