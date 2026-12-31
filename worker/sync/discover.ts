import { buildFallbackLinks, getBlacklistSets, getUserSettings } from '../db';
import type { ArtistRow, Env, ReleaseRow } from '../types';
import { resolveDeezerArtistId } from './deezer';
import { searchMusicBrainzArtists } from './musicbrainz';

const DEEZER_ROOT = 'https://api.deezer.com';

export interface DiscoverCard {
  id: string; // release group ID or "deezer:<albumId>"
  itemId: string; // "release:<id>"
  title: string;
  artist: string;
  releaseDate: string;
  type: string;
  coverUrl: string | null;
  previewUrl: string | null;
  previewTrackTitle: string | null;
  previews: Array<{ title: string; url: string }>;
  spotifySearchUrl: string;
  youtubeMusicSearchUrl: string;
  deezerUrl: string | null;
  reason: string;
  isTrackedArtist: boolean;
  genre: string;
}

async function fetchAlbumPreview(
  artist: string,
  title: string,
  knownAlbumId?: string | null,
): Promise<{
  previewUrl: string | null;
  previewTrackTitle: string | null;
  previews: Array<{ title: string; url: string }>;
  deezerUrl: string | null;
  coverUrl: string | null;
}> {
  try {
    let albumId = knownAlbumId || null;
    let deezerUrl: string | null = null;
    let coverUrl: string | null = null;

    if (!albumId) {
      const q = encodeURIComponent(`artist:"${artist}" album:"${title}"`);
      const sRes = await fetch(`${DEEZER_ROOT}/search/album?q=${q}&limit=1`);
      if (sRes.ok) {
        const sd = (await sRes.json()) as {
          data?: Array<{ id: number; link?: string; cover_big?: string; cover_medium?: string }>;
        };
        const hit = sd.data?.[0];
        if (hit?.id) {
          albumId = String(hit.id);
          deezerUrl = hit.link || null;
          coverUrl = hit.cover_big || hit.cover_medium || null;
        }
      }
    }

    if (!albumId) return { previewUrl: null, previewTrackTitle: null, previews: [], deezerUrl, coverUrl };

    const tRes = await fetch(`${DEEZER_ROOT}/album/${albumId}/tracks?limit=20`);
    if (!tRes.ok) return { previewUrl: null, previewTrackTitle: null, previews: [], deezerUrl, coverUrl };
    const td = (await tRes.json()) as {
      data?: Array<{ title?: string; preview?: string }>;
    };
    const previews = (td.data || [])
      .filter((t) => Boolean(t.preview))
      .slice(0, 12)
      .map((t) => ({ title: t.title || 'Track preview', url: t.preview! }));
    return {
      previewUrl: previews[0]?.url || null,
      previewTrackTitle: previews[0]?.title || null,
      previews,
      deezerUrl: deezerUrl || `https://www.deezer.com/album/${albumId}`,
      coverUrl,
    };
  } catch {
    return { previewUrl: null, previewTrackTitle: null, previews: [], deezerUrl: null, coverUrl: null };
  }
}

export async function buildDiscoveryQueue(
  env: Env,
  userId: string,
  limit = 14,
): Promise<DiscoverCard[]> {
  const settings = await getUserSettings(env.DB, userId, env);
  const bl = await getBlacklistSets(env.DB, userId);

  const [artistsRes, ratingsRes, skippedRes, savedRes, recentReleasesRes] = await Promise.all([
    env.DB.prepare(
      `SELECT a.* FROM user_artists ua
       INNER JOIN artists a ON a.mbid = ua.artist_mbid
       WHERE ua.user_id = ? AND ua.active = 1`,
    )
      .bind(userId)
      .all<ArtistRow & { genre?: string | null }>(),
    env.DB.prepare('SELECT item_id, rating FROM ratings WHERE user_id = ?')
      .bind(userId)
      .all<{ item_id: string; rating: number }>(),
    env.DB.prepare("SELECT value FROM blacklist WHERE user_id = ? AND kind = 'discover_skipped'")
      .bind(userId)
      .all<{ value: string }>(),
    env.DB.prepare('SELECT id FROM discover_saved WHERE user_id = ?')
      .bind(userId)
      .all<{ id: string }>(),
    env.DB.prepare(
      `SELECT DISTINCT r.*, COALESCE(NULLIF(r.genre, 'Other'), a.genre, 'Other') AS resolved_genre
       FROM releases r
       INNER JOIN release_artists ra ON ra.release_id = r.id
       INNER JOIN user_artists ua ON ua.artist_mbid = ra.artist_mbid AND ua.user_id = ? AND ua.active = 1
       LEFT JOIN artists a ON a.mbid = r.watched_artist_id
       WHERE r.type IN ('Album', 'EP') AND r.is_appearance = 0
       ORDER BY r.release_date DESC
       LIMIT 120`,
    )
      .bind(userId)
      .all<ReleaseRow & { resolved_genre?: string | null }>(),
  ]);

  const ratedIds = new Set(ratingsRes.results.map((r) => r.item_id));
  const skippedIds = new Set(skippedRes.results.map((r) => r.value));
  const savedIds = new Set(savedRes.results.map((r) => r.id));
  const trackedNames = new Set(artistsRes.results.map((a) => a.name.trim().toLowerCase()));

  // 1. Pick up to 6 unrated recent Albums/EPs from Jamie's tracked artists that have a working 30s preview
  const watchlistCandidates = recentReleasesRes.results
    .filter((r) => {
      const itemId = `release:${r.id}`;
      if (
        ratedIds.has(itemId) ||
        skippedIds.has(r.id) ||
        savedIds.has(r.id) ||
        bl.releaseIds.has(r.id.toLowerCase())
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 24);

  // Shuffle slightly so repeat queues feel fresh
  watchlistCandidates.sort(() => Math.random() - 0.5);

  const resolvedWatchlist = await Promise.all(
    watchlistCandidates.slice(0, 14).map(async (r): Promise<DiscoverCard | null> => {
      const links = { ...buildFallbackLinks(r.artist, r.title), ...JSON.parse(r.links_json || '{}') };
      const knownDz = r.id.startsWith('deezer:') ? r.id.slice(7) : null;
      const preview = await fetchAlbumPreview(r.artist, r.title, knownDz);
      if (!preview.previewUrl) return null;
      return {
        id: r.id,
        itemId: `release:${r.id}`,
        title: r.title,
        artist: r.artist,
        releaseDate: r.release_date,
        type: r.type,
        coverUrl: r.cover_url || preview.coverUrl,
        previewUrl: preview.previewUrl,
        previewTrackTitle: preview.previewTrackTitle,
        previews: preview.previews,
        spotifySearchUrl: links.spotify || links.spotify_search || '',
        youtubeMusicSearchUrl: links.youtube_music || links.youtube_music_search || '',
        deezerUrl: links.deezer || preview.deezerUrl,
        reason: 'New from your watchlist',
        isTrackedArtist: true,
        genre: r.resolved_genre || r.genre || 'Other',
      };
    }),
  );

  const watchlistCards = resolvedWatchlist.filter((c): c is DiscoverCard => c !== null).slice(0, 6);

  // 2. Pick 4 seed artists (preferring 4-5 star liked artists + top scrobbled artists)
  const likedNames = new Set<string>();
  const releaseById = new Map(recentReleasesRes.results.map((r) => [`release:${r.id}`, r]));
  for (const r of ratingsRes.results) {
    if (r.rating >= 4) {
      const rel = releaseById.get(r.item_id);
      if (rel) likedNames.add(rel.watched_artist.toLowerCase());
    }
  }

  const seedPool = [...artistsRes.results]
    .filter((a) => !settings.exclude_various_artists || a.name.toLowerCase() !== 'various artists')
    .sort((a, b) => {
      const aLiked = likedNames.has(a.name.toLowerCase()) ? 1 : 0;
      const bLiked = likedNames.has(b.name.toLowerCase()) ? 1 : 0;
      if (aLiked !== bLiked) return bLiked - aLiked;
      return (b.lastfm_scrobbles || 0) - (a.lastfm_scrobbles || 0);
    })
    .slice(0, 40)
    .sort(() => Math.random() - 0.5)
    .slice(0, 4);

  // Fetch Deezer related artists for those 4 seeds
  const relatedMap = new Map<string, { id: string; name: string; seedName: string; seedGenre: string }>();
  await Promise.allSettled(
    seedPool.map(async (seed) => {
      const dzId = seed.deezer_id || (await resolveDeezerArtistId(seed.name));
      if (!dzId) return;
      const res = await fetch(`${DEEZER_ROOT}/artist/${dzId}/related?limit=15`);
      if (!res.ok) return;
      const data = (await res.json()) as { data?: Array<{ id: number; name: string }> };
      for (const rel of data.data || []) {
        const low = rel.name.trim().toLowerCase();
        if (trackedNames.has(low) || bl.artistNames.has(low)) continue;
        if (!relatedMap.has(low)) {
          relatedMap.set(low, {
            id: String(rel.id),
            name: rel.name.trim(),
            seedName: seed.name,
            seedGenre: seed.genre || 'Other',
          });
        }
      }
    }),
  );

  const pickedRelated = [...relatedMap.values()].sort(() => Math.random() - 0.5).slice(0, 10);
  const discoveryCards: DiscoverCard[] = [];

  await Promise.allSettled(
    pickedRelated.map(async (relArtist) => {
      const aRes = await fetch(`${DEEZER_ROOT}/artist/${relArtist.id}/albums?limit=6`);
      if (!aRes.ok) return;
      const aData = (await aRes.json()) as {
        data?: Array<{
          id: number;
          title: string;
          link?: string;
          cover_big?: string;
          cover_medium?: string;
          release_date?: string;
          record_type?: string;
        }>;
      };
      const album = (aData.data || []).find(
        (alb) =>
          (alb.record_type === 'album' || alb.record_type === 'ep') &&
          !skippedIds.has(`deezer:${alb.id}`) &&
          !savedIds.has(`deezer:${alb.id}`) &&
          !ratedIds.has(`release:deezer:${alb.id}`),
      );
      if (!album) return;
      const preview = await fetchAlbumPreview(relArtist.name, album.title, String(album.id));
      if (!preview.previewUrl) return; // Ensure discovered cards always have a 30s preview!

      const links = buildFallbackLinks(relArtist.name, album.title);
      discoveryCards.push({
        id: `deezer:${album.id}`,
        itemId: `release:deezer:${album.id}`,
        title: album.title,
        artist: relArtist.name,
        releaseDate: album.release_date || '',
        type: album.record_type === 'ep' ? 'EP' : 'Album',
        coverUrl: album.cover_big || album.cover_medium || null,
        previewUrl: preview.previewUrl,
        previewTrackTitle: preview.previewTrackTitle,
        previews: preview.previews,
        spotifySearchUrl: links.spotify_search || '',
        youtubeMusicSearchUrl: links.youtube_music_search || '',
        deezerUrl: album.link || preview.deezerUrl,
        reason: `Similar to ${relArtist.seedName}`,
        isTrackedArtist: false,
        genre: relArtist.seedGenre,
      });
    }),
  );

  // Interleave watchlist + discovery cards cleanly
  const queue: DiscoverCard[] = [];
  const maxLen = Math.max(watchlistCards.length, discoveryCards.length);
  for (let i = 0; i < maxLen; i++) {
    if (discoveryCards[i]) queue.push(discoveryCards[i]);
    if (watchlistCards[i]) queue.push(watchlistCards[i]);
  }
  return queue.slice(0, limit);
}

export async function trackDiscoveredArtist(
  env: Env,
  userId: string,
  artistName: string,
): Promise<{ ok: boolean; mbid?: string; name?: string }> {
  const contact = env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
  const results = await searchMusicBrainzArtists(artistName, contact, 3);
  const best = results[0];
  if (!best?.id) return { ok: false };

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO artists (mbid, name, manual_tracking, active)
       VALUES (?, ?, 1, 1)
       ON CONFLICT(mbid) DO UPDATE SET active = 1`,
    ).bind(best.id, best.name),
    env.DB.prepare(
      `INSERT INTO user_artists (user_id, artist_mbid, manual_tracking, active)
       VALUES (?, ?, 1, 1)
       ON CONFLICT(user_id, artist_mbid) DO UPDATE SET active = 1, manual_tracking = 1`,
    ).bind(userId, best.id),
  ]);

  return { ok: true, mbid: best.id, name: best.name };
}
