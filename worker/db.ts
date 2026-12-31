import type { BlacklistRow, DateFormat, Env, ReleaseLinks, ReleaseRow, SiteSettings, StreamingService } from './types';

const VALID_DATE_FORMATS: ReadonlySet<string> = new Set([
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'YYYY-MM-DD',
  'D MMM YYYY',
  'MMM D, YYYY',
]);

const VALID_STREAMING_SERVICES: ReadonlySet<string> = new Set([
  'spotify',
  'youtube_music',
  'youtube',
  'deezer',
]);

export const DEFAULT_SETTINGS: SiteSettings = {
  app_name: 'DropSignal',
  feed_title: "Jamie's new music",
  timezone: 'Pacific/Auckland',
  date_format: 'DD/MM/YYYY',
  preferred_streaming_service: 'spotify',
  prefer_art_mode: false,
  listenbrainz_username: '',
  min_listenbrainz_listens: 20,
  lastfm_username: '',
  min_lastfm_scrobbles: 20,
  lookback_days: 45,
  future_days: 90,
  exclude_various_artists: true,
  include_appearances: true,
  rss_token: '',
  dj_sets_youtube_search_fallback: false,
  dj_sets_min_duration_min: 20,
  concert_city: 'Auckland',
  concert_region: 'North Island',
  concert_country: 'NZ',
  concerts_feed_url: '',
};

const SETTINGS_CACHE_TTL_MS = 60_000;
let settingsCache = new WeakMap<D1Database, { map: Map<string, string>; expiresAt: number }>();

export async function getRawSettingsMap(db: D1Database): Promise<Map<string, string>> {
  const now = Date.now();
  const cached = settingsCache.get(db);
  if (cached && now < cached.expiresAt) {
    return cached.map;
  }
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  settingsCache.set(db, { map, expiresAt: now + SETTINGS_CACHE_TTL_MS });
  return map;
}

export async function getSettingValue(db: D1Database, key: string): Promise<string | null> {
  const map = await getRawSettingsMap(db);
  return map.get(key) ?? null;
}

export function invalidateSettingsCache(db?: D1Database): void {
  if (db) {
    settingsCache.delete(db);
  } else {
    settingsCache = new WeakMap();
  }
}

const D1_IN_CHUNK_SIZE = 80;

const ALLOWED_ID_TABLES: Record<'videos' | 'band_sets' | 'dj_sets' | 'concerts' | 'releases', string> = {
  videos: 'SELECT id FROM videos WHERE id IN',
  band_sets: 'SELECT id FROM band_sets WHERE id IN',
  dj_sets: 'SELECT id FROM dj_sets WHERE id IN',
  concerts: 'SELECT id FROM concerts WHERE id IN',
  releases: 'SELECT id FROM releases WHERE id IN',
};

export async function fetchExistingIds(
  db: D1Database,
  table: keyof typeof ALLOWED_ID_TABLES,
  ids: string[],
): Promise<Set<string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const existing = new Set<string>();
  if (unique.length === 0) return existing;

  const sqlPrefix = ALLOWED_ID_TABLES[table];
  for (let i = 0; i < unique.length; i += D1_IN_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + D1_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(`${sqlPrefix} (${placeholders})`)
      .bind(...chunk)
      .all<{ id: string }>();
    for (const row of results) {
      existing.add(row.id);
    }
  }
  return existing;
}

export async function fetchVideoBlacklistForIds(
  db: D1Database,
  ids: string[],
): Promise<{ approved: Set<string>; rejected: Set<string> }> {
  const unique = [...new Set(ids.filter(Boolean))];
  const approved = new Set<string>();
  const rejected = new Set<string>();
  if (unique.length === 0) return { approved, rejected };

  for (let i = 0; i < unique.length; i += D1_IN_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + D1_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(`SELECT kind, value FROM blacklist WHERE kind IN ('video_approved', 'video_rejected') AND value IN (${placeholders})`)
      .bind(...chunk)
      .all<{ kind: string; value: string }>();
    for (const row of results) {
      if (row.kind === 'video_approved') approved.add(row.value);
      else if (row.kind === 'video_rejected') rejected.add(row.value);
    }
  }
  return { approved, rejected };
}

export async function fetchRowsByIds<T>(
  db: D1Database,
  sqlPrefix: string,
  ids: string[],
): Promise<T[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];

  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += D1_IN_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + D1_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(`${sqlPrefix} (${placeholders})`)
      .bind(...chunk)
      .all<T>();
    rows.push(...results);
  }
  return rows;
}

export async function getSettings(db: D1Database, env?: Env): Promise<SiteSettings> {
  const map = await getRawSettingsMap(db);
  let rssToken = map.get('rss_token') || '';
  if (!rssToken) {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    rssToken = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    await db
      .prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
      .bind('rss_token', rssToken)
      .run();
    map.set('rss_token', rssToken);
  }
  return {
    app_name: map.get('app_name') || DEFAULT_SETTINGS.app_name,
    feed_title: map.get('feed_title') || DEFAULT_SETTINGS.feed_title,
    timezone: map.get('timezone') || env?.DEFAULT_TIMEZONE || DEFAULT_SETTINGS.timezone,
    date_format: VALID_DATE_FORMATS.has(map.get('date_format') || '')
      ? (map.get('date_format') as DateFormat)
      : DEFAULT_SETTINGS.date_format,
    preferred_streaming_service: VALID_STREAMING_SERVICES.has(map.get('preferred_streaming_service') || '')
      ? (map.get('preferred_streaming_service') as StreamingService)
      : DEFAULT_SETTINGS.preferred_streaming_service,
    prefer_art_mode: (map.get('prefer_art_mode') ?? 'false') === 'true',
    listenbrainz_username: map.get('listenbrainz_username') || '',
    min_listenbrainz_listens: Number(
      map.get('min_listenbrainz_listens') ?? DEFAULT_SETTINGS.min_listenbrainz_listens,
    ),
    lastfm_username: map.get('lastfm_username') || '',
    min_lastfm_scrobbles: Number(map.get('min_lastfm_scrobbles') ?? DEFAULT_SETTINGS.min_lastfm_scrobbles),
    lookback_days: Number(map.get('lookback_days') ?? DEFAULT_SETTINGS.lookback_days),
    future_days: Number(map.get('future_days') ?? DEFAULT_SETTINGS.future_days),
    exclude_various_artists: (map.get('exclude_various_artists') ?? 'true') !== 'false',
    include_appearances: (map.get('include_appearances') ?? 'true') !== 'false',
    rss_token: rssToken,
    dj_sets_youtube_search_fallback: (map.get('dj_sets_youtube_search_fallback') ?? 'false') === 'true',
    dj_sets_min_duration_min: Math.max(
      10,
      Math.min(180, Number(map.get('dj_sets_min_duration_min') ?? DEFAULT_SETTINGS.dj_sets_min_duration_min) || 20),
    ),
    concert_city: map.get('concert_city') || DEFAULT_SETTINGS.concert_city,
    concert_region: map.get('concert_region') || DEFAULT_SETTINGS.concert_region,
    concert_country: map.get('concert_country') || DEFAULT_SETTINGS.concert_country,
    concerts_feed_url: map.get('concerts_feed_url') || env?.CONCERTS_FEED_URL || '',
  };
}

export interface BlacklistSets {
  artistNames: Set<string>;
  artistMbids: Set<string>;
  releaseIds: Set<string>;
  titleContains: string[];
  videoRejected: Set<string>;
  videoApproved: Set<string>;
}

export async function getBlacklistSets(db: D1Database): Promise<BlacklistSets> {
  const { results } = await db.prepare('SELECT kind, value FROM blacklist').all<BlacklistRow>();
  const sets: BlacklistSets = {
    artistNames: new Set(),
    artistMbids: new Set(),
    releaseIds: new Set(),
    titleContains: [],
    videoRejected: new Set(),
    videoApproved: new Set(),
  };
  for (const row of results) {
    const val = row.value.trim();
    if (!val) continue;
    switch (row.kind) {
      case 'artist_name':
        sets.artistNames.add(val.toLowerCase());
        break;
      case 'artist_mbid':
        sets.artistMbids.add(val.toLowerCase());
        break;
      case 'release_id':
        sets.releaseIds.add(val.toLowerCase());
        break;
      case 'title_contains':
        sets.titleContains.push(val.toLowerCase());
        break;
      case 'video_rejected':
        sets.videoRejected.add(val);
        break;
      case 'video_approved':
        sets.videoApproved.add(val);
        break;
    }
  }
  return sets;
}

export function isYearOnlyDate(raw: string): boolean {
  return /^\d{4}$/.test((raw || '').trim());
}

export function isMonthOnlyDate(raw: string): boolean {
  return /^\d{4}-\d{2}$/.test((raw || '').trim());
}

export function comparableDate(raw: string): string {
  const parts = (raw || '').split('-');
  if (parts.length === 1 && parts[0].length === 4) return `${parts[0]}-01-01`;
  if (parts.length === 2) return `${parts[0]}-${parts[1]}-01`;
  return raw || '';
}

export function displayReleaseType(release: {
  type: string;
  is_appearance: number | boolean;
  appearance_track_count: number | null;
}): string {
  if (release.is_appearance && Number(release.appearance_track_count || 0) === 1) {
    return 'Single';
  }
  return release.type || 'Release';
}

export function isCompilationDemoAppearance(release: {
  is_appearance: number | boolean;
  secondary_types_json: string;
}): boolean {
  if (!release.is_appearance) return false;
  let secondary: string[] = [];
  try {
    secondary = JSON.parse(release.secondary_types_json || '[]');
  } catch {
    secondary = [];
  }
  const lowered = new Set(secondary.map((s) => String(s).trim().toLowerCase()));
  return lowered.has('compilation') && lowered.has('demo');
}

export function isReleaseBlacklisted(release: ReleaseRow, bl: BlacklistSets): boolean {
  if (bl.releaseIds.has(release.id.toLowerCase())) return true;
  let artistIds: string[] = [];
  try {
    artistIds = JSON.parse(release.artist_ids_json || '[]');
  } catch {
    artistIds = [];
  }
  if (release.watched_artist_id && bl.artistMbids.has(release.watched_artist_id.toLowerCase())) {
    return true;
  }
  for (const id of artistIds) {
    if (bl.artistMbids.has(String(id).toLowerCase())) return true;
  }
  const names = [
    release.artist.trim().toLowerCase(),
    release.watched_artist.trim().toLowerCase(),
    ...release.artist.split(/\s+&\s+/).map((p) => p.trim().toLowerCase()),
  ];
  for (const name of names) {
    if (name && bl.artistNames.has(name)) return true;
  }
  const titleLower = release.title.toLowerCase();
  for (const phrase of bl.titleContains) {
    if (phrase && titleLower.includes(phrase)) return true;
  }
  return false;
}

export function buildFallbackLinks(artist: string, title: string): ReleaseLinks {
  const q = encodeURIComponent(`${artist} ${title}`);
  return {
    spotify_search: `https://open.spotify.com/search/${q}`,
    youtube_music_search: `https://music.youtube.com/search?q=${q}`,
    youtube_search: `https://www.youtube.com/results?search_query=${q}`,
  };
}

export function localDateIso(now: Date, timezone: string): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Suppress unrated same-day Single releases when the same watchedArtist
 * drops a non-appearance Album on that exact date (keeps features/guest appearances
 * and singles from other artists or dates).
 */
export function collapseSameDayAlbumSingles<
  T extends {
    artist: string;
    watchedArtist: string;
    date: string;
    comparableDate?: string;
    type: string;
    isAppearance: boolean;
    rating: number;
  },
>(releases: T[]): T[] {
  const albumKeys = new Set<string>();
  for (const r of releases) {
    if (r.type.toLowerCase() === 'album' && !r.isAppearance) {
      const artistKey = (r.watchedArtist || r.artist).trim().toLowerCase();
      const dateKey = r.comparableDate || r.date;
      if (artistKey && dateKey) albumKeys.add(`${artistKey}::${dateKey}`);
    }
  }
  if (albumKeys.size === 0) return releases;
  return releases.filter((r) => {
    if (r.type.toLowerCase() !== 'single' || r.isAppearance || r.rating > 0) return true;
    const artistKey = (r.watchedArtist || r.artist).trim().toLowerCase();
    const dateKey = r.comparableDate || r.date;
    return !albumKeys.has(`${artistKey}::${dateKey}`);
  });
}
