import { comparableDate, isYearOnlyDate } from '../db';
import { classifyGenreFromTags } from '../genres';
import type { ArtistRow, ReleaseLinks, TrackItem } from '../types';

const MB_ROOT = 'https://musicbrainz.org/ws/2';
export const VARIOUS_ARTISTS_MBID = '89ad4ac3-39f7-470e-963a-56509c546377';
const DATE_RE = /^\d{4}(?:-\d{2})?(?:-\d{2})?$/;

export interface NormalizedRelease {
  id: string;
  title: string;
  artist: string;
  artist_ids: string[];
  watched_artist: string;
  watched_artist_id: string | null;
  release_date: string;
  type: string;
  secondary_types: string[];
  is_live: boolean;
  is_appearance: boolean;
  appearance_track_count: number | null;
  cover_url: string | null;
  musicbrainz_url: string | null;
  links: ReleaseLinks;
  tracklist: TrackItem[];
  edition_id: string | null;
  source: 'musicbrainz' | 'deezer' | 'both';
  genre?: string | null;
}

interface MbArtistCredit {
  id?: string;
  name?: string;
  artist?: { id?: string; name?: string };
}

interface MbReleaseGroup {
  id: string;
  title?: string;
  'first-release-date'?: string;
  'primary-type'?: string;
  'secondary-types'?: string[];
  'artist-credit'?: MbArtistCredit[];
  tags?: Array<{ name?: string; count?: number }>;
  appearance?: boolean;
  appearance_track_count?: number;
}

export function extractArtistCredit(credits?: MbArtistCredit[]): { name: string; ids: string[] } {
  const names: string[] = [];
  const ids: string[] = [];
  for (const c of credits || []) {
    if (!c || typeof c !== 'object') continue;
    const artist = c.artist || c;
    const name = c.name || artist.name;
    if (name) names.push(name);
    if (artist.id) ids.push(artist.id);
  }
  return { name: names.join(' & ') || 'Unknown artist', ids };
}

export function isVariousArtists(artist: string, artistIds: string[]): boolean {
  return artistIds.includes(VARIOUS_ARTISTS_MBID) || artist.trim().toLowerCase() === 'various artists';
}

export function buildBatchedAridQuery(mbids: string[], start: string, end: string): string {
  const clause = mbids.length === 1 ? `arid:${mbids[0]}` : `(${mbids.map((id) => `arid:${id}`).join(' OR ')})`;
  return `${clause} AND firstreleasedate:[${start} TO ${end}]`;
}

export function normalizeMbReleaseGroup(
  group: MbReleaseGroup,
  watchedByMbid: Map<string, ArtistRow>,
  fallbackWatched?: ArtistRow,
): NormalizedRelease | null {
  const releaseDate = group['first-release-date'] || '';
  if (!releaseDate || !DATE_RE.test(releaseDate)) return null;

  const { name: artistName, ids: artistIds } = extractArtistCredit(group['artist-credit']);
  let matchedWatched = fallbackWatched;
  for (const id of artistIds) {
    const found = watchedByMbid.get(id);
    if (found) {
      matchedWatched = found;
      break;
    }
  }
  if (!matchedWatched) return null;

  const rawPrimary = group['primary-type'] || 'Other';
  const primary = rawPrimary.toLowerCase() === 'ep' ? 'EP' : rawPrimary.charAt(0).toUpperCase() + rawPrimary.slice(1).toLowerCase();
  const secondary = (group['secondary-types'] || []).map(
    (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(),
  );

  return {
    id: group.id,
    title: group.title || 'Untitled',
    artist: artistName !== 'Unknown artist' ? artistName : matchedWatched.name,
    artist_ids: artistIds,
    watched_artist: matchedWatched.name,
    watched_artist_id: matchedWatched.mbid,
    release_date: releaseDate,
    type: primary,
    secondary_types: secondary,
    is_live: secondary.includes('Live'),
    is_appearance: Boolean(group.appearance),
    appearance_track_count: group.appearance_track_count ?? null,
    cover_url: `https://coverartarchive.org/release-group/${group.id}/front-250`,
    musicbrainz_url: `https://musicbrainz.org/release-group/${group.id}`,
    links: {},
    tracklist: [],
    edition_id: null,
    source: 'musicbrainz',
    genre: classifyGenreFromTags(group.tags || []),
  };
}

let lastMbRequestAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function mbFetchJson<T>(
  entity: string,
  params: Record<string, string>,
  contact: string,
  retries = 5,
  baseBackoffMs = 2000,
): Promise<T> {
  const qs = new URLSearchParams({ ...params, fmt: 'json' });
  const url = `${MB_ROOT}/${entity}?${qs.toString()}`;

  for (let attempt = 0; attempt < retries; attempt++) {
    const elapsed = Date.now() - lastMbRequestAt;
    if (lastMbRequestAt > 0 && elapsed < 1250) {
      await sleep(1250 - elapsed);
    }

    const res = await fetch(url, {
      headers: {
        'User-Agent': `DropSignal/3.0 (${contact})`,
        Accept: 'application/json',
      },
    });
    lastMbRequestAt = Date.now();

    if (res.ok) {
      return (await res.json()) as T;
    }
    if ((res.status === 429 || res.status === 503 || res.status === 502) && attempt < retries - 1) {
      const retryAfter = Number(res.headers.get('Retry-After') || 0);
      await sleep(Math.max(baseBackoffMs * (attempt + 1), retryAfter * 1000));
      continue;
    }
    throw new Error(`MusicBrainz HTTP ${res.status} on ${entity}`);
  }
  throw new Error(`MusicBrainz request failed on ${entity}`);
}

export interface MbArtistAlias {
  name?: string;
  type?: string | null;
  locale?: string | null;
}

export function extractCleanMbAliases(
  canonicalName: string,
  rawAliases?: MbArtistAlias[],
): string[] {
  if (!rawAliases || rawAliases.length === 0) return [];
  const canonicalLower = canonicalName.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of rawAliases) {
    if (!a?.name) continue;
    if ((a.type || '').trim().toLowerCase() === 'search hint') continue;
    if (a.locale && !/^(?:en|ja)\b/i.test(a.locale.trim())) continue;
    const cleaned = a.name.trim();
    if (cleaned.length < 3) continue;
    const lower = cleaned.toLowerCase();
    if (lower === canonicalLower || seen.has(lower)) continue;
    seen.add(lower);
    out.push(cleaned);
    if (out.length >= 6) break;
  }
  return out;
}

export async function searchMusicBrainzArtists(
  query: string,
  contact: string,
  limit = 8,
): Promise<Array<{ id: string; name: string; disambiguation?: string; country?: string; score?: number; aliases: string[] }>> {
  const escaped = query.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const data = await mbFetchJson<{
    artists?: Array<{
      id: string;
      name: string;
      disambiguation?: string;
      country?: string;
      score?: number;
      aliases?: MbArtistAlias[];
    }>;
  }>('artist', { query: `artist:"${escaped}"`, limit: String(limit) }, contact, 2, 1000);
  return (data.artists || []).map((a) => ({
    id: a.id,
    name: a.name,
    disambiguation: a.disambiguation,
    country: a.country,
    score: a.score,
    aliases: extractCleanMbAliases(a.name, a.aliases),
  }));
}

export async function fetchMusicBrainzArtistAliases(
  mbid: string,
  canonicalName: string,
  contact: string,
): Promise<string[]> {
  const data = await mbFetchJson<{ aliases?: MbArtistAlias[] }>(
    `artist/${encodeURIComponent(mbid)}`,
    { inc: 'aliases' },
    contact,
  );
  return extractCleanMbAliases(canonicalName, data.aliases);
}

/**
 * Fetch primary release groups for up to 25-30 artists in ONE MusicBrainz Lucene request!
 */
export async function fetchBatchedReleaseGroups(
  artists: ArtistRow[],
  start: string,
  end: string,
  contact: string,
  excludeVarious: boolean,
): Promise<NormalizedRelease[]> {
  if (artists.length === 0) return [];
  const byMbid = new Map(artists.map((a) => [a.mbid, a]));
  const query = buildBatchedAridQuery(
    artists.map((a) => a.mbid),
    start,
    end,
  );
  const groups: MbReleaseGroup[] = [];
  let offset = 0;
  for (let page = 0; page < 3; page++) {
    const data = await mbFetchJson<{ 'release-groups'?: MbReleaseGroup[]; count?: number }>(
      'release-group',
      { query, limit: '100', offset: String(offset) },
      contact,
    );
    const batch = data['release-groups'] || [];
    groups.push(...batch);
    offset += batch.length;
    if (batch.length < 100 || offset >= (data.count ?? offset)) break;
  }

  const out: NormalizedRelease[] = [];
  for (const group of groups) {
    const norm = normalizeMbReleaseGroup(group, byMbid);
    if (!norm || isYearOnlyDate(norm.release_date)) continue;
    const comp = comparableDate(norm.release_date);
    if (comp < start || comp > end) continue;
    if (excludeVarious && isVariousArtists(norm.artist, norm.artist_ids)) continue;
    out.push(norm);
  }
  return out;
}

/**
 * Fetch recording appearances for a batch of artists in ONE MusicBrainz Lucene request.
 */
export async function fetchBatchedAppearances(
  artists: ArtistRow[],
  start: string,
  end: string,
  contact: string,
  excludeVarious: boolean,
): Promise<NormalizedRelease[]> {
  if (artists.length === 0) return [];
  const byMbid = new Map(artists.map((a) => [a.mbid, a]));
  const query = buildBatchedAridQuery(
    artists.map((a) => a.mbid),
    start,
    end,
  );

  interface MbRecording {
    id?: string;
    title?: string;
    'first-release-date'?: string;
    'artist-credit'?: MbArtistCredit[];
    releases?: Array<{
      title?: string;
      date?: string;
      'artist-credit'?: MbArtistCredit[];
      'release-group'?: MbReleaseGroup;
    }>;
  }

  const data = await mbFetchJson<{ recordings?: MbRecording[] }>(
    'recording',
    { query, limit: '100' },
    contact,
  );

  const grouped = new Map<string, { group: MbReleaseGroup; watched: ArtistRow; recIds: Set<string> }>();
  for (const rec of data.recordings || []) {
    const recCredit = extractArtistCredit(rec['artist-credit']);
    const watched = recCredit.ids.map((id) => byMbid.get(id)).find(Boolean);
    if (!watched) continue;

    for (const rel of rec.releases || []) {
      const rg = rel['release-group'];
      if (!rg?.id) continue;
      const relCredits = rel['artist-credit'] || [];
      const relIds = new Set(extractArtistCredit(relCredits).ids);
      const isAppearance = relIds.size === 0 || !relIds.has(watched.mbid);

      const existing = grouped.get(rg.id);
      const recIds = existing ? existing.recIds : new Set<string>();
      if (rec.id || rec.title) recIds.add(String(rec.id || rec.title));

      grouped.set(rg.id, {
        watched,
        recIds,
        group: {
          ...rg,
          title: rg.title || rel.title || rec.title || 'Untitled',
          'first-release-date': rg['first-release-date'] || rel.date || rec['first-release-date'] || '',
          'artist-credit': relCredits,
          appearance: existing ? Boolean(existing.group.appearance) && isAppearance : isAppearance,
          appearance_track_count: recIds.size,
        },
      });
    }
  }

  const out: NormalizedRelease[] = [];
  for (const { group, watched } of grouped.values()) {
    const norm = normalizeMbReleaseGroup(group, byMbid, watched);
    if (!norm || isYearOnlyDate(norm.release_date)) continue;
    const comp = comparableDate(norm.release_date);
    if (comp < start || comp > end) continue;
    if (excludeVarious && isVariousArtists(norm.artist, norm.artist_ids)) continue;
    const secLower = new Set(norm.secondary_types.map((s) => s.toLowerCase()));
    if (norm.is_appearance && secLower.has('compilation') && secLower.has('demo')) continue;
    out.push(norm);
  }
  return out;
}

/**
 * Enrich a release group with exact streaming URLs and the most complete official same-day digital edition tracklist.
 */
export async function enrichMusicBrainzRelease(
  rgid: string,
  releaseDate: string,
  contact: string,
): Promise<{ links: ReleaseLinks; edition_id: string | null; tracklist: TrackItem[] }> {
  interface MbReleaseEdition {
    id: string;
    status?: string;
    date?: string;
    country?: string;
    relations?: Array<{ url?: { resource?: string } }>;
    media?: Array<{
      position?: number;
      format?: string;
      title?: string;
      tracks?: Array<{
        number?: string;
        position?: number;
        title?: string;
        length?: number | null;
        recording?: { title?: string; length?: number | null };
      }>;
    }>;
  }

  const data = await mbFetchJson<{ releases?: MbReleaseEdition[] }>(
    'release',
    { 'release-group': rgid, inc: 'url-rels+recordings', limit: '50' },
    contact,
  );
  const editions = data.releases || [];
  const links: ReleaseLinks = {};

  for (const ed of editions) {
    for (const rel of ed.relations || []) {
      const url = rel.url?.resource || '';
      const lower = url.toLowerCase();
      if (lower.includes('open.spotify.com/') && !links.spotify) links.spotify = url;
      else if (lower.includes('music.youtube.com/') && !links.youtube_music) links.youtube_music = url;
      else if ((lower.includes('youtube.com/') || lower.includes('youtu.be/')) && !links.youtube) links.youtube = url;
      else if (lower.includes('deezer.com/') && !links.deezer) links.deezer = url;
    }
  }

  const scored = editions.map((ed) => {
    const media = ed.media || [];
    const tracks = media.flatMap((m) => m.tracks || []);
    const isDigital = media.some((m) => (m.format || '').toLowerCase() === 'digital media');
    return {
      ed,
      isOfficial: ed.status === 'Official',
      hasTracks: tracks.length > 0,
      sameDay: (ed.date || '') === releaseDate,
      isDigital,
      isWorldwide: ed.country === 'XW',
      trackCount: tracks.length,
    };
  });

  scored.sort((a, b) => {
    if (a.isOfficial !== b.isOfficial) return a.isOfficial ? -1 : 1;
    if (a.hasTracks !== b.hasTracks) return a.hasTracks ? -1 : 1;
    if (a.sameDay !== b.sameDay) return a.sameDay ? -1 : 1;
    if (a.isDigital !== b.isDigital) return a.isDigital ? -1 : 1;
    if (a.isWorldwide !== b.isWorldwide) return a.isWorldwide ? -1 : 1;
    return b.trackCount - a.trackCount;
  });

  const chosen = scored[0]?.ed;
  const tracklist: TrackItem[] = [];
  if (chosen) {
    for (const [mIdx, medium] of (chosen.media || []).entries()) {
      const disc = medium.position || mIdx + 1;
      for (const [tIdx, track] of (medium.tracks || []).entries()) {
        tracklist.push({
          disc,
          disc_title: medium.title || '',
          position: String(track.number || track.position || tIdx + 1),
          title: track.title || track.recording?.title || 'Untitled',
          length_ms: track.length ?? track.recording?.length ?? null,
        });
      }
    }
  }

  return { links, edition_id: chosen?.id || null, tracklist };
}
