import {
  addDaysIso,
  buildFallbackLinks,
  comparableDate,
  displayReleaseType,
  getBlacklistSets,
  getUserSettings,
  isCompilationDemoAppearance,
  isReleaseBlacklisted,
  isYearOnlyDate,
  localDateIso,
} from './db';
import { pickPreferredCover, releaseDedupeKeys } from './sync/deezer';
import type { BandSetRow, DjSetRow, Env, ReleaseLinks, ReleaseRow, TrackItem } from './types';

type ReleaseWithGenreRow = ReleaseRow & { resolved_genre?: string | null };

function dedupeRssReleases(rows: ReleaseWithGenreRow[]): ReleaseWithGenreRow[] {
  const byKey = new Map<string, ReleaseWithGenreRow>();
  const out: ReleaseWithGenreRow[] = [];
  const isDeezer = (r: ReleaseWithGenreRow): boolean => r.source === 'deezer' || r.id.startsWith('deezer:');
  const parseLinks = (r: ReleaseWithGenreRow): ReleaseLinks => {
    try {
      return JSON.parse(r.links_json || '{}') as ReleaseLinks;
    } catch {
      return {};
    }
  };
  for (const r of rows) {
    const keys = releaseDedupeKeys(r);
    const existing = keys.map((k) => byKey.get(k)).find(Boolean);
    if (!existing) {
      out.push(r);
      for (const k of keys) byKey.set(k, r);
      continue;
    }
    const existingIsDeezer = isDeezer(existing);
    const incomingIsDeezer = isDeezer(r);
    const existingLinks = parseLinks(existing);
    const incomingLinks = parseLinks(r);
    let primary = existing;
    if (existingIsDeezer && !incomingIsDeezer) {
      primary = r;
    } else if (existingIsDeezer === incomingIsDeezer && !existingLinks.spotify && Boolean(incomingLinks.spotify)) {
      primary = r;
    }
    const secondary = primary === r ? existing : r;
    const primaryLinks = primary === r ? incomingLinks : existingLinks;
    const secondaryLinks = primary === r ? existingLinks : incomingLinks;
    const merged: ReleaseWithGenreRow = {
      ...primary,
      links_json: JSON.stringify({
        ...secondaryLinks,
        ...primaryLinks,
        deezer: primaryLinks.deezer || secondaryLinks.deezer,
      }),
      cover_url: pickPreferredCover(primary.cover_url, secondary.cover_url),
    };
    const idx = out.indexOf(existing);
    if (idx >= 0) out[idx] = merged;
    for (const k of [...releaseDedupeKeys(existing), ...keys]) byKey.set(k, merged);
  }
  return out;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatDuration(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '';
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

function formatDurationSeconds(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const totalSec = Math.round(seconds);
  const hrs = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${min}:${String(sec).padStart(2, '0')}`;
}

function safeJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function resolveGenre(r: ReleaseWithGenreRow): string {
  return (r.resolved_genre || r.genre || '').trim() || 'Other';
}

export function localDateAtHourUtc(isoDate: string, hour: number, timezone: string): Date {
  const paddedHour = String(hour).padStart(2, '0');
  const fallback = new Date(`${isoDate}T${paddedHour}:00:00Z`);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return fallback;

  const targetAsUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour, 0, 0);
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });

    let guess = targetAsUtc;
    for (let i = 0; i < 2; i++) {
      const parts = fmt.formatToParts(new Date(guess));
      const get = (type: Intl.DateTimeFormatPartTypes) =>
        Number(parts.find((p) => p.type === type)?.value || '0');
      const localAsUtc = Date.UTC(
        get('year'),
        get('month') - 1,
        get('day'),
        get('hour'),
        get('minute'),
        get('second'),
      );
      const offsetMs = localAsUtc - guess;
      guess = targetAsUtc - offsetMs;
    }
    return new Date(guess);
  } catch {
    return fallback;
  }
}

export async function generateReleaseRss(
  db: D1Database,
  env: Env,
  origin: string,
  now = new Date(),
  userId = 'admin',
): Promise<string> {
  const settings = await getUserSettings(db, userId, env);
  const bl = await getBlacklistSets(db, userId);
  const today = localDateIso(now, settings.timezone);
  const start = addDaysIso(today, -settings.lookback_days);

  const { results: releaseRows } = await db
    .prepare(
      `SELECT DISTINCT r.*, COALESCE(NULLIF(NULLIF(r.genre, ''), 'Other'), NULLIF(a.genre, ''), 'Other') AS resolved_genre
       FROM releases r
       INNER JOIN release_artists ra ON ra.release_id = r.id
       INNER JOIN user_artists ua ON ua.artist_mbid = ra.artist_mbid AND ua.user_id = ? AND ua.active = 1
       LEFT JOIN artists a ON a.mbid = r.watched_artist_id
       WHERE r.release_date >= ? AND r.release_date <= ?
       ORDER BY r.release_date DESC
       LIMIT 250`,
    )
    .bind(userId, start, today)
    .all<ReleaseWithGenreRow>();

  const items: Array<{ sortDate: string; xml: string }> = [];

  const dedupedReleaseRows = dedupeRssReleases(
    releaseRows.filter(
      (r) => !isYearOnlyDate(r.release_date) && !isCompilationDemoAppearance(r) && !isReleaseBlacklisted(r, bl),
    ),
  );
  for (const r of dedupedReleaseRows) {
    const links: ReleaseLinks = {
      ...buildFallbackLinks(r.artist, r.title),
      ...(JSON.parse(r.links_json || '{}') as ReleaseLinks),
    };
    const tracklist: TrackItem[] = JSON.parse(r.tracklist_json || '[]');
    const typeLabel =
      displayReleaseType(r) +
      (r.is_live ? ' · Live' : '') +
      (r.is_appearance ? ' · Feature' : '');
    const genre = resolveGenre(r);
    const primaryLink = links.spotify || links.deezer || r.musicbrainz_url || links.spotify_search || origin;
    const pubDate = new Date(`${comparableDate(r.release_date)}T00:00:00Z`).toUTCString();
    const cover = r.cover_url || (r.id.startsWith('deezer:') ? '' : `https://coverartarchive.org/release-group/${r.id}/front-250`);

    const descParts = [
      `<p><strong>${escapeXml(r.artist)}</strong> — ${escapeXml(r.title)} (${escapeXml(typeLabel)})</p>`,
      `<p>Genre: ${escapeXml(genre)} · Released: ${escapeXml(r.release_date)}</p>`,
      `<p><a href="${escapeXml(links.spotify || links.spotify_search || '')}">Spotify</a> · <a href="${escapeXml(links.youtube_music || links.youtube_music_search || '')}">YouTube Music</a> · <a href="${escapeXml(links.youtube || links.youtube_search || '')}">YouTube</a></p>`,
    ];
    if (tracklist.length > 0) {
      descParts.push(
        '<ol>' +
          tracklist
            .slice(0, 30)
            .map((t) => `<li>${escapeXml(t.title)}${t.length_ms ? ` (${formatDuration(t.length_ms)})` : ''}</li>`)
            .join('') +
          '</ol>',
      );
    }

    items.push({
      sortDate: comparableDate(r.release_date),
      xml: [
        '    <item>',
        `      <title>${escapeXml(`${r.artist} — ${r.title} (${typeLabel} · ${genre})`)}</title>`,
        `      <link>${escapeXml(primaryLink)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(`dropsignal:release:${r.id}`)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <category>${escapeXml(genre)}</category>`,
        cover ? `      <media:thumbnail url="${escapeXml(cover)}" />` : '',
        `      <description><![CDATA[${descParts.join('')}]]></description>`,
        '    </item>',
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  items.sort((a, b) => b.sortDate.localeCompare(a.sortDate));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">',
    '  <channel>',
    `    <title>${escapeXml(settings.feed_title)}</title>`,
    `    <link>${escapeXml(origin)}</link>`,
    '    <description>New releases from your DropSignal watchlist</description>',
    `    <lastBuildDate>${now.toUTCString()}</lastBuildDate>`,
    ...items.slice(0, 200).map((i) => i.xml),
    '  </channel>',
    '</rss>',
  ].join('\n');
}

export async function generateDailyDigestRss(
  db: D1Database,
  env: Env,
  origin: string,
  now = new Date(),
  userId = 'admin',
): Promise<string> {
  const settings = await getUserSettings(db, userId, env);
  const bl = await getBlacklistSets(db, userId);
  const today = localDateIso(now, settings.timezone);
  const windowDays = Math.min(Math.max(settings.lookback_days, 14), 30);
  const start = addDaysIso(today, -windowDays);
  const todayPublishAt = localDateAtHourUtc(today, 6, settings.timezone);

  const { results: releaseRows } = await db
    .prepare(
      `SELECT DISTINCT r.*, COALESCE(NULLIF(NULLIF(r.genre, ''), 'Other'), NULLIF(a.genre, ''), 'Other') AS resolved_genre
       FROM releases r
       INNER JOIN release_artists ra ON ra.release_id = r.id
       INNER JOIN user_artists ua ON ua.artist_mbid = ra.artist_mbid AND ua.user_id = ? AND ua.active = 1
       LEFT JOIN artists a ON a.mbid = r.watched_artist_id
       WHERE r.release_date >= ? AND r.release_date <= ?
       ORDER BY r.release_date DESC, r.artist ASC
       LIMIT 500`,
    )
    .bind(userId, start, today)
    .all<ReleaseWithGenreRow>();

  const dedupedReleaseRows = dedupeRssReleases(
    releaseRows.filter(
      (r) => !isYearOnlyDate(r.release_date) && !isCompilationDemoAppearance(r) && !isReleaseBlacklisted(r, bl),
    ),
  );
  const byDate = new Map<string, ReleaseWithGenreRow[]>();
  for (const r of dedupedReleaseRows) {
    const date = comparableDate(r.release_date);
    if (!date || date < start || date > today) continue;
    if (date === today && now.getTime() < todayPublishAt.getTime()) continue;
    const list = byDate.get(date) || [];
    list.push(r);
    byDate.set(date, list);
  }

  const dates = Array.from(byDate.keys())
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 30);

  const itemsXml = dates.map((date) => {
    const list = byDate.get(date)!;
    const groups: Record<string, ReleaseWithGenreRow[]> = {
      Albums: [],
      EPs: [],
      Singles: [],
      Features: [],
      Other: [],
    };
    const genres = new Set<string>();

    for (const r of list) {
      genres.add(resolveGenre(r));
      const releaseType = displayReleaseType(r);
      if (r.is_appearance) groups.Features.push(r);
      else if (releaseType === 'Album') groups.Albums.push(r);
      else if (releaseType === 'EP') groups.EPs.push(r);
      else if (releaseType === 'Single') groups.Singles.push(r);
      else groups.Other.push(r);
    }

    const sections = Object.entries(groups)
      .filter(([, arr]) => arr.length > 0)
      .map(
        ([label, arr]) =>
          `<h4>${label} (${arr.length})</h4><ul>` +
          arr
            .map((r) => {
              const links: ReleaseLinks = {
                ...buildFallbackLinks(r.artist, r.title),
                ...(JSON.parse(r.links_json || '{}') as ReleaseLinks),
              };
              const genre = resolveGenre(r);
              const url = links.spotify || links.deezer || r.musicbrainz_url || links.spotify_search || origin;
              return `<li><a href="${escapeXml(url)}">${escapeXml(r.artist)} — ${escapeXml(r.title)}</a> · ${escapeXml(genre)}</li>`;
            })
            .join('') +
          '</ul>',
      );

    const body = `<h3>Releases (${date})</h3>${sections.join('')}`;
    const countLabel = `${list.length} ${list.length === 1 ? 'release' : 'releases'}`;
    const pubDate = localDateAtHourUtc(date, 6, settings.timezone).toUTCString();
    const categoryLines = Array.from(genres).map((g) => `      <category>${escapeXml(g)}</category>`);

    return [
      '    <item>',
      `      <title>${escapeXml(`${settings.feed_title} — Daily Digest (${date} · ${countLabel})`)}</title>`,
      `      <link>${escapeXml(`${origin}/#digest-${date}`)}</link>`,
      `      <guid isPermaLink="false">${escapeXml(`dropsignal:digest:${date}`)}</guid>`,
      `      <pubDate>${pubDate}</pubDate>`,
      ...categoryLines,
      `      <description><![CDATA[${body}]]></description>`,
      '    </item>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    `    <title>${escapeXml(`${settings.feed_title} · Daily Digest`)}</title>`,
    `    <link>${escapeXml(origin)}</link>`,
    `    <description>Daily 6am grouped digest (${escapeXml(settings.timezone)})</description>`,
    `    <lastBuildDate>${now.toUTCString()}</lastBuildDate>`,
    ...itemsXml,
    '  </channel>',
    '</rss>',
  ].join('\n');
}

export async function generateFullSetsRss(
  db: D1Database,
  env: Env,
  origin: string,
  now = new Date(),
  userId = 'admin',
): Promise<string> {
  const [settings, bl, djRes, bandRes, userDjsRes, userArtistsRes, djChannelsRes] = await Promise.all([
    getUserSettings(db, userId, env),
    getBlacklistSets(db, userId),
    db
      .prepare('SELECT * FROM dj_sets WHERE hidden = 0 ORDER BY published_at DESC LIMIT 150')
      .all<DjSetRow>()
      .catch(() => ({ results: [] as DjSetRow[] })),
    db
      .prepare('SELECT * FROM band_sets WHERE hidden = 0 ORDER BY published_at DESC LIMIT 150')
      .all<BandSetRow>()
      .catch(() => ({ results: [] as BandSetRow[] })),
    db
      .prepare(
        `SELECT d.name, d.aliases_json
         FROM user_dj_artists ud
         INNER JOIN dj_artists d ON d.id = ud.dj_id
         WHERE ud.user_id = ? AND ud.active = 1`,
      )
      .bind(userId)
      .all<{ name: string; aliases_json: string | null }>()
      .catch(() => ({ results: [] as Array<{ name: string; aliases_json: string | null }> })),
    db
      .prepare(
        `SELECT a.name, a.aliases_json
         FROM user_artists ua
         INNER JOIN artists a ON a.mbid = ua.artist_mbid
         WHERE ua.user_id = ? AND ua.active = 1`,
      )
      .bind(userId)
      .all<{ name: string; aliases_json: string | null }>()
      .catch(() => ({ results: [] as Array<{ name: string; aliases_json: string | null }> })),
    db
      .prepare("SELECT channel_id FROM dj_channels WHERE enabled = 1 AND filter_mode IN ('all', 'tracked_or_genres')")
      .all<{ channel_id: string }>()
      .catch(() => ({ results: [] as Array<{ channel_id: string }> })),
  ]);

  const trackedDjNames = new Set<string>();
  for (const d of userDjsRes.results) {
    if (d.name?.trim()) trackedDjNames.add(d.name.trim().toLowerCase());
    for (const al of safeJsonStringArray(d.aliases_json)) trackedDjNames.add(al.trim().toLowerCase());
  }
  const trackedArtistNames = new Set<string>();
  for (const a of userArtistsRes.results) {
    if (a.name?.trim()) trackedArtistNames.add(a.name.trim().toLowerCase());
    for (const al of safeJsonStringArray(a.aliases_json)) trackedArtistNames.add(al.trim().toLowerCase());
  }
  const openDjChannels = new Set(djChannelsRes.results.map((c) => c.channel_id));

  const items: Array<{ sortDate: string; xml: string }> = [];

  for (const s of djRes.results) {
    if (bl.djSetHidden.has(s.id)) continue;
    const matched = safeJsonStringArray(s.matched_djs_json);
    const hasDjMatch =
      matched.length > 0 && matched.some((n) => trackedDjNames.has(n.trim().toLowerCase()));
    if (!hasDjMatch && !openDjChannels.has(s.channel_id)) continue;
    const artists = matched.length > 0 ? matched : safeJsonStringArray(s.all_artists_json);
    const artistLabel = artists.join(s.is_b2b ? ' b2b ' : ', ') || s.channel_name;
    const rawGenres = safeJsonStringArray(s.genres_json);
    const genres = rawGenres.length > 0 ? rawGenres : safeJsonStringArray(s.parent_genres_json);
    const duration = formatDurationSeconds(s.duration_seconds);
    const metaParts = ['DJ Set', ...genres.slice(0, 2), ...(duration ? [duration] : [])];
    const hasArtistInTitle = s.title.toLowerCase().includes(artistLabel.toLowerCase());
    const itemTitle = hasArtistInTitle
      ? `${s.title} (${metaParts.join(' · ')})`
      : `${artistLabel} — ${s.title} (${metaParts.join(' · ')})`;
    const pubDate = new Date(s.published_at).toUTCString();

    const detailParts = [
      'Type: DJ Set',
      artistLabel ? `Artists: ${artistLabel}` : '',
      genres.length > 0 ? `Genres: ${genres.join(', ')}` : '',
      s.festival ? `Festival: ${s.festival}` : '',
      s.stage ? `Stage: ${s.stage}` : '',
      duration ? `Duration: ${duration}` : '',
      s.channel_name ? `Channel: ${s.channel_name}` : '',
    ].filter(Boolean);

    const desc = [
      `<p><strong>${escapeXml(s.title)}</strong></p>`,
      `<p>${escapeXml(detailParts.join(' · '))}</p>`,
      `<p><a href="${escapeXml(s.url)}">Watch on YouTube</a></p>`,
    ].join('');

    const categoryLines = ['DJ Set', ...genres].map(
      (cat) => `      <category>${escapeXml(cat)}</category>`,
    );

    items.push({
      sortDate: s.published_at,
      xml: [
        '    <item>',
        `      <title>${escapeXml(itemTitle)}</title>`,
        `      <link>${escapeXml(s.url)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(`dropsignal:djset:${s.id}`)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        ...categoryLines,
        s.thumbnail_url ? `      <media:thumbnail url="${escapeXml(s.thumbnail_url)}" />` : '',
        `      <description><![CDATA[${desc}]]></description>`,
        '    </item>',
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  for (const s of bandRes.results) {
    if (bl.bandSetHidden.has(s.id)) continue;
    const artists = safeJsonStringArray(s.matched_artists_json);
    if (
      trackedArtistNames.size > 0 &&
      artists.length > 0 &&
      !artists.some((n) => trackedArtistNames.has(n.trim().toLowerCase()))
    ) {
      continue;
    }
    const artistLabel = artists.join(', ') || s.channel_name;
    const genre = (s.genre || '').trim() || 'Other';
    const duration = formatDurationSeconds(s.duration_seconds);
    const kindLabel = s.is_proshot ? 'Band Set · Pro-Shot' : 'Band Set';
    const metaParts = [kindLabel, genre, ...(duration ? [duration] : [])];
    const hasArtistInTitle = s.title.toLowerCase().includes(artistLabel.toLowerCase());
    const itemTitle = hasArtistInTitle
      ? `${s.title} (${metaParts.join(' · ')})`
      : `${artistLabel} — ${s.title} (${metaParts.join(' · ')})`;
    const pubDate = new Date(s.published_at).toUTCString();

    const detailParts = [
      `Type: ${kindLabel}`,
      artistLabel ? `Artists: ${artistLabel}` : '',
      `Genre: ${genre}`,
      s.festival ? `Festival: ${s.festival}` : '',
      duration ? `Duration: ${duration}` : '',
      s.channel_name ? `Channel: ${s.channel_name}` : '',
    ].filter(Boolean);

    const desc = [
      `<p><strong>${escapeXml(s.title)}</strong></p>`,
      `<p>${escapeXml(detailParts.join(' · '))}</p>`,
      `<p><a href="${escapeXml(s.url)}">Watch on YouTube</a></p>`,
    ].join('');

    items.push({
      sortDate: s.published_at,
      xml: [
        '    <item>',
        `      <title>${escapeXml(itemTitle)}</title>`,
        `      <link>${escapeXml(s.url)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(`dropsignal:bandset:${s.id}`)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <category>Band Set</category>`,
        `      <category>${escapeXml(genre)}</category>`,
        s.thumbnail_url ? `      <media:thumbnail url="${escapeXml(s.thumbnail_url)}" />` : '',
        `      <description><![CDATA[${desc}]]></description>`,
        '    </item>',
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  items.sort((a, b) => b.sortDate.localeCompare(a.sortDate));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">',
    '  <channel>',
    `    <title>${escapeXml(`${settings.feed_title} · Full Sets`)}</title>`,
    `    <link>${escapeXml(origin)}</link>`,
    '    <description>Full DJ sets and live band concerts from your DropSignal watchlist</description>',
    `    <lastBuildDate>${now.toUTCString()}</lastBuildDate>`,
    ...items.slice(0, 200).map((i) => i.xml),
    '  </channel>',
    '</rss>',
  ].join('\n');
}
