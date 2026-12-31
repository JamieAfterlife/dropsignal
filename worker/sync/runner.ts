import {
  addDaysIso,
  fetchExistingIds,
  fetchVideoBlacklistForIds,
  getSettings,
  getSettingValue,
  localDateIso,
} from '../db';
import { classifyGenreFromTags } from '../genres';
import type { ArtistRow, Env, VideoSourceRow } from '../types';
import {
  fetchDeezerArtistAlbums,
  fetchDeezerReleasesForArtist,
  isDeezerAlbumDeleted,
  pickPreferredCover,
  releaseDedupeKeys,
  resolveDeezerArtistId,
} from './deezer';
import {
  enrichMusicBrainzRelease,
  fetchBatchedAppearances,
  fetchBatchedReleaseGroups,
  mbFetchJson,
  type NormalizedRelease,
} from './musicbrainz';
import { runListenBrainzSync } from './listenbrainz';
import {
  AU_CONCERT_BATCH_JOBS,
  CONCERT_BATCH_JOBS,
  type ConcertBatchJob,
  NZ_CONCERT_BATCH_JOBS,
  runConcertsSync,
} from './concerts';
import { runBandSetsBatch } from './band-sets';
import { runDjSetsBatch, runDjSetsSearchFallback } from './dj-sets';
import { discoverYoutubeChannelsFromMusicBrainz, resolveYoutubeChannelHandle } from './youtube-discovery';
import { scanYoutubeBatchDetailed } from './youtube';
import { sendDropPushNotifications } from '../push';

async function upsertReleases(db: D1Database, releases: NormalizedRelease[]): Promise<number> {
  if (releases.length === 0) return 0;
  const now = new Date().toISOString();
  let inserted = 0;

  // Load recent release keys to avoid Deezer/MusicBrainz duplicates
  type ExistingRelease = {
    id: string;
    artist: string;
    watched_artist: string;
    title: string;
    is_live: number;
    source: string;
    links_json: string;
    cover_url: string | null;
    genre: string | null;
    musicbrainz_url: string | null;
    tracklist_json: string | null;
  };
  const { results: existing } = await db
    .prepare(
      'SELECT id, artist, watched_artist, title, is_live, source, links_json, cover_url, genre, musicbrainz_url, tracklist_json FROM releases WHERE release_date >= ?',
    )
    .bind(addDaysIso(now.slice(0, 10), -60))
    .all<ExistingRelease>();

  const isDeezerRow = (r: { id: string; source: string }): boolean =>
    r.id.startsWith('deezer:') || r.source === 'deezer';

  const existingById = new Map<string, ExistingRelease>(existing.map((r) => [r.id, r]));
  const existingByKey = new Map<string, ExistingRelease>();
  for (const row of existing) {
    for (const k of releaseDedupeKeys(row)) {
      const prev = existingByKey.get(k);
      if (!prev || (isDeezerRow(prev) && !isDeezerRow(row))) {
        existingByKey.set(k, row);
      }
    }
  }

  const statements: D1PreparedStatement[] = [];
  for (const r of releases) {
    const keys = releaseDedupeKeys(r);
    const matched = existingById.get(r.id) || keys.map((k) => existingByKey.get(k)).find(Boolean);

    if (matched) {
      // Merge links & upgrade cover/source if needed; skip write if nothing changed
      const prevLinksStr = matched.links_json || '{}';
      const prevLinks = JSON.parse(prevLinksStr);
      const mergedLinks = { ...prevLinks, ...r.links };
      const mergedLinksStr = JSON.stringify(mergedLinks);
      const mergedSource = matched.source !== r.source ? 'both' : matched.source;
      const mergedCover = pickPreferredCover(matched.cover_url, r.cover_url);
      const mergedGenre = r.genre || matched.genre || null;
      const upgradeFromDeezer = matched.source === 'deezer' && r.source === 'musicbrainz';
      const mergedTitle = upgradeFromDeezer ? r.title : matched.title;
      const mergedArtist = upgradeFromDeezer ? r.artist : matched.artist;
      const mergedMbUrl = upgradeFromDeezer ? matched.musicbrainz_url || r.musicbrainz_url : matched.musicbrainz_url;
      const prevTracklistEmpty = !matched.tracklist_json || matched.tracklist_json === '[]';
      const shouldUpgradeTracklist = upgradeFromDeezer && prevTracklistEmpty && r.tracklist.length > 0;
      const mergedTracklistJson = shouldUpgradeTracklist ? JSON.stringify(r.tracklist) : matched.tracklist_json || '[]';

      if (
        !upgradeFromDeezer &&
        mergedLinksStr === prevLinksStr &&
        mergedSource === matched.source &&
        mergedCover === matched.cover_url &&
        mergedGenre === (matched.genre || null)
      ) {
        for (const k of keys) {
          if (!existingByKey.has(k)) existingByKey.set(k, matched);
        }
        continue;
      }

      if (upgradeFromDeezer) {
        statements.push(
          db
            .prepare(
              'UPDATE releases SET title = ?, artist = ?, links_json = ?, source = ?, cover_url = COALESCE(?, cover_url), genre = COALESCE(?, genre), musicbrainz_url = COALESCE(musicbrainz_url, ?), tracklist_json = ? WHERE id = ?',
            )
            .bind(
              mergedTitle,
              mergedArtist,
              mergedLinksStr,
              mergedSource,
              mergedCover,
              r.genre || null,
              r.musicbrainz_url,
              mergedTracklistJson,
              matched.id,
            ),
        );
      } else {
        statements.push(
          db
            .prepare(
              'UPDATE releases SET links_json = ?, source = ?, cover_url = COALESCE(?, cover_url), genre = COALESCE(?, genre) WHERE id = ?',
            )
            .bind(mergedLinksStr, mergedSource, mergedCover, r.genre || null, matched.id),
        );
      }

      // Update in-memory entry so subsequent items in this batch see the merged state
      matched.title = mergedTitle;
      matched.artist = mergedArtist;
      matched.links_json = mergedLinksStr;
      matched.source = mergedSource;
      matched.cover_url = mergedCover;
      matched.genre = mergedGenre;
      matched.musicbrainz_url = mergedMbUrl;
      matched.tracklist_json = mergedTracklistJson;
      for (const k of keys) existingByKey.set(k, matched);
      continue;
    }

    inserted++;
    const newRow: ExistingRelease = {
      id: r.id,
      artist: r.artist,
      watched_artist: r.watched_artist,
      title: r.title,
      is_live: r.is_live ? 1 : 0,
      source: r.source,
      links_json: JSON.stringify(r.links),
      cover_url: r.cover_url,
      genre: r.genre || null,
      musicbrainz_url: r.musicbrainz_url,
      tracklist_json: JSON.stringify(r.tracklist),
    };
    existingById.set(r.id, newRow);
    for (const k of keys) existingByKey.set(k, newRow);

    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO releases (
            id, title, artist, artist_ids_json, watched_artist, watched_artist_id,
            release_date, type, secondary_types_json, is_live, is_appearance,
            appearance_track_count, cover_url, musicbrainz_url, links_json,
            tracklist_json, edition_id, source, genre, first_seen_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          r.id,
          r.title,
          r.artist,
          JSON.stringify(r.artist_ids),
          r.watched_artist,
          r.watched_artist_id,
          r.release_date,
          r.type,
          JSON.stringify(r.secondary_types),
          r.is_live ? 1 : 0,
          r.is_appearance ? 1 : 0,
          r.appearance_track_count,
          r.cover_url,
          r.musicbrainz_url,
          JSON.stringify(r.links),
          JSON.stringify(r.tracklist),
          r.edition_id,
          r.source,
          r.genre || null,
          now,
        ),
    );
  }

  for (let i = 0; i < statements.length; i += 40) {
    await db.batch(statements.slice(i, i + 40));
  }
  return inserted;
}

/**
 * Rolling MusicBrainz sync: processes up to 100 artists per call in polite 20-artist Lucene batches
 * (5 primary + 5 appearance requests, throttled at 1.1s so MusicBrainz never 503s).
 */
export async function runMusicBrainzBatch(
  env: Env,
  limitArtists = 60,
  opts?: { includeRemaining?: boolean; staleHours?: number },
): Promise<{ processed: number; found: number; remaining: number }> {
  const settings = await getSettings(env.DB, env);
  const contact = env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
  const today = localDateIso(new Date(), settings.timezone);
  const start = addDaysIso(today, -settings.lookback_days);
  const end = addDaysIso(today, settings.future_days);

  const staleFilter = opts?.staleHours ? 'AND (mb_checked_at IS NULL OR mb_checked_at < ?)' : '';
  const stmt = env.DB.prepare(
    `SELECT * FROM artists
     WHERE active = 1
       AND (manual_tracking = 1 OR spotify_id IS NOT NULL OR lastfm_scrobbles IS NULL OR lastfm_scrobbles >= ?)
       ${staleFilter}
     ORDER BY mb_checked_at ASC
     LIMIT ?`,
  );
  const { results: artists } = opts?.staleHours
    ? await stmt
        .bind(
          settings.min_lastfm_scrobbles,
          new Date(Date.now() - opts.staleHours * 3600_000).toISOString(),
          limitArtists,
        )
        .all<ArtistRow>()
    : await stmt.bind(settings.min_lastfm_scrobbles, limitArtists).all<ArtistRow>();

  if (artists.length === 0) return { processed: 0, found: 0, remaining: 0 };

  const discovered = new Map<string, NormalizedRelease>();
  const succeededArtists: ArtistRow[] = [];
  const batchSize = 15;

  for (let i = 0; i < artists.length; i += batchSize) {
    const chunk = artists.slice(i, i + batchSize);
    let primaryOk = false;
    try {
      const primary = await fetchBatchedReleaseGroups(
        chunk,
        start,
        end,
        contact,
        settings.exclude_various_artists,
      );
      for (const r of primary) discovered.set(r.id, r);
      primaryOk = true;
    } catch (err) {
      console.error('MB primary batch error:', err);
    }

    if (settings.include_appearances) {
      try {
        const apps = await fetchBatchedAppearances(
          chunk,
          start,
          end,
          contact,
          settings.exclude_various_artists,
        );
        for (const r of apps) {
          const prev = discovered.get(r.id);
          if (prev) {
            prev.is_appearance = prev.is_appearance && r.is_appearance;
          } else {
            discovered.set(r.id, r);
          }
        }
      } catch (err) {
        console.error('MB appearance batch error:', err);
      }
    }

    if (primaryOk) {
      succeededArtists.push(...chunk);
    }
  }

  // Enrich up to 4 newly discovered releases with exact links + tracklists
  const list = [...discovered.values()];
  const existingReleaseIds = await fetchExistingIds(
    env.DB,
    'releases',
    list.map((r) => r.id),
  );
  const toEnrich = list.filter((rel) => !existingReleaseIds.has(rel.id)).slice(0, 4);
  for (const rel of toEnrich) {
    try {
      const meta = await enrichMusicBrainzRelease(rel.id, rel.release_date, contact);
      rel.links = { ...rel.links, ...meta.links };
      rel.edition_id = meta.edition_id;
      rel.tracklist = meta.tracklist;
    } catch {
      // Non-fatal; fallback search links always work
    }
  }

  const found = await upsertReleases(env.DB, list);
  const now = new Date().toISOString();

  // Backfill MusicBrainz artist genres in 1-2 batched requests for any artists missing a genre
  const missingGenre = artists.filter((a) => !(a as ArtistRow & { genre?: string | null }).genre);
  for (let i = 0; i < missingGenre.length; i += 25) {
    const chunk = missingGenre.slice(i, i + 25);
    try {
      const q = chunk.map((a) => `arid:${a.mbid}`).join(' OR ');
      const data = await mbFetchJson<{
        artists?: Array<{ id: string; tags?: Array<{ name?: string; count?: number }> }>;
      }>('artist', { query: q, limit: '100' }, contact, 2);
      const gStmts: D1PreparedStatement[] = [];
      for (const mbArtist of data.artists || []) {
        const g = classifyGenreFromTags(mbArtist.tags || []);
        if (g) {
          gStmts.push(env.DB.prepare('UPDATE artists SET genre = ? WHERE mbid = ?').bind(g, mbArtist.id));
        }
      }
      if (gStmts.length > 0) await env.DB.batch(gStmts);
    } catch {
      // Non-fatal
    }
  }

  const markChecked = succeededArtists.map((a) =>
    env.DB.prepare('UPDATE artists SET mb_checked_at = ? WHERE mbid = ?').bind(now, a.mbid),
  );
  for (let i = 0; i < markChecked.length; i += 40) {
    await env.DB.batch(markChecked.slice(i, i + 40));
  }

  let remaining = 0;
  if (opts?.includeRemaining) {
    const staleCutoff = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    const rem = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM artists
       WHERE active = 1
         AND (manual_tracking = 1 OR spotify_id IS NOT NULL OR lastfm_scrobbles IS NULL OR lastfm_scrobbles >= ?)
         AND (mb_checked_at IS NULL OR mb_checked_at < ?)`,
    )
      .bind(settings.min_lastfm_scrobbles, staleCutoff)
      .first<{ c: number }>();
    remaining = rem?.c ?? 0;
  }

  return { processed: succeededArtists.length, found, remaining };
}

/**
 * Rolling Deezer fast-path sync: checks 18 artists concurrently per tick (~20-35 subrequests).
 */
export async function runDeezerBatch(
  env: Env,
  limitArtists = 18,
  opts?: { staleHours?: number },
): Promise<{ processed: number; found: number }> {
  const settings = await getSettings(env.DB, env);
  const today = localDateIso(new Date(), settings.timezone);
  const start = addDaysIso(today, -settings.lookback_days);
  const end = addDaysIso(today, settings.future_days);

  const staleFilter = opts?.staleHours ? 'AND (deezer_checked_at IS NULL OR deezer_checked_at < ?)' : '';
  const stmt = env.DB.prepare(
    `SELECT * FROM artists
     WHERE active = 1
       AND (manual_tracking = 1 OR spotify_id IS NOT NULL OR lastfm_scrobbles IS NULL OR lastfm_scrobbles >= ?)
       ${staleFilter}
     ORDER BY deezer_checked_at ASC
     LIMIT ?`,
  );
  const { results: artists } = opts?.staleHours
    ? await stmt
        .bind(
          settings.min_lastfm_scrobbles,
          new Date(Date.now() - opts.staleHours * 3600_000).toISOString(),
          limitArtists,
        )
        .all<ArtistRow>()
    : await stmt.bind(settings.min_lastfm_scrobbles, limitArtists).all<ArtistRow>();

  if (artists.length === 0) return { processed: 0, found: 0 };

  const allReleases: NormalizedRelease[] = [];
  const updates: D1PreparedStatement[] = [];
  const succeeded = new Map<string, { fetchedAll: boolean; returnedIds: Set<string> }>();
  const now = new Date().toISOString();

  await Promise.allSettled(
    artists.map(async (artist) => {
      let deezerId = artist.deezer_id;
      if (!deezerId) {
        deezerId = await resolveDeezerArtistId(artist.name);
        if (deezerId) {
          updates.push(
            env.DB.prepare('UPDATE artists SET deezer_id = ?, deezer_checked_at = ? WHERE mbid = ?').bind(
              deezerId,
              now,
              artist.mbid,
            ),
          );
        } else {
          updates.push(
            env.DB.prepare('UPDATE artists SET deezer_checked_at = ? WHERE mbid = ?').bind(now, artist.mbid),
          );
          return;
        }
      } else {
        updates.push(
          env.DB.prepare('UPDATE artists SET deezer_checked_at = ? WHERE mbid = ?').bind(now, artist.mbid),
        );
      }

      const res = await fetchDeezerArtistAlbums(artist, deezerId, start, end);
      if (res.ok) {
        succeeded.set(artist.mbid, {
          fetchedAll: res.fetchedAll,
          returnedIds: new Set(res.releases.map((r) => r.id)),
        });
        allReleases.push(...res.releases);
      }
    }),
  );

  const found = await upsertReleases(env.DB, allReleases);

  // Prune unrated Deezer-only releases that were removed from Deezer (e.g. spam uploads returning code 800)
  if (succeeded.size > 0) {
    const mbids = [...succeeded.keys()];
    const placeholders = mbids.map(() => '?').join(', ');
    const { results: storedDeezer } = await env.DB.prepare(
      `SELECT r.id, r.watched_artist_id
       FROM releases r
       LEFT JOIN ratings rt ON rt.item_id = 'release:' || r.id
       WHERE r.source = 'deezer'
         AND r.id LIKE 'deezer:%'
         AND r.release_date >= ?
         AND r.release_date <= ?
         AND rt.item_id IS NULL
         AND r.watched_artist_id IN (${placeholders})`,
    )
      .bind(start, end, ...mbids)
      .all<{ id: string; watched_artist_id: string }>()
      .catch(() => ({ results: [] as Array<{ id: string; watched_artist_id: string }> }));

    const toDelete: string[] = [];
    let verifyCount = 0;
    for (const row of storedDeezer) {
      const info = succeeded.get(row.watched_artist_id);
      if (!info || info.returnedIds.has(row.id)) continue;
      if (info.fetchedAll) {
        toDelete.push(row.id);
      } else if (verifyCount < 5) {
        const albumId = row.id.slice('deezer:'.length);
        verifyCount++;
        if (await isDeezerAlbumDeleted(albumId)) {
          toDelete.push(row.id);
        }
      }
    }
    if (toDelete.length > 0) {
      const delStmts = toDelete.map((id) => env.DB.prepare('DELETE FROM releases WHERE id = ?').bind(id));
      for (let i = 0; i < delStmts.length; i += 40) {
        await env.DB.batch(delStmts.slice(i, i + 40));
      }
    }
  }

  for (let i = 0; i < updates.length; i += 40) {
    await env.DB.batch(updates.slice(i, i + 40));
  }
  return { processed: artists.length, found };
}

/**
 * Rolling YouTube RSS-first sync: scans up to 24 channels per tick (0 API quota for RSS!).
 */
export async function runYoutubeBatch(
  env: Env,
  limitChannels = 24,
  opts?: { includeRemaining?: boolean; staleHours?: number },
): Promise<{ processed: number; found: number; remaining: number }> {
  const youtubeApiKey = env.YOUTUBE_API_KEY || (await getSettingValue(env.DB, 'youtube_api_key')) || undefined;

  // Auto-resolve up to 3 enabled @handle video_sources rows into real UC... IDs
  // so legacy handle entries never stall the sync progress counter.
  const unresolvedHandles = await env.DB.prepare(
    "SELECT * FROM video_sources WHERE enabled = 1 AND channel_id NOT LIKE 'UC%' LIMIT 3",
  )
    .all<VideoSourceRow>()
    .catch(() => ({ results: [] as VideoSourceRow[] }));
  if (unresolvedHandles.results.length > 0) {
    const fixStmts: D1PreparedStatement[] = [];
    for (const row of unresolvedHandles.results) {
      const resolved = await resolveYoutubeChannelHandle(row.handle || row.channel_id, youtubeApiKey).catch(() => null);
      if (!resolved?.channelId || !resolved.channelId.startsWith('UC')) continue;
      fixStmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO video_sources (
            channel_id, handle, kind, artist_names_json, enabled, discovered, status, channel_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          resolved.channelId,
          resolved.handle || row.handle || row.channel_id,
          row.kind,
          row.artist_names_json,
          row.enabled,
          row.discovered,
          row.status,
          resolved.channelName || row.channel_name || null,
        ),
        env.DB.prepare('DELETE FROM video_sources WHERE channel_id = ?').bind(row.channel_id),
      );
    }
    if (fixStmts.length > 0) await env.DB.batch(fixStmts);
  }

  const staleFilter = opts?.staleHours ? 'AND (last_checked_at IS NULL OR last_checked_at < ?)' : '';
  const stmt = env.DB.prepare(
    `SELECT * FROM video_sources
     WHERE enabled = 1 AND channel_id LIKE 'UC%'
       ${staleFilter}
     ORDER BY last_checked_at ASC
     LIMIT ?`,
  );
  const { results: sources } = opts?.staleHours
    ? await stmt
        .bind(new Date(Date.now() - opts.staleHours * 3600_000).toISOString(), limitChannels)
        .all<VideoSourceRow>()
    : await stmt.bind(limitChannels).all<VideoSourceRow>();

  if (sources.length === 0) return { processed: 0, found: 0, remaining: 0 };

  const hasNonArtistSource = sources.some((s) => s.kind !== 'artist');
  const { results: trackedArtists } = hasNonArtistSource
    ? await env.DB.prepare('SELECT name, aliases_json FROM artists WHERE active = 1').all<
        Pick<ArtistRow, 'name' | 'aliases_json'>
      >()
    : await env.DB.prepare(
        "SELECT name, aliases_json FROM artists WHERE active = 1 AND aliases_json IS NOT NULL AND aliases_json != '[]'",
      ).all<Pick<ArtistRow, 'name' | 'aliases_json'>>();

  const { videos, checkedChannelIds, existingVideoIds: existingSet } = await scanYoutubeBatchDetailed(
    sources,
    trackedArtists,
    new Set(),
    new Set(),
    new Set(),
    youtubeApiKey,
    {
      subrequestBudget: 42,
      resolveVideoState: async (candidateIds) => {
        const [existingIds, bl] = await Promise.all([
          fetchExistingIds(env.DB, 'videos', candidateIds),
          fetchVideoBlacklistForIds(env.DB, candidateIds),
        ]);
        return { existingIds, approvedIds: bl.approved, rejectedIds: bl.rejected };
      },
    },
  );

  const statements: D1PreparedStatement[] = [];
  let newlyFound = 0;
  for (const v of videos) {
    if (!existingSet.has(v.id)) newlyFound++;
    statements.push(
      env.DB.prepare(
        `INSERT INTO videos (
          id, title, channel_name, channel_id, published_at, thumbnail_url,
          url, matched_artists_json, status, duration_seconds, tags_json, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          thumbnail_url = excluded.thumbnail_url,
          matched_artists_json = excluded.matched_artists_json,
          duration_seconds = COALESCE(excluded.duration_seconds, videos.duration_seconds),
          tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE videos.tags_json END`,
      ).bind(
        v.id,
        v.title,
        v.channel_name,
        v.channel_id,
        v.published_at,
        v.thumbnail_url,
        v.url,
        JSON.stringify(v.matched_artists),
        v.status,
        v.duration_seconds,
        JSON.stringify(v.tags),
        v.reason,
      ),
    );
  }

  const now = new Date().toISOString();
  const checkedSet = new Set(checkedChannelIds);
  for (const s of sources) {
    if (!checkedSet.has(s.channel_id)) continue;
    statements.push(
      env.DB.prepare('UPDATE video_sources SET last_checked_at = ? WHERE channel_id = ?').bind(now, s.channel_id),
    );
  }

  for (let i = 0; i < statements.length; i += 40) {
    await env.DB.batch(statements.slice(i, i + 40));
  }
  return {
    processed: checkedChannelIds.length,
    found: newlyFound,
    remaining: opts?.includeRemaining ? await countStaleChannels(env.DB) : 0,
  };
}

async function countStaleChannels(db: D1Database): Promise<number> {
  const staleCutoff = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  const rem = await db
    .prepare(
      "SELECT COUNT(*) AS c FROM video_sources WHERE enabled = 1 AND channel_id LIKE 'UC%' AND (last_checked_at IS NULL OR last_checked_at < ?)",
    )
    .bind(staleCutoff)
    .first<{ c: number }>();
  return rem?.c ?? 0;
}

/**
 * Instant single-artist scan (runs in <2s when you add an artist from your phone!).
 */
export async function syncSingleArtist(env: Env, artist: ArtistRow): Promise<{ found: number }> {
  const settings = await getSettings(env.DB, env);
  const contact = env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
  const today = localDateIso(new Date(), settings.timezone);
  const start = addDaysIso(today, -settings.lookback_days);
  const end = addDaysIso(today, settings.future_days);

  const releases: NormalizedRelease[] = [];
  const [mbRes, dzId] = await Promise.all([
    fetchBatchedReleaseGroups([artist], start, end, contact, settings.exclude_various_artists).catch(() => []),
    artist.deezer_id ? Promise.resolve(artist.deezer_id) : resolveDeezerArtistId(artist.name).catch(() => null),
  ]);
  releases.push(...mbRes);

  if (dzId) {
    const dzRes = await fetchDeezerReleasesForArtist(artist, dzId, start, end).catch(() => []);
    releases.push(...dzRes);
  }

  const found = await upsertReleases(env.DB, releases);
  const now = new Date().toISOString();
  await env.DB.prepare(
    'UPDATE artists SET mb_checked_at = ?, deezer_checked_at = ?, deezer_id = COALESCE(?, deezer_id) WHERE mbid = ?',
  )
    .bind(now, now, dzId, artist.mbid)
    .run();

  return { found };
}

/**
 * Cron dispatcher: rotates cleanly between MusicBrainz, Deezer, and YouTube every 10 minutes,
 * staying well under Cloudflare Workers Free's 50 subrequest limit per tick.
 */
export async function runScheduledSync(
  env: Env,
  jobOverride?:
    | 'musicbrainz'
    | 'deezer'
    | 'youtube'
    | 'listenbrainz'
    | 'concerts'
    | ConcertBatchJob
    | 'discover_youtube'
    | 'dj_sets'
    | 'dj_sets_search'
    | 'band_sets',
): Promise<{
  job: string;
  processed: number;
  found: number;
  remaining?: number;
}> {
  const isScheduled = !jobOverride;
  let job = jobOverride;
  let remainingConcerts: number | undefined;
  const isConcertBatch = (j: string | undefined): j is ConcertBatchJob =>
    Boolean(j && (CONCERT_BATCH_JOBS as readonly string[]).includes(j));

  async function pickStalestConcertBatch(country: string): Promise<{ batch: ConcertBatchJob; ageHrs: number; otherStaleCount: number }> {
    const countryBatches = country.toUpperCase() === 'AU' ? AU_CONCERT_BATCH_JOBS : NZ_CONCERT_BATCH_JOBS;
    const placeholders = countryBatches.map(() => '?').join(',');
    const rows = await env.DB.prepare(
      `SELECT job, MAX(finished_at) AS finished_at FROM sync_runs WHERE job IN (${placeholders}) AND status = 'ok' GROUP BY job`,
    )
      .bind(...countryBatches)
      .all<{ job: string; finished_at: string | null }>();
    const lastByJob = new Map(rows.results.map((r) => [r.job, r.finished_at]));
    const now = Date.now();
    const ranked = countryBatches.map((b) => {
      const ts = lastByJob.get(b);
      const ageHrs = ts ? (now - Date.parse(ts)) / 3600000 : 9999;
      return { batch: b, ageHrs };
    }).sort((a, b) => b.ageHrs - a.ageHrs);
    const otherStaleCount = ranked.slice(1).filter((r) => r.ageHrs >= 24).length;
    return { batch: ranked[0].batch, ageHrs: ranked[0].ageHrs, otherStaleCount };
  }

  if (!job) {
    // Check if weekly ListenBrainz or daily staggered Concerts batch is due
    const settings = await getSettings(env.DB, env);
    const [stalestConcert, lastLb, djSourcesCount, bandChannelsCount] = await Promise.all([
      pickStalestConcertBatch(settings.concert_country),
      env.DB.prepare("SELECT finished_at FROM sync_runs WHERE job = 'listenbrainz' ORDER BY started_at DESC LIMIT 1").first<{
        finished_at: string | null;
      }>(),
      env.DB.prepare(
        "SELECT ((SELECT COUNT(*) FROM dj_artists WHERE active = 1) + (SELECT COUNT(*) FROM dj_channels WHERE enabled = 1)) AS c",
      )
        .first<{ c: number }>()
        .catch(() => ({ c: 0 })),
      env.DB.prepare('SELECT COUNT(*) AS c FROM band_channels WHERE enabled = 1')
        .first<{ c: number }>()
        .catch(() => ({ c: 0 })),
    ]);
    const nowMs = Date.now();
    const lbAgeDays = lastLb?.finished_at ? (nowMs - Date.parse(lastLb.finished_at)) / 86400000 : 999;

    if (stalestConcert.ageHrs >= 24) {
      job = stalestConcert.batch;
      remainingConcerts = stalestConcert.otherStaleCount;
    } else if (lbAgeDays >= 7 && Boolean(settings.listenbrainz_username.trim())) {
      job = 'listenbrainz';
    } else {
      const rotation: Array<'musicbrainz' | 'deezer' | 'youtube' | 'dj_sets' | 'band_sets'> = [
        'musicbrainz',
        'deezer',
        'youtube',
      ];
      if ((djSourcesCount?.c ?? 0) > 0) rotation.push('dj_sets');
      if ((bandChannelsCount?.c ?? 0) > 0) rotation.push('band_sets');
      const bucket = Math.floor(nowMs / (30 * 60 * 1000)) % rotation.length;
      job = rotation[bucket];
    }
  } else if (job === 'concerts') {
    const settings = await getSettings(env.DB, env);
    const stalest = await pickStalestConcertBatch(settings.concert_country);
    job = stalest.batch;
    remainingConcerts = stalest.otherStaleCount;
  }
  const startedAt = new Date().toISOString();

  try {
    const res =
      job === 'musicbrainz'
        ? await runMusicBrainzBatch(env, 60, { includeRemaining: !isScheduled, staleHours: isScheduled ? 6 : undefined })
        : job === 'deezer'
          ? await runDeezerBatch(env, 18, { staleHours: isScheduled ? 6 : undefined })
          : job === 'listenbrainz'
            ? await runListenBrainzSync(env)
            : isConcertBatch(job)
              ? await runConcertsSync(env, job).then((r) => ({ ...r, remaining: remainingConcerts }))
              : job === 'dj_sets'
                ? await runDjSetsBatch(env, 20, { staleHours: isScheduled ? 6 : undefined })
                : job === 'dj_sets_search'
                  ? await runDjSetsSearchFallback(env, 2)
                  : job === 'band_sets'
                    ? await runBandSetsBatch(env, 16, { staleHours: isScheduled ? 6 : undefined })
                    : job === 'discover_youtube'
                    ? await discoverYoutubeChannelsFromMusicBrainz(env).then((r) => ({
                        processed: r.checked,
                        found: r.added,
                      }))
                    : await runYoutubeBatch(env, 24, { includeRemaining: !isScheduled, staleHours: isScheduled ? 6 : undefined });

    if (
      isScheduled &&
      res.processed === 0 &&
      (job === 'musicbrainz' || job === 'deezer' || job === 'youtube' || job === 'dj_sets' || job === 'band_sets')
    ) {
      return { job, ...res };
    }

    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO sync_runs (job, started_at, finished_at, processed, found, status) VALUES (?, ?, ?, ?, ?, ?)',
      ).bind(job, startedAt, new Date().toISOString(), res.processed, res.found, 'ok'),
      env.DB.prepare(
        'DELETE FROM sync_runs WHERE id NOT IN (SELECT id FROM sync_runs ORDER BY started_at DESC LIMIT 100)',
      ),
    ]);

    // Send Android / browser Web Push on scheduled new drops
    if (
      !jobOverride &&
      res.found > 0 &&
      (job === 'musicbrainz' ||
        job === 'deezer' ||
        job === 'youtube' ||
        isConcertBatch(job) ||
        job === 'dj_sets' ||
        job === 'band_sets')
    ) {
      const label =
        isConcertBatch(job)
          ? `${res.found} new ${job.startsWith('concerts_au_') ? 'AU' : 'NZ'} concert${res.found === 1 ? '' : 's'} matched your artists`
          : job === 'dj_sets'
            ? `${res.found} new DJ full set${res.found === 1 ? '' : 's'} dropped`
            : job === 'band_sets'
              ? `${res.found} new pro-shot live set${res.found === 1 ? '' : 's'} dropped`
              : job === 'youtube'
              ? `${res.found} new official music video${res.found === 1 ? '' : 's'} dropped`
              : `${res.found} new music release${res.found === 1 ? '' : 's'} dropped`;
      await sendDropPushNotifications(env, label).catch(() => {});
    }

    return { job, ...res };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO sync_runs (job, started_at, finished_at, processed, found, status, detail) VALUES (?, ?, ?, 0, 0, ?, ?)',
      ).bind(job, startedAt, new Date().toISOString(), 'error', msg.slice(0, 500)),
      env.DB.prepare(
        'DELETE FROM sync_runs WHERE id NOT IN (SELECT id FROM sync_runs ORDER BY started_at DESC LIMIT 100)',
      ),
    ]);
    throw err;
  }
}
