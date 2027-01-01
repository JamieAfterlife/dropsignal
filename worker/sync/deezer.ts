import type { ArtistRow, ReleaseLinks } from '../types';
import type { NormalizedRelease } from './musicbrainz';

const DEEZER_ROOT = 'https://api.deezer.com';

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export async function resolveDeezerArtistId(artistName: string): Promise<string | null> {
  const url = `${DEEZER_ROOT}/search/artist?q=${encodeURIComponent(artistName)}&limit=5`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const data = (await res.json()) as { data?: Array<{ id: number; name: string; nb_fan?: number }> };
  const target = normalizeName(artistName);
  const exact = (data.data || []).filter((a) => normalizeName(a.name) === target);
  if (exact.length === 0) return null;
  exact.sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
  return String(exact[0].id);
}

function mapDeezerType(recordType?: string): string {
  const t = (recordType || '').toLowerCase();
  if (t === 'album') return 'Album';
  if (t === 'ep') return 'EP';
  if (t === 'single') return 'Single';
  return 'Other';
}

export function sanitizeDeezerCover(url?: string | null): string | null {
  if (!url || /\/images\/cover\/\/+/.test(url)) return null;
  return url;
}

export async function fetchDeezerArtistAlbums(
  artist: ArtistRow,
  deezerId: string,
  startDate: string,
  endDate: string,
): Promise<{ ok: boolean; fetchedAll: boolean; releases: NormalizedRelease[] }> {
  const url = `${DEEZER_ROOT}/artist/${encodeURIComponent(deezerId)}/albums?limit=50`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } }).catch(() => null);
  if (!res || !res.ok) return { ok: false, fetchedAll: false, releases: [] };
  const data = (await res.json()) as {
    data?: Array<{
      id: number;
      title: string;
      link?: string;
      cover_medium?: string;
      cover_big?: string;
      release_date?: string;
      record_type?: string;
    }>;
    next?: string;
    error?: { code?: number; message?: string };
  };
  if (data.error) return { ok: false, fetchedAll: false, releases: [] };

  const out: NormalizedRelease[] = [];
  for (const item of data.data || []) {
    const rDate = item.release_date || '';
    if (!rDate || rDate < startDate || rDate > endDate) continue;
    const type = mapDeezerType(item.record_type);
    if (type === 'Other') continue;
    const cover = sanitizeDeezerCover(item.cover_big) || sanitizeDeezerCover(item.cover_medium);
    out.push({
      id: `deezer:${item.id}`,
      title: item.title,
      artist: artist.name,
      artist_ids: [artist.mbid],
      watched_artist: artist.name,
      watched_artist_id: artist.mbid,
      release_date: rDate,
      type,
      secondary_types: [],
      is_live: /\blive\b/i.test(item.title),
      is_appearance: false,
      appearance_track_count: null,
      cover_url: cover,
      musicbrainz_url: null,
      links: item.link ? { deezer: item.link } : {},
      tracklist: [],
      edition_id: null,
      source: 'deezer',
    });
  }
  return { ok: true, fetchedAll: !data.next, releases: out };
}

export async function fetchDeezerReleasesForArtist(
  artist: ArtistRow,
  deezerId: string,
  startDate: string,
  endDate: string,
): Promise<NormalizedRelease[]> {
  return (await fetchDeezerArtistAlbums(artist, deezerId, startDate, endDate)).releases;
}

export async function isDeezerAlbumDeleted(albumId: string): Promise<boolean> {
  try {
    const res = await fetch(`${DEEZER_ROOT}/album/${encodeURIComponent(albumId)}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { error?: { code?: number } };
    return data?.error?.code === 800;
  } catch {
    return false;
  }
}

const PAREN_FEATURE_RE = /\s*[\(\[]\s*(?:feat\.|ft\.|(?:feat|ft|featuring|with)\b)(?:\([^)]*\)|[^)\]])*[\)\]]/gi;
const PAREN_EDITION_RE =
  /\s*[\(\[](?:super\s+deluxe|deluxe|expanded|explicit|clean|remastered|live|(?:\d+(?:st|nd|rd|th)\s+)?anniversary|special\s+edition|bonus(?:\s+track)?|reissue|collector'?s?\s+edition|complete\s+edition|standard\s+edition|digital\s+edition)[^\)\]]*[\)\]]/gi;
const TRAILING_FEATURE_RE =
  /^(.+?)(?:\s+[-–—]\s*|\s+)(?:(?:feat|ft)\.\s*|(?:featuring\b|feat\b(?!\s+of\b)|(?<!\d\s)ft\b(?!\s+(?:under|deep|high|tall|away|down|up)\b))\s+)\S.*$/i;
const ARTIST_SPLIT_RE = /\s*(?:&|,|\+|\s+feat\.?\s+|\s+ft\.?\s+|\s+featuring\s+|\s+with\s+|\s+[x×]\s+|\s+\/\s+)\s*/i;

function stripTitleQualifiers(title: string): string {
  let clean = title
    .replace(PAREN_FEATURE_RE, '')
    .replace(PAREN_EDITION_RE, '')
    .trim();
  const trailingMatch = TRAILING_FEATURE_RE.exec(clean);
  if (trailingMatch && normalizeName(trailingMatch[1]).length > 0) {
    clean = trailingMatch[1].trim();
  }
  return clean.replace(PAREN_EDITION_RE, '').trim();
}

export function dedupeKey(artist: string, title: string): string {
  return `${normalizeName(artist)}::${normalizeName(stripTitleQualifiers(title))}`;
}

export function releaseDedupeKeys(r: {
  id?: string | null;
  artist: string;
  watchedArtist?: string | null;
  watched_artist?: string | null;
  title: string;
  isLive?: boolean | number | null;
  is_live?: boolean | number | null;
  links?: ReleaseLinks | null;
  links_json?: string | null;
}): string[] {
  const isLive = Boolean(r.isLive ?? r.is_live);
  const suffix = isLive ? ':live' : '';
  const watched = r.watchedArtist ?? r.watched_artist ?? '';
  const candidates = [watched, r.artist, ...r.artist.split(ARTIST_SPLIT_RE)]
    .map((a) => a.trim())
    .filter((a) => a.length >= 2);
  const keys = new Set(candidates.map((a) => `${dedupeKey(a, r.title)}${suffix}`));

  let links: ReleaseLinks = r.links || {};
  if (!r.links && r.links_json) {
    try {
      links = JSON.parse(r.links_json) as ReleaseLinks;
    } catch {
      links = {};
    }
  }
  const deezerIdMatch =
    (r.id && /^deezer:(\d+)$/.exec(r.id)) ||
    (links.deezer && /deezer\.com\/(?:[a-z]{2}\/)?album\/(\d+)/i.exec(links.deezer));
  if (deezerIdMatch?.[1]) {
    keys.add(`deezer-album:${deezerIdMatch[1]}`);
  }
  const spotifyAlbumMatch = links.spotify && /open\.spotify\.com\/album\/([a-zA-Z0-9]+)/i.exec(links.spotify);
  if (spotifyAlbumMatch?.[1]) {
    keys.add(`spotify-album:${spotifyAlbumMatch[1]}`);
  }

  return [...keys];
}

const COVER_ART_ARCHIVE_RE = /^https?:\/\/(?:www\.)?coverartarchive\.org\//i;
const SINGLE_EP_SUFFIX_RE = /\s*-\s*(?:single|ep)\s*$/i;

export function isCoverArtArchiveUrl(url: string | null | undefined): boolean {
  return Boolean(url && COVER_ART_ARCHIVE_RE.test(url));
}

export function pickPreferredCover(
  primary: string | null | undefined,
  secondary: string | null | undefined,
): string | null {
  if (!primary) return secondary || null;
  if (!secondary) return primary;
  if (isCoverArtArchiveUrl(primary) && !isCoverArtArchiveUrl(secondary)) {
    return secondary;
  }
  return primary;
}

export function matchesCoverLookupResult(
  rel: { artist: string; watched_artist?: string | null; title: string },
  hitArtist: string,
  hitTitle: string,
): boolean {
  const expectedTitle = normalizeName(stripTitleQualifiers(rel.title));
  const candidateTitle = normalizeName(stripTitleQualifiers(hitTitle.replace(SINGLE_EP_SUFFIX_RE, '')));
  if (!expectedTitle || !candidateTitle) {
    return false;
  }

  const expectedArtists = [rel.watched_artist || '', rel.artist, ...rel.artist.split(ARTIST_SPLIT_RE)]
    .map((a) => normalizeName(a))
    .filter((a) => a.length >= 2);
  const hitArtists = [hitArtist, ...hitArtist.split(ARTIST_SPLIT_RE)]
    .map((a) => normalizeName(a))
    .filter((a) => a.length >= 2);

  let artistMatched = false;
  for (const exp of expectedArtists) {
    for (const hit of hitArtists) {
      if (exp === hit || (exp.length >= 4 && hit.length >= 4 && (exp.includes(hit) || hit.includes(exp)))) {
        artistMatched = true;
        break;
      }
    }
    if (artistMatched) break;
  }
  if (!artistMatched) return false;

  if (expectedTitle === candidateTitle) return true;
  const prefixedTitle = normalizeName(`${hitArtist} ${expectedTitle}`);
  return Boolean(hitArtist && prefixedTitle === candidateTitle);
}

export async function resolveReleaseCoverUrl(rel: {
  id: string;
  title: string;
  artist: string;
  watched_artist?: string | null;
  links: ReleaseLinks;
}): Promise<string | null> {
  // 1. Spotify oEmbed (if we have a direct album/track URL)
  if (rel.links.spotify && /^https?:\/\/open\.spotify\.com\/(?:album|track)\//i.test(rel.links.spotify)) {
    try {
      const oembedRes = await fetch(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(rel.links.spotify)}`,
        { headers: { Accept: 'application/json' } },
      );
      if (oembedRes.ok) {
        const data = (await oembedRes.json()) as { thumbnail_url?: string };
        if (data.thumbnail_url && data.thumbnail_url.startsWith('https://')) {
          return data.thumbnail_url;
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Deezer direct album lookup
  let deezerAlbumId: string | null = rel.id.startsWith('deezer:') ? rel.id.slice(7) : null;
  if (!deezerAlbumId && rel.links.deezer) {
    const m = /deezer\.com\/(?:[a-z]{2}\/)?album\/(\d+)/i.exec(rel.links.deezer);
    if (m) deezerAlbumId = m[1];
  }
  if (deezerAlbumId) {
    try {
      const dRes = await fetch(`${DEEZER_ROOT}/album/${encodeURIComponent(deezerAlbumId)}`, {
        headers: { Accept: 'application/json' },
      });
      if (dRes.ok) {
        const d = (await dRes.json()) as { cover_big?: string; cover_medium?: string };
        const cover = sanitizeDeezerCover(d.cover_big) || sanitizeDeezerCover(d.cover_medium);
        if (cover) return cover;
      }
    } catch {
      // fall through
    }
  }

  const primaryArtist = (rel.artist.split(ARTIST_SPLIT_RE)[0] || rel.artist || rel.watched_artist || '').trim();
  const cleanTitle = stripTitleQualifiers(rel.title);
  const query = encodeURIComponent(`${primaryArtist} ${cleanTitle}`);

  // 3. Deezer search (album, then track)
  try {
    const albumRes = await fetch(`${DEEZER_ROOT}/search/album?q=${query}&limit=6`, {
      headers: { Accept: 'application/json' },
    });
    if (albumRes.ok) {
      const data = (await albumRes.json()) as {
        data?: Array<{
          title?: string;
          cover_big?: string;
          cover_medium?: string;
          artist?: { name?: string };
        }>;
      };
      for (const item of data.data || []) {
        const cover = sanitizeDeezerCover(item.cover_big) || sanitizeDeezerCover(item.cover_medium);
        if (cover && matchesCoverLookupResult(rel, item.artist?.name || '', item.title || '')) {
          return cover;
        }
      }
    }
  } catch {
    // fall through
  }

  try {
    const trackRes = await fetch(`${DEEZER_ROOT}/search/track?q=${query}&limit=6`, {
      headers: { Accept: 'application/json' },
    });
    if (trackRes.ok) {
      const data = (await trackRes.json()) as {
        data?: Array<{
          title?: string;
          artist?: { name?: string };
          album?: { title?: string; cover_big?: string; cover_medium?: string };
        }>;
      };
      for (const item of data.data || []) {
        const cover = sanitizeDeezerCover(item.album?.cover_big) || sanitizeDeezerCover(item.album?.cover_medium);
        if (!cover) continue;
        const hitArtist = item.artist?.name || '';
        if (
          matchesCoverLookupResult(rel, hitArtist, item.title || '') ||
          matchesCoverLookupResult(rel, hitArtist, item.album?.title || '')
        ) {
          return cover;
        }
      }
    }
  } catch {
    // fall through
  }

  // 4. iTunes Search API (album, then song)
  try {
    const itRes = await fetch(
      `https://itunes.apple.com/search?term=${query}&entity=album&limit=6`,
      { headers: { Accept: 'application/json' } },
    );
    if (itRes.ok) {
      const data = (await itRes.json()) as {
        results?: Array<{ artistName?: string; collectionName?: string; artworkUrl100?: string }>;
      };
      for (const item of data.results || []) {
        if (
          item.artworkUrl100 &&
          matchesCoverLookupResult(rel, item.artistName || '', item.collectionName || '')
        ) {
          return item.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
        }
      }
    }
  } catch {
    // fall through
  }

  try {
    const itSongRes = await fetch(
      `https://itunes.apple.com/search?term=${query}&entity=song&limit=6`,
      { headers: { Accept: 'application/json' } },
    );
    if (itSongRes.ok) {
      const data = (await itSongRes.json()) as {
        results?: Array<{
          artistName?: string;
          trackName?: string;
          collectionName?: string;
          artworkUrl100?: string;
        }>;
      };
      for (const item of data.results || []) {
        if (!item.artworkUrl100) continue;
        const hitArtist = item.artistName || '';
        if (
          matchesCoverLookupResult(rel, hitArtist, item.trackName || '') ||
          matchesCoverLookupResult(rel, hitArtist, item.collectionName || '')
        ) {
          return item.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
        }
      }
    }
  } catch {
    // fall through
  }

  // 5. iTunes JP unfiltered fallback (catches Japan-only & live concert releases)
  try {
    const itJpRes = await fetch(
      `https://itunes.apple.com/search?term=${query}&country=jp&limit=6`,
      { headers: { Accept: 'application/json' } },
    );
    if (itJpRes.ok) {
      const data = (await itJpRes.json()) as {
        results?: Array<{
          artistName?: string;
          trackName?: string;
          collectionName?: string;
          artworkUrl100?: string;
        }>;
      };
      for (const item of data.results || []) {
        if (!item.artworkUrl100) continue;
        const hitArtist = item.artistName || '';
        if (
          matchesCoverLookupResult(rel, hitArtist, item.trackName || '') ||
          matchesCoverLookupResult(rel, hitArtist, item.collectionName || '')
        ) {
          return item.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
        }
      }
    }
  } catch {
    // fall through
  }

  return null;
}
