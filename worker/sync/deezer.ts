import type { ArtistRow } from '../types';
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

export async function fetchDeezerReleasesForArtist(
  artist: ArtistRow,
  deezerId: string,
  startDate: string,
  endDate: string,
): Promise<NormalizedRelease[]> {
  const url = `${DEEZER_ROOT}/artist/${encodeURIComponent(deezerId)}/albums?limit=15`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return [];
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
  };

  const out: NormalizedRelease[] = [];
  for (const item of data.data || []) {
    const rDate = item.release_date || '';
    if (!rDate || rDate < startDate || rDate > endDate) continue;
    const type = mapDeezerType(item.record_type);
    if (type === 'Other') continue;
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
      cover_url: item.cover_big || item.cover_medium || null,
      musicbrainz_url: null,
      links: item.link ? { deezer: item.link } : {},
      tracklist: [],
      edition_id: null,
      source: 'deezer',
    });
  }
  return out;
}

export function dedupeKey(artist: string, title: string): string {
  const cleanTitle = title
    .replace(/\s*[\(\[](?:deluxe|expanded|explicit|clean|remastered|live)[^\)\]]*[\)\]]/gi, '')
    .trim();
  return `${normalizeName(artist)}::${normalizeName(cleanTitle)}`;
}
