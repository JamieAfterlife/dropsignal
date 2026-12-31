import { getBlacklistSets, getUserSettings } from '../db';
import type { Env } from '../types';

const LB_ROOT = 'https://api.listenbrainz.org/1';

export interface LbArtistStat {
  artist_name: string;
  artist_mbid?: string | null;
  listen_count: number;
}

interface LbArtistsResponse {
  payload?: {
    artists?: LbArtistStat[];
    total_artist_count?: number;
  };
}

/**
 * Fetch a user's top artists from ListenBrainz (100% free, no API key required,
 * and includes native MusicBrainz artist MBIDs!).
 */
export async function fetchListenBrainzTopArtists(
  username: string,
  range: 'all_time' | 'year' | 'this_year' = 'all_time',
  maxPages = 3,
): Promise<LbArtistStat[]> {
  const cleanUser = username.trim();
  if (!cleanUser) return [];

  const all: LbArtistStat[] = [];
  const count = 500;
  for (let page = 0; page < maxPages; page++) {
    const offset = page * count;
    const url = `${LB_ROOT}/stats/user/${encodeURIComponent(cleanUser)}/artists?range=${range}&count=${count}&offset=${offset}`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'DropSignal/3.0 (https://github.com/JamieAfterlife/new-music-releases)',
      },
    });
    if (res.status === 204 || res.status === 404) break;
    if (!res.ok) {
      throw new Error(`ListenBrainz HTTP ${res.status} for user ${cleanUser}`);
    }
    const data = (await res.json()) as LbArtistsResponse;
    const batch = data.payload?.artists || [];
    all.push(...batch);
    const total = data.payload?.total_artist_count ?? all.length;
    if (batch.length < count || all.length >= total) break;
  }
  return all;
}

export function filterEligibleListenBrainzArtists(
  stats: LbArtistStat[],
  minListens: number,
  blockedNames: Set<string>,
  blockedMbids: Set<string>,
): LbArtistStat[] {
  return stats.filter((a) => {
    if (!a.artist_name || !a.artist_mbid) return false;
    if (Number(a.listen_count || 0) < minListens) return false;
    if (blockedNames.has(a.artist_name.trim().toLowerCase())) return false;
    if (blockedMbids.has(a.artist_mbid.trim().toLowerCase())) return false;
    return true;
  });
}

export async function runListenBrainzSync(
  env: Env,
  userId = 'admin',
): Promise<{ processed: number; found: number }> {
  const settings = await getUserSettings(env.DB, userId, env);
  const username = (settings.listenbrainz_username || '').trim();
  if (!username) {
    return { processed: 0, found: 0 };
  }

  const bl = await getBlacklistSets(env.DB, userId);
  const stats = await fetchListenBrainzTopArtists(username, 'all_time', 3);
  const eligible = filterEligibleListenBrainzArtists(
    stats,
    settings.min_listenbrainz_listens,
    bl.artistNames,
    bl.artistMbids,
  );

  const { results: existingRows } = await env.DB.prepare(
    `SELECT a.mbid, a.name
     FROM user_artists ua
     INNER JOIN artists a ON a.mbid = ua.artist_mbid
     WHERE ua.user_id = ?`,
  )
    .bind(userId)
    .all<{ mbid: string; name: string }>();
  const existingMbids = new Set(existingRows.map((r) => r.mbid));
  const existingNames = new Set(existingRows.map((r) => r.name.trim().toLowerCase()));

  let newlyAdded = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const a of eligible) {
    const mbid = a.artist_mbid!.trim();
    const cleanName = a.artist_name.trim();
    if (!existingMbids.has(mbid) && existingNames.has(cleanName.toLowerCase())) {
      // Avoid adding a second MBID for an artist name already tracked by this user
      continue;
    }
    if (!existingMbids.has(mbid)) {
      newlyAdded++;
      existingMbids.add(mbid);
      existingNames.add(cleanName.toLowerCase());
    }
    const listens = Number(a.listen_count);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO artists (mbid, name, lastfm_scrobbles, lastfm_user, manual_tracking, active)
         VALUES (?, ?, ?, ?, 0, 1)
         ON CONFLICT(mbid) DO UPDATE SET
           active = 1,
           lastfm_scrobbles = MAX(COALESCE(artists.lastfm_scrobbles, 0), excluded.lastfm_scrobbles)`,
      ).bind(mbid, cleanName, listens, `lb:${username}`),
      env.DB.prepare(
        `INSERT INTO user_artists (user_id, artist_mbid, manual_tracking, active, lastfm_scrobbles, lastfm_user)
         VALUES (?, ?, 0, 1, ?, ?)
         ON CONFLICT(user_id, artist_mbid) DO UPDATE SET
           active = 1,
           lastfm_scrobbles = MAX(COALESCE(user_artists.lastfm_scrobbles, 0), excluded.lastfm_scrobbles),
           lastfm_user = excluded.lastfm_user`,
      ).bind(userId, mbid, listens, `lb:${username}`),
    );
  }

  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  return { processed: stats.length, found: newlyAdded };
}
