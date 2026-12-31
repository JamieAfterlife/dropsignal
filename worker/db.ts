import type {
  BlacklistRow,
  DateFormat,
  Env,
  RegistrationMode,
  ReleaseLinks,
  ReleaseRow,
  SiteSettings,
  StreamingService,
} from './types';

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

const VALID_REGISTRATION_MODES: ReadonlySet<string> = new Set(['invite', 'open', 'closed']);

export const DEFAULT_SETTINGS: SiteSettings = {
  app_name: 'DropSignal',
  feed_title: 'DropSignal Releases',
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
let userSettingsCache = new WeakMap<
  D1Database,
  Map<string, { map: Map<string, string>; expiresAt: number }>
>();

function constantTimeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

export async function getRawSettingsMap(db: D1Database): Promise<Map<string, string>> {
  const now = Date.now();
  const cached = settingsCache.get(db);
  if (cached && now < cached.expiresAt) {
    return cached.map;
  }
  const { results } = await db
    .prepare('SELECT key, value FROM settings')
    .all<{ key: string; value: string }>();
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

export async function getRegistrationMode(db: D1Database): Promise<RegistrationMode> {
  const raw = (await getSettingValue(db, 'registration_mode')) || 'invite';
  return VALID_REGISTRATION_MODES.has(raw) ? (raw as RegistrationMode) : 'invite';
}

export async function getRawUserSettingsMap(
  db: D1Database,
  userId: string,
): Promise<Map<string, string>> {
  const now = Date.now();
  let perDb = userSettingsCache.get(db);
  if (!perDb) {
    perDb = new Map();
    userSettingsCache.set(db, perDb);
  }
  const cached = perDb.get(userId);
  if (cached && now < cached.expiresAt) {
    return cached.map;
  }
  const { results } = await db
    .prepare('SELECT key, value FROM user_settings WHERE user_id = ?')
    .bind(userId)
    .all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  perDb.set(userId, { map, expiresAt: now + SETTINGS_CACHE_TTL_MS });
  return map;
}

export async function getUserSettingValue(
  db: D1Database,
  userId: string,
  key: string,
): Promise<string | null> {
  const map = await getRawUserSettingsMap(db, userId);
  return map.get(key) ?? null;
}

export function invalidateUserSettingsCache(db?: D1Database, userId?: string): void {
  if (!db) {
    userSettingsCache = new WeakMap();
    return;
  }
  if (!userId) {
    userSettingsCache.delete(db);
    return;
  }
  userSettingsCache.get(db)?.delete(userId);
}

export async function findUserIdByRssToken(db: D1Database, token: string): Promise<string | null> {
  const clean = (token || '').trim();
  if (!clean) return null;
  const row = await db
    .prepare("SELECT user_id, value FROM user_settings WHERE key = 'rss_token' AND value = ? LIMIT 1")
    .bind(clean)
    .first<{ user_id: string; value: string }>();
  if (!row || !constantTimeEqualStrings(clean, row.value)) return null;
  return row.user_id;
}

export function generateRssToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  userId = '__global__',
): Promise<{ approved: Set<string>; rejected: Set<string> }> {
  const unique = [...new Set(ids.filter(Boolean))];
  const approved = new Set<string>();
  const rejected = new Set<string>();
  if (unique.length === 0) return { approved, rejected };

  for (let i = 0; i < unique.length; i += D1_IN_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + D1_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(
        `SELECT kind, value FROM blacklist WHERE user_id = ? AND kind IN ('video_approved', 'video_rejected') AND value IN (${placeholders})`,
      )
      .bind(userId, ...chunk)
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

export async function getUserSettings(
  db: D1Database,
  userId: string,
  env?: Env,
): Promise<SiteSettings> {
  const [globalMap, userMap] = await Promise.all([
    getRawSettingsMap(db),
    getRawUserSettingsMap(db, userId),
  ]);
  let rssToken = userMap.get('rss_token') || '';
  if (!rssToken) {
    rssToken = generateRssToken();
    await db
      .prepare('INSERT OR IGNORE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)')
      .bind(userId, 'rss_token', rssToken)
      .run();
    userMap.set('rss_token', rssToken);
  }
  return {
    app_name: globalMap.get('app_name') || DEFAULT_SETTINGS.app_name,
    feed_title: userMap.get('feed_title') || DEFAULT_SETTINGS.feed_title,
    timezone: userMap.get('timezone') || env?.DEFAULT_TIMEZONE || DEFAULT_SETTINGS.timezone,
    date_format: VALID_DATE_FORMATS.has(userMap.get('date_format') || '')
      ? (userMap.get('date_format') as DateFormat)
      : DEFAULT_SETTINGS.date_format,
    preferred_streaming_service: VALID_STREAMING_SERVICES.has(
      userMap.get('preferred_streaming_service') || '',
    )
      ? (userMap.get('preferred_streaming_service') as StreamingService)
      : DEFAULT_SETTINGS.preferred_streaming_service,
    prefer_art_mode: (userMap.get('prefer_art_mode') ?? 'false') === 'true',
    listenbrainz_username: userMap.get('listenbrainz_username') || '',
    min_listenbrainz_listens: Number(
      userMap.get('min_listenbrainz_listens') ?? DEFAULT_SETTINGS.min_listenbrainz_listens,
    ),
    lastfm_username: userMap.get('lastfm_username') || '',
    min_lastfm_scrobbles: Number(
      userMap.get('min_lastfm_scrobbles') ?? DEFAULT_SETTINGS.min_lastfm_scrobbles,
    ),
    lookback_days: Number(userMap.get('lookback_days') ?? DEFAULT_SETTINGS.lookback_days),
    future_days: Number(userMap.get('future_days') ?? DEFAULT_SETTINGS.future_days),
    exclude_various_artists: (userMap.get('exclude_various_artists') ?? 'true') !== 'false',
    include_appearances: (userMap.get('include_appearances') ?? 'true') !== 'false',
    rss_token: rssToken,
    dj_sets_youtube_search_fallback:
      (userMap.get('dj_sets_youtube_search_fallback') ?? 'false') === 'true',
    dj_sets_min_duration_min: Math.max(
      10,
      Math.min(
        180,
        Number(userMap.get('dj_sets_min_duration_min') ?? DEFAULT_SETTINGS.dj_sets_min_duration_min) ||
          20,
      ),
    ),
    concert_city: userMap.get('concert_city') || DEFAULT_SETTINGS.concert_city,
    concert_region: userMap.get('concert_region') || DEFAULT_SETTINGS.concert_region,
    concert_country: userMap.get('concert_country') || DEFAULT_SETTINGS.concert_country,
    concerts_feed_url: globalMap.get('concerts_feed_url') || env?.CONCERTS_FEED_URL || '',
  };
}

/**
 * Compatibility wrapper for global sync workers that only need timezone/duration defaults.
 */
export async function getSettings(db: D1Database, env?: Env): Promise<SiteSettings> {
  return getUserSettings(db, 'admin', env);
}

export async function getGlobalSyncSettings(
  db: D1Database,
  env?: Env,
): Promise<{
  timezone: string;
  lookbackDays: number;
  futureDays: number;
  excludeVariousArtists: boolean;
  includeAppearances: boolean;
  djSetsMinDurationMin: number;
  djSetsYoutubeSearchFallback: boolean;
  concertCountries: Array<'NZ' | 'AU'>;
}> {
  const [{ results: userPrefRows }, globalMap] = await Promise.all([
    db
      .prepare(
        `SELECT key, value FROM user_settings
         WHERE key IN ('lookback_days', 'future_days', 'concert_country', 'dj_sets_min_duration_min', 'dj_sets_youtube_search_fallback')`,
      )
      .all<{ key: string; value: string }>()
      .catch(() => ({ results: [] as Array<{ key: string; value: string }> })),
    getRawSettingsMap(db),
  ]);

  let maxLookback = DEFAULT_SETTINGS.lookback_days;
  let maxFuture = DEFAULT_SETTINGS.future_days;
  let minDjDuration = DEFAULT_SETTINGS.dj_sets_min_duration_min;
  let searchFallback = false;
  const countries = new Set<'NZ' | 'AU'>();

  for (const row of userPrefRows) {
    if (row.key === 'lookback_days') {
      const v = Number(row.value);
      if (Number.isFinite(v)) maxLookback = Math.max(maxLookback, v);
    } else if (row.key === 'future_days') {
      const v = Number(row.value);
      if (Number.isFinite(v)) maxFuture = Math.max(maxFuture, v);
    } else if (row.key === 'dj_sets_min_duration_min') {
      const v = Number(row.value);
      if (Number.isFinite(v) && v >= 10) minDjDuration = Math.min(minDjDuration, v);
    } else if (row.key === 'dj_sets_youtube_search_fallback' && row.value === 'true') {
      searchFallback = true;
    } else if (row.key === 'concert_country') {
      const c = row.value.toUpperCase();
      if (c === 'AU' || c === 'NZ') countries.add(c);
    }
  }
  if (countries.size === 0) countries.add('NZ');

  return {
    timezone: globalMap.get('timezone') || env?.DEFAULT_TIMEZONE || DEFAULT_SETTINGS.timezone,
    lookbackDays: Math.min(90, Math.max(45, maxLookback)),
    futureDays: Math.min(180, Math.max(90, maxFuture)),
    excludeVariousArtists: true,
    includeAppearances: true,
    djSetsMinDurationMin: Math.max(10, Math.min(180, minDjDuration)),
    djSetsYoutubeSearchFallback: searchFallback,
    concertCountries: [...countries],
  };
}

export async function syncArtistActiveFlag(db: D1Database, mbid: string): Promise<void> {
  await db
    .prepare(
      `UPDATE artists
       SET active = CASE WHEN EXISTS (SELECT 1 FROM user_artists WHERE artist_mbid = ? AND active = 1) THEN 1 ELSE 0 END
       WHERE mbid = ?`,
    )
    .bind(mbid, mbid)
    .run();
}

export async function syncDjArtistActiveFlag(db: D1Database, djId: string): Promise<void> {
  await db
    .prepare(
      `UPDATE dj_artists
       SET active = CASE WHEN EXISTS (SELECT 1 FROM user_dj_artists WHERE dj_id = ? AND active = 1) THEN 1 ELSE 0 END
       WHERE id = ?`,
    )
    .bind(djId, djId)
    .run();
}

export async function recomputeAllCatalogActiveFlags(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(
      `UPDATE artists
       SET active = CASE WHEN EXISTS (SELECT 1 FROM user_artists WHERE artist_mbid = artists.mbid AND active = 1) THEN 1 ELSE 0 END`,
    ),
    db.prepare(
      `UPDATE dj_artists
       SET active = CASE WHEN EXISTS (SELECT 1 FROM user_dj_artists WHERE dj_id = dj_artists.id AND active = 1) THEN 1 ELSE 0 END`,
    ),
  ]);
}

export interface BlacklistSets {
  artistNames: Set<string>;
  artistMbids: Set<string>;
  releaseIds: Set<string>;
  titleContains: string[];
  videoRejected: Set<string>;
  videoApproved: Set<string>;
  djSetHidden: Set<string>;
  bandSetHidden: Set<string>;
}

export async function getBlacklistSets(db: D1Database, userId = '__global__'): Promise<BlacklistSets> {
  const { results } = await db
    .prepare('SELECT kind, value FROM blacklist WHERE user_id = ?')
    .bind(userId)
    .all<BlacklistRow>();
  const sets: BlacklistSets = {
    artistNames: new Set(),
    artistMbids: new Set(),
    releaseIds: new Set(),
    titleContains: [],
    videoRejected: new Set(),
    videoApproved: new Set(),
    djSetHidden: new Set(),
    bandSetHidden: new Set(),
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
      case 'dj_set_hidden':
        sets.djSetHidden.add(val);
        break;
      case 'band_set_hidden':
        sets.bandSetHidden.add(val);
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
