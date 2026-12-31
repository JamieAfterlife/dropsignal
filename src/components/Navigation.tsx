import { Disc3, Compass, PlaySquare, Ticket, History, SlidersHorizontal, RefreshCw, LogOut } from 'lucide-react';
import type { AuthUser, TabId, ThemeName } from '../types';

interface NavigationProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  appName: string;
  user?: AuthUser | null;
  isAdmin?: boolean;
  pendingVideos: number;
  upcomingConcerts: number;
  theme: ThemeName;
  onThemeChange: (t: ThemeName) => void;
  syncing: boolean;
  syncLabel: string;
  onSyncAll: () => void;
  onLogout: () => void;
}

const TABS: Array<{ id: Exclude<TabId, 'history'>; label: string; icon: typeof Disc3 }> = [
  { id: 'releases', label: 'Releases', icon: Disc3 },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'watch', label: 'Watch', icon: PlaySquare },
  { id: 'concerts', label: 'Concerts', icon: Ticket },
  { id: 'manage', label: 'Manage', icon: SlidersHorizontal },
];

const THEMES: Array<{ id: ThemeName; label: string; swatch: string }> = [
  { id: 'green', label: 'Green', swatch: '#2ee66b' },
  { id: 'red', label: 'Red', swatch: '#fb3f62' },
  { id: 'purple', label: 'Purple', swatch: '#c084fc' },
  { id: 'grey', label: 'Grey', swatch: '#f4f4f5' },
];

export function Navigation({
  activeTab,
  onTabChange,
  appName,
  user,
  isAdmin = true,
  pendingVideos,
  upcomingConcerts,
  theme,
  onThemeChange,
  syncing,
  syncLabel,
  onSyncAll,
  onLogout,
}: NavigationProps) {
  return (
    <>
      {/* Desktop Frosted Obsidian Top Bar */}
      <header className="hidden md:block sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/80 backdrop-blur-xl">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => onTabChange('releases')}
              className="flex items-center gap-2.5 text-[var(--text)] cursor-pointer group shrink-0"
            >
              <div className="w-8 h-8 rounded-full bg-[var(--brand)] flex items-center justify-center text-[var(--brand-ink)] group-hover:scale-105 transition-transform shadow-sm">
                <Disc3 className="w-4 h-4" />
              </div>
              <span className="font-display text-lg font-extrabold tracking-tight">{appName}</span>
            </button>

            <nav
              className="flex items-center gap-1 p-1 rounded-full bg-[var(--surface)]/90 border border-[var(--border)]"
              aria-label="Primary"
            >
              {TABS.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onTabChange(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-bold shadow-sm'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                    {t.id === 'concerts' && upcomingConcerts > 0 && (
                      <span
                        className={`font-mono-num text-[10px] px-1.5 py-0.2 rounded-full ${
                          active
                            ? 'bg-black/20 text-[var(--brand-ink)]'
                            : 'bg-[var(--brand-soft)] text-[var(--brand)]'
                        }`}
                      >
                        {upcomingConcerts}
                      </span>
                    )}
                    {t.id === 'manage' && pendingVideos > 0 && (
                      <span
                        className={`font-mono-num text-[10px] px-1.5 py-0.2 rounded-full ${
                          active ? 'bg-black/20 text-[var(--brand-ink)]' : 'bg-[var(--video)]/20 text-[var(--video)]'
                        }`}
                      >
                        {pendingVideos}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {isAdmin && (
              <button
                type="button"
                onClick={onSyncAll}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)]/60 hover:bg-[var(--surface-hover)] text-xs font-semibold text-[var(--text)] transition-all cursor-pointer disabled:opacity-70"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-[var(--brand)]' : 'text-[var(--brand)]'}`}
                />
                <span>{syncing ? syncLabel : 'Sync all'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onTabChange('history')}
              title="Listening history"
              aria-label="Listening history"
              aria-pressed={activeTab === 'history'}
              className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--border-strong)]'
              }`}
            >
              <History className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 pl-2.5 ml-0.5 border-l border-[var(--border)]" role="group" aria-label="Theme">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onThemeChange(t.id)}
                  title={`${t.label} theme`}
                  aria-label={`${t.label} theme`}
                  aria-pressed={theme === t.id}
                  className={`w-4 h-4 rounded-full transition-all cursor-pointer ${
                    theme === t.id
                      ? 'ring-2 ring-offset-2 ring-offset-[var(--bg)] ring-[var(--text)] scale-110'
                      : 'opacity-55 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: t.swatch }}
                />
              ))}
            </div>

            {user && (
              <span
                title={user.role === 'admin' ? `${user.username} (Admin)` : user.username}
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[11px] font-semibold text-[var(--text-muted)]"
              >
                <span className="max-w-[96px] truncate text-[var(--text)]">{user.displayName || user.username}</span>
                {user.role === 'admin' && (
                  <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.2 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] font-bold">
                    Admin
                  </span>
                )}
              </span>
            )}

            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface)] transition cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Slim Top Header (Brand + Quick History & Sync) */}
      <header className="md:hidden sticky top-0 z-40 border-b border-[var(--border)]/70 bg-[var(--bg)]/85 backdrop-blur-xl">
        <div className="px-4 h-13 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onTabChange('releases')}
            className="flex items-center gap-2 text-[var(--text)] cursor-pointer min-w-0"
          >
            <div className="w-7 h-7 rounded-full bg-[var(--brand)] flex items-center justify-center text-[var(--brand-ink)] shrink-0">
              <Disc3 className="w-3.5 h-3.5" />
            </div>
            <span className="font-display text-base font-extrabold tracking-tight truncate">{appName}</span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={onSyncAll}
                disabled={syncing}
                title={syncing ? syncLabel : 'Sync all'}
                aria-label={syncing ? syncLabel : 'Sync all'}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full border border-[var(--border)] bg-[var(--surface)] text-xs font-semibold text-[var(--text)] cursor-pointer disabled:opacity-70"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[var(--brand)] ${syncing ? 'animate-spin' : ''}`} />
                {syncing && <span className="text-[11px] max-w-[78px] truncate">{syncLabel}</span>}
              </button>
            )}
            <button
              type="button"
              onClick={() => onTabChange('history')}
              title="Listening history"
              aria-label="Listening history"
              aria-pressed={activeTab === 'history'}
              className={`w-8 h-8 rounded-full border flex items-center justify-center transition cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--brand-ink)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
              }`}
            >
              <History className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Floating Pill Dock (5 Primary Tabs) */}
      <nav
        aria-label="Mobile navigation"
        style={{
          bottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          transform: 'translate3d(0, 0, 0)',
        }}
        className="md:hidden fixed inset-x-3 z-50 rounded-full border border-[var(--border-strong)] pill-dock px-1.5 py-1.5"
      >
        <div className="grid grid-cols-5 items-center gap-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-full text-[10px] font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-bold shadow-sm'
                    : 'text-[var(--text-muted)] active:scale-95'
                }`}
              >
                <div className="relative">
                  <Icon className="w-4 h-4" />
                  {t.id === 'concerts' && upcomingConcerts > 0 && !active && (
                    <span className="absolute -top-1 -right-2 font-mono-num text-[9px] leading-none px-1 py-0.5 rounded-full bg-[var(--brand)] text-[var(--brand-ink)]">
                      {upcomingConcerts > 9 ? '9+' : upcomingConcerts}
                    </span>
                  )}
                  {t.id === 'manage' && pendingVideos > 0 && !active && (
                    <span className="absolute -top-1 -right-2 font-mono-num text-[9px] leading-none px-1 py-0.5 rounded-full bg-[var(--video)] text-white">
                      {pendingVideos > 9 ? '9+' : pendingVideos}
                    </span>
                  )}
                </div>
                <span className="leading-none truncate max-w-full">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
