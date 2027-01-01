import {
  extractFestivalAndEvent,
  isObviouslyExcludedDjVideo,
  parseDjSetMetadata,
  resolveDjSetGenres,
} from '../dj-genres';
import { extractBandFestival, isBandFullSetCandidate } from './band-sets';

export type FullSetDestination = 'dj_sets' | 'band_sets' | 'videos';

export interface SetRoutingContext {
  artistGenreByLower: Map<string, string>;
  djNamesLower: Set<string>;
  trackedDjs: Array<{ name: string; aliases: string[]; defaultGenres: string[] }>;
}

const EXPLICIT_FULL_SET_RE = /\b(?:full\s+show|full\s+set|full\s+concert|full\s+live\s+set|complete\s+set)\b/i;
const DJ_GENRE_RE = /\b(?:electronic|edm|dnb|drum\s*&\s*bass|house|techno|dubstep|trance|hardstyle|bass|uk\s*garage)\b/i;
const DJ_LIVE_CUE_RE =
  /\b(?:live\s+(?:set|in|at|from|@)|dj\s+set|full\s+(?:set|show|concert|live\s+set)|b2b|boiler\s+room|cercle|tomorrowland|ultra|edc|lost\s+lands|coachella)\b/i;

export function classifyFullSetDestination(params: {
  title: string;
  description?: string | null;
  durationSeconds: number | null;
  tags: string[];
  channelName: string;
  matchedArtists: string[];
  artistGenreByLower: Map<string, string>;
  djNamesLower: Set<string>;
}): FullSetDestination {
  const {
    title,
    description,
    durationSeconds,
    tags,
    channelName,
    matchedArtists,
    artistGenreByLower,
    djNamesLower,
  } = params;

  if (durationSeconds !== null && durationSeconds !== undefined) {
    if (durationSeconds < 1200) return 'videos';
  } else if (!EXPLICIT_FULL_SET_RE.test(title)) {
    return 'videos';
  }

  const isDj =
    matchedArtists.some((a) => djNamesLower.has(a.trim().toLowerCase())) ||
    matchedArtists.some((a) => DJ_GENRE_RE.test(artistGenreByLower.get(a.trim().toLowerCase()) || '')) ||
    /\b(?:dj\s+set|b2b)\b/i.test(title);

  if (isDj) {
    if (isObviouslyExcludedDjVideo(title)) return 'videos';
    if (DJ_LIVE_CUE_RE.test(title) || extractFestivalAndEvent(title, channelName).festival !== null) {
      return 'dj_sets';
    }
    return 'videos';
  }

  if (
    isBandFullSetCandidate({
      title,
      description,
      durationSeconds,
      tags,
      sourceKind: 'artist_channel',
      channelName,
    })
  ) {
    return 'band_sets';
  }

  return 'videos';
}

export async function loadSetRoutingContext(db: D1Database): Promise<SetRoutingContext> {
  const [artistsRes, djsRes] = await Promise.all([
    db
      .prepare('SELECT name, genre FROM artists WHERE active = 1')
      .all<{ name: string; genre: string | null }>(),
    db
      .prepare('SELECT name, aliases_json, default_genres_json FROM dj_artists WHERE active = 1')
      .all<{ name: string; aliases_json: string | null; default_genres_json: string | null }>(),
  ]);

  const artistGenreByLower = new Map<string, string>();
  for (const a of artistsRes.results) {
    if (a.name?.trim()) artistGenreByLower.set(a.name.trim().toLowerCase(), a.genre || 'Other');
  }

  const djNamesLower = new Set<string>();
  const trackedDjs: Array<{ name: string; aliases: string[]; defaultGenres: string[] }> = [];
  for (const d of djsRes.results) {
    let aliases: string[] = [];
    let defaultGenres: string[] = [];
    try {
      aliases = JSON.parse(d.aliases_json || '[]') as string[];
    } catch {
      aliases = [];
    }
    try {
      defaultGenres = JSON.parse(d.default_genres_json || '[]') as string[];
    } catch {
      defaultGenres = [];
    }
    if (d.name?.trim()) djNamesLower.add(d.name.trim().toLowerCase());
    for (const al of aliases) {
      if (al?.trim()) djNamesLower.add(al.trim().toLowerCase());
    }
    trackedDjs.push({ name: d.name, aliases, defaultGenres });
  }

  return { artistGenreByLower, djNamesLower, trackedDjs };
}

export function buildRoutedSetInsert(
  db: D1Database,
  destination: 'band_sets' | 'dj_sets',
  video: {
    id: string;
    title: string;
    channelName: string;
    channelId: string;
    publishedAt: string;
    thumbnailUrl: string;
    url: string;
    description?: string | null;
    durationSeconds: number | null;
    matchedArtists: string[];
    tags: string[];
  },
  ctx: SetRoutingContext,
): D1PreparedStatement {
  if (destination === 'band_sets') {
    const festival = extractBandFestival(video.title, video.channelName);
    const genre =
      video.matchedArtists
        .map((n) => ctx.artistGenreByLower.get(n.trim().toLowerCase()))
        .find((g) => g && g !== 'Other') || 'Other';

    return db
      .prepare(
        `INSERT OR IGNORE INTO band_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_artists_json, festival, genre, is_proshot, source_kind
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'artist_channel')`,
      )
      .bind(
        video.id,
        video.title,
        video.channelName,
        video.channelId,
        video.publishedAt,
        video.thumbnailUrl,
        video.url,
        (video.description || '').slice(0, 4000),
        video.durationSeconds,
        JSON.stringify(video.matchedArtists),
        festival,
        genre,
      );
  }

  const description = video.description || '';
  const meta = parseDjSetMetadata({
    title: video.title,
    channelName: video.channelName,
    description,
    trackedDjs: ctx.trackedDjs,
    channelOwnerDjName: video.matchedArtists[0] || null,
  });
  const finalGenres = resolveDjSetGenres({
    title: video.title,
    description,
    tags: video.tags,
    fallbackGenres: meta.fallbackGenres,
  });

  const matchedDjs =
    meta.matchedDjs.length > 0 ? [...new Set(meta.matchedDjs)] : [...new Set(video.matchedArtists)];
  const allArtists = meta.allArtists.length > 0 ? [...new Set(meta.allArtists)] : matchedDjs;

  return db
    .prepare(
      `INSERT OR IGNORE INTO dj_sets (
        id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
        duration_seconds, matched_djs_json, all_artists_json, is_b2b, festival, event_title, stage,
        genres_json, parent_genres_json, genre_source, tags_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      video.id,
      video.title,
      video.channelName,
      video.channelId,
      video.publishedAt,
      video.thumbnailUrl,
      video.url,
      description.slice(0, 4000),
      video.durationSeconds,
      JSON.stringify(matchedDjs),
      JSON.stringify(allArtists),
      meta.isB2b ? 1 : 0,
      meta.festival,
      meta.eventTitle,
      meta.stage,
      JSON.stringify(finalGenres.genres),
      JSON.stringify(finalGenres.parentGenres),
      finalGenres.source,
      JSON.stringify(video.tags),
    );
}
