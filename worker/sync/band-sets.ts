import { fetchExistingIds } from '../db';
import type { ArtistRow, BandChannelRow, BandSetRow, Env, VideoSourceRow } from '../types';
import { extractYoutubeIdFromUrl, getYoutubeApiKey, resolveYoutubeChannel } from './dj-sets';
import { searchMusicBrainzArtists } from './musicbrainz';
import {
  fetchChannelRssUploads,
  fetchChannelRssUploadsWithStatus,
  fetchChannelUploadsPlaylistIds,
  fetchYoutubeVideoDetailsFullBatch,
  HAS_CJK_RE,
  titleMentionsArtist,
  type RawFeedVideo,
} from './youtube';

function escapeBandRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Isolate the performing artist portion of a live-set title by cutting off everything at
 * `live` / `full set` / `full show` / `full concert` when preceded by a real performer name,
 * and stripping stage names, "opening for / supporting", and separator-prefixed headliner tags.
 */
export function extractPerformerSegment(title: string): string {
  // Strip leading "[hate5six]" / "(197 Media)" channel tags and leading emojis/punctuation (preserving Unicode/CJK letters)
  let s = title
    .replace(/^\s*(?:\[[^\]]+\]|\([^)]+\))\s*/g, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim();

  // If a performer name precedes Live / Full Set / Full Show / Full Concert, keep only the left side
  const perfBoundary =
    /^(.+?)\s+(?:[-–—|:]\s*)?(?:["']?\s*(?:full\s+(?:set|show|concert|performance)|live\b|headlines?\b))/i.exec(s);
  if (perfBoundary && perfBoundary[1].replace(/[^a-z0-9]/gi, '').length >= 2) {
    s = perfBoundary[1].trim();
  }

  // Strip any remaining stage names, support/opening-for clauses, and headliner tour suffixes
  s = s
    .replace(/\s*(?:[-–—|]\s*)?\b(?:opening\s+for|supporting|support\s+for)\s+[^|–—(]+/gi, ' ')
    .replace(/\s*[-–—|]\s*[^|–—-]*\bstage\b[^|–—-]*/gi, ' ')
    .replace(/\s*[-–—|]\s*[^|–—-]*\bheadliner?(?:\s+tour)?\b[^|–—-]*/gi, ' ')
    .trim();

  return s || title;
}

/**
 * Stricter artist matching for Band Full Sets so single-word bands like "Death", "Sleep", "Corpse", or "Mayhem"
 * never falsely match "Death Cab for Cutie", "Napalm Death", "Creeping Death", "Iguana Death Cult",
 * "Death Metal Mayhem", or "Sleep Token", and headliner/stage credits are ignored.
 */
export function bandTitleMatchesArtist(title: string, artistName: string): boolean {
  const clean = artistName.trim();
  if (!clean) return false;
  const performerTitle = extractPerformerSegment(title);
  if (!titleMentionsArtist(performerTitle, clean)) return false;
  if (HAS_CJK_RE.test(clean)) return true;

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return true;

  // Single-word artist name: strip leading "[hate5six]" / "(197 Media)" channel tags before checking left boundary.
  const stripped = performerTitle.replace(/^\s*(?:\[[^\]]+\]|\([^)]+\))\s*/g, '').trim();
  const escaped = escapeBandRe(clean);
  const leftDelim = '(?:^|[-–—|:;@(\\[\\],&/+•"\']\\s*)';
  const rightDelim =
    '(?:\\s*$|\\s*[-–—|:;@)\\]\\],&/+•"\']|\\s+(?:live|full|complete|pro[\\s-]?shot|at|in|from|on|wacken|hellfest|download|graspop|bloodstock|outbreak|kexp|audiotree|tiny\\s+desk|19\\d{2}|20\\d{2})\\b)';
  const re = new RegExp(`${leftDelim}${escaped}${rightDelim}`, 'i');
  return re.test(stripped);
}

/**
 * Match all performing artists in a Band Full Sets title, deduplicating case-insensitively
 * and dropping shorter names that are whole-word substrings of a longer matched artist
 * (e.g. "Earth" inside "Enterprise Earth", "Ghost" inside "The Ghost Inside",
 * "Kublai Khan" inside "Kublai Khan TX", "Paleface" inside "Paleface Swiss").
 */
export function matchBandsInTitle(title: string, artistNames: string[]): string[] {
  const matched = artistNames.filter((name) => bandTitleMatchesArtist(title, name));
  const seenLower = new Set<string>();
  const unique: string[] = [];
  for (const name of matched) {
    const key = name.trim().toLowerCase();
    if (!key || seenLower.has(key)) continue;
    seenLower.add(key);
    unique.push(name);
  }
  const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return unique.filter((name) => {
    const needle = normalized(name);
    if (!needle) return false;
    return !unique.some((other) => {
      if (other === name) return false;
      const hay = normalized(other);
      if (hay.length <= needle.length) return false;
      const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(hay);
    });
  });
}

async function getActiveDjNamesLower(db: D1Database): Promise<Set<string>> {
  const { results } = await db
    .prepare('SELECT name, aliases_json FROM dj_artists WHERE active = 1')
    .all<{ name: string; aliases_json: string }>()
    .catch(() => ({ results: [] }));
  const set = new Set<string>();
  for (const d of results) {
    if (d.name?.trim()) set.add(d.name.trim().toLowerCase());
    try {
      const aliases = JSON.parse(d.aliases_json || '[]') as string[];
      for (const a of aliases) {
        if (a?.trim()) set.add(a.trim().toLowerCase());
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return set;
}

const YT_API_ROOT = 'https://www.googleapis.com/youtube/v3';

export interface StarterBandChannelDef {
  key: string;
  name: string;
  handle: string;
  channel_id: string | null;
  kind: 'festival' | 'proshot' | 'session';
  festival_brand: string | null;
}

export const STARTER_BAND_CHANNELS: StarterBandChannelDef[] = [
  {
    key: 'aliveproduction',
    name: 'aliveproduction.nz',
    handle: '@aliveproduction-nz',
    channel_id: null,
    kind: 'proshot',
    festival_brand: 'aliveproduction.nz',
  },
  {
    key: 'arte_concert',
    name: 'ARTE Concert',
    handle: '@arteconcert',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'ARTE Concert',
  },
  {
    key: 'wacken',
    name: 'WackenTV',
    handle: '@WackenTV',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Wacken',
  },
  {
    key: 'resurrection',
    name: 'Resurrection Fest',
    handle: '@ResurrectionFest',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Resurrection Fest',
  },
  {
    key: 'hate5six',
    name: 'hate5six',
    handle: '@hate5six',
    channel_id: null,
    kind: 'proshot',
    festival_brand: 'hate5six',
  },
  {
    key: 'outbreak',
    name: 'Outbreak Fest',
    handle: '@OutbreakFest',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Outbreak Fest',
  },
  {
    key: 'download',
    name: 'Download Festival',
    handle: '@DownloadFest',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Download',
  },
  {
    key: 'bloodstock',
    name: 'Bloodstock Festivals',
    handle: '@BloodstockFestivals',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Bloodstock',
  },
  {
    key: 'graspop',
    name: 'Graspop Metal Meeting',
    handle: '@GraspopMetalMeeting',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Graspop',
  },
  {
    key: 'rock_am_ring',
    name: 'Rock am Ring',
    handle: '@rockamring',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Rock am Ring',
  },
  {
    key: 'kexp',
    name: 'KEXP',
    handle: '@kexp',
    channel_id: null,
    kind: 'session',
    festival_brand: 'KEXP',
  },
  {
    key: 'audiotree',
    name: 'Audiotree',
    handle: '@audiotree',
    channel_id: null,
    kind: 'session',
    festival_brand: 'Audiotree',
  },
  {
    key: 'tiny_desk',
    name: 'NPR Music',
    handle: '@nprmusic',
    channel_id: null,
    kind: 'session',
    festival_brand: 'Tiny Desk',
  },
  {
    key: 'bbc_music',
    name: 'BBC Music',
    handle: '@BBCMusic',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'BBC Music',
  },
  {
    key: 'triple_j',
    name: 'triple j',
    handle: '@triplej',
    channel_id: null,
    kind: 'session',
    festival_brand: 'triple j',
  },
  {
    key: '197_media',
    name: '197 Media',
    handle: '@197media',
    channel_id: null,
    kind: 'proshot',
    festival_brand: '197 Media',
  },
];

const KNOWN_BAND_FESTIVALS: Array<{ brand: string; re: RegExp }> = [
  { brand: 'aliveproduction.nz', re: /\balive\s*production(?:\.nz|-nz)?\b/i },
  { brand: 'Wacken', re: /\bwacken\b|\bw\.?o\.?a\.?\b/i },
  { brand: 'Hellfest', re: /\bhellfest\b/i },
  { brand: 'Download', re: /\bdownload\s+fest(?:ival)?\b/i },
  { brand: 'Resurrection Fest', re: /\bresurrection\s+fest(?:ival)?\b/i },
  { brand: 'Graspop', re: /\bgraspop\b|\bgmm\b/i },
  { brand: 'Rock am Ring', re: /\brock\s+am\s+ring\b/i },
  { brand: 'Rock im Park', re: /\brock\s+im\s+park\b/i },
  { brand: 'Summer Breeze', re: /\bsummer\s+breeze\b/i },
  { brand: 'Bloodstock', re: /\bbloodstock\b/i },
  { brand: 'Outbreak Fest', re: /\boutbreak\s+fest(?:ival)?\b/i },
  { brand: 'Full Force', re: /\bfull\s+force\b/i },
  { brand: 'Glastonbury', re: /\bglastonbury\b/i },
  { brand: 'Reading & Leeds', re: /\b(?:reading|leeds)\s+(?:&\s+leeds\s+)?fest(?:ival)?\b/i },
  { brand: 'Lollapalooza', re: /\blollapalooza\b/i },
  { brand: 'Coachella', re: /\bcoachella\b/i },
  { brand: 'Pinkpop', re: /\bpinkpop\b/i },
  { brand: 'Rock Werchter', re: /\brock\s+werchter\b/i },
  { brand: 'Lowlands', re: /\blowlands\b/i },
  { brand: 'Sick New World', re: /\bsick\s+new\s+world\b/i },
  { brand: 'Aftershock', re: /\baftershock\b/i },
  { brand: 'Welcome to Rockville', re: /\bwelcome\s+to\s+rockville\b/i },
  { brand: 'Louder Than Life', re: /\blouder\s+than\s+life\b/i },
  { brand: 'Knotfest', re: /\bknotfest\b/i },
  { brand: 'Good Things', re: /\bgood\s+things\s+fest(?:ival)?\b/i },
  { brand: 'Furnace Fest', re: /\bfurnace\s+fest\b/i },
  { brand: 'Sound and Fury', re: /\bsound\s+and\s+fury\b/i },
  { brand: 'This Is Hardcore', re: /\bthis\s+is\s+hardcore\b/i },
  { brand: 'hate5six', re: /\bhate5six\b/i },
  { brand: 'ARTE Concert', re: /\barte\s+concert\b|\barte\b/i },
  { brand: 'KEXP', re: /\bkexp\b/i },
  { brand: 'Audiotree', re: /\baudiotree\b/i },
  { brand: 'Tiny Desk', re: /\btiny\s+desk\b/i },
  { brand: 'BBC Music', re: /\bbbc\s+(?:music|radio\s*1)\b/i },
  { brand: 'triple j', re: /\btriple\s*j\b/i },
  { brand: '197 Media', re: /\b197\s*media\b/i },
];

export function extractBandFestival(
  title: string,
  channelName: string,
  channelFestivalBrand?: string | null,
): string | null {
  // Check title first so e.g. ARTE Concert's "Hellfest" uploads are tagged as "Hellfest"
  for (const f of KNOWN_BAND_FESTIVALS) {
    if (f.re.test(title)) return f.brand;
  }
  if (channelFestivalBrand && channelFestivalBrand.trim()) {
    return channelFestivalBrand.trim();
  }
  for (const f of KNOWN_BAND_FESTIVALS) {
    if (f.re.test(channelName)) return f.brand;
  }
  return null;
}

const FAN_CAM_RE =
  /\b(?:fan[\s-]?cam|front[\s-]?row|crowd[\s-]?view|pit[\s-]?view|shot\s+on\s+iphone|iphone\s+\d+|gopro|bootleg|audience\s+recording|i\s+don'?t\s+own|do\s+not\s+own|not\s+making\s+money\s+with\s+this\s+video|want\s+me\s+to\s+remove|copyright\s+informations?|all\s+rights\s+belong\s+to)\b/i;

const PROSHOT_SIGNAL_RE =
  /\b(?:pro[\s-]?shot|multi[\s-]?cam|soundboard|arte\s+concert|bbc|official\s+broadcast|official\s+livestream|live\s+stream\s+replay|hate5six|alive\s*production|197\s*media)\b/i;

export function isFanCamUpload(title: string, description?: string | null): boolean {
  const combined = `${title} ${(description || '').slice(0, 800)}`;
  return FAN_CAM_RE.test(combined);
}

export function isProShotMajorFestival(
  title: string,
  description?: string | null,
  channelName = '',
): boolean {
  if (isFanCamUpload(title, description)) return false;
  const combined = `${title} ${channelName} ${(description || '').slice(0, 600)}`;
  if (!PROSHOT_SIGNAL_RE.test(combined)) return false;
  return extractBandFestival(title, channelName) !== null;
}

const BAND_SET_EXCLUDE_RE =
  /\b(?:official\s+music\s+video|official\s+video|official\s+audio|audio[\s-]+only|full\s+album(?:\s+stream)?|album\s+stream|full\s+ep(?:\s+stream)?|ep\s+stream|visuali[sz]er|lyrics?\s+video|after[\s-]?movie|trailers?|teasers?|previews?|sneak\s+peek|recap|highlights?|interview|podcast|documentary|docuseries|vlog|tour\s+diary|day\s+in\s+the\s+life|studio\s+tour|gear\s+tour|rig\s+rundown|q\s*&\s*a|behind[\s-]+the[\s-]+scenes|making\s+of|unboxing|reaction|tutorial|lesson|playthrough|drum\s+cam|guitar\s+cam|bass\s+cam|mix\s+stream|mixing\s+stream|mixing\s+session|mastering\s+stream|editing\s+stream|live\s+mixing|tickets?\s+on\s+sale|lineup\s+announcement|announcement|promo)\b|#(short|shorts|vertical|fyp|foryou|tiktok|reels)\b/i;

const BAND_LIVE_CUE_RE =
  /\b(?:full\s+concert|full\s+set|full\s+show|full\s+live\s+set|pro[\s-]?shot|live\s+@|live\s+at|live\s+in|live\s+from|tiny\s+desk|audiotree\s+live|live\s+on\s+kexp|complete\s+set)\b/i;

export function isBandFullSetCandidate(params: {
  title: string;
  description?: string | null;
  durationSeconds: number | null;
  tags: string[];
  sourceKind: 'approved_channel' | 'artist_channel' | 'proshot_search';
  channelKind?: string;
  channelName?: string;
}): boolean {
  const { title, description, durationSeconds, tags, sourceKind, channelKind, channelName = '' } = params;
  if (BAND_SET_EXCLUDE_RE.test(title)) return false;
  if (/\?\s*$/.test(title) && !BAND_LIVE_CUE_RE.test(title) && !title.includes('|')) return false;

  const badTags = new Set(['short', 'shorts', 'vertical', 'verticalvideo', 'fyp', 'tiktok', 'reels']);
  if (tags.some((t) => badTags.has(t.toLowerCase().trim().replace(/^#/, '')))) return false;

  const minSec =
    sourceKind === 'approved_channel' && (channelKind === 'session' || channelKind === 'proshot')
      ? 900
      : 1200;

  if (durationSeconds !== null && durationSeconds !== undefined) {
    if (durationSeconds < minSec) return false;
  } else if (!BAND_LIVE_CUE_RE.test(title)) {
    return false;
  }

  if (sourceKind === 'approved_channel') return true;
  if (sourceKind === 'artist_channel') {
    if (isFanCamUpload(title, description)) return false;
    return BAND_LIVE_CUE_RE.test(title) || extractBandFestival(title, channelName) !== null;
  }

  // proshot_search (untracked channels): strictly pro-shot + major festival only!
  return isProShotMajorFestival(title, description, channelName);
}

export async function seedStarterBandChannels(
  db: D1Database,
  keys?: string[],
  apiKey?: string,
): Promise<{ added: number; resolved: number }> {
  const targets =
    keys && keys.length > 0
      ? STARTER_BAND_CHANNELS.filter((s) => keys.includes(s.key))
      : STARTER_BAND_CHANNELS;

  let added = 0;
  let resolved = 0;
  const stmts: D1PreparedStatement[] = [];

  for (const def of targets) {
    let channelId = def.channel_id;
    let name = def.name;
    if (!channelId) {
      const r = await resolveYoutubeChannel(def.handle, apiKey).catch(() => null);
      if (r?.channelId) {
        channelId = r.channelId;
        name = def.name || r.name;
        resolved++;
      }
    }
    if (!channelId) continue;
    stmts.push(
      db
        .prepare(
          `INSERT INTO band_channels (channel_id, name, handle, kind, festival_brand, enabled, is_starter)
           VALUES (?, ?, ?, ?, ?, 1, 1)
           ON CONFLICT(channel_id) DO UPDATE SET
             enabled = 1,
             is_starter = 1,
             festival_brand = COALESCE(band_channels.festival_brand, excluded.festival_brand)`,
        )
        .bind(channelId, name, def.handle, def.kind, def.festival_brand),
    );
    added++;
  }

  for (let i = 0; i < stmts.length; i += 30) {
    await db.batch(stmts.slice(i, i + 30));
  }
  return { added, resolved };
}

async function fetchAnyPlaylistIds(playlistId: string, apiKey?: string, maxItems = 100): Promise<string[]> {
  if (apiKey) {
    const ids: string[] = [];
    let pageToken = '';
    while (ids.length < maxItems) {
      const qs = new URLSearchParams({
        part: 'contentDetails',
        playlistId,
        maxResults: '50',
        key: apiKey,
      });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await fetch(`${YT_API_ROOT}/playlistItems?${qs.toString()}`).catch(() => null);
      if (!res?.ok) break;
      const data = (await res.json()) as {
        items?: Array<{ contentDetails?: { videoId?: string } }>;
        nextPageToken?: string;
      };
      for (const item of data.items || []) {
        const vid = item.contentDetails?.videoId;
        if (vid) ids.push(vid);
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return [...new Set(ids)].slice(0, maxItems);
  }
  const rssRes = await fetch(`https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`).catch(
    () => null,
  );
  if (!rssRes?.ok) return [];
  const xml = await rssRes.text();
  const ids: string[] = [];
  const re = /<yt:videoId>([^<]+)<\/yt:videoId>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m[1]) ids.push(m[1].trim());
  }
  return [...new Set(ids)].slice(0, maxItems);
}

export async function addBandChannelFromInput(
  env: Env,
  rawInput: string,
  kind: 'festival' | 'proshot' | 'session' = 'festival',
): Promise<{ channelId: string; name: string; found: number }> {
  const apiKey = await getYoutubeApiKey(env);
  const parsed = extractYoutubeIdFromUrl(rawInput.trim());

  // Allow pasting a single full-show video URL or a playlist URL directly!
  if (parsed.kind === 'video' || parsed.kind === 'playlist') {
    if (!apiKey) throw new Error('YouTube API key is required to import videos or playlists.');
    const videoIds =
      parsed.kind === 'video' ? [parsed.value] : await fetchAnyPlaylistIds(parsed.value, apiKey, 100);
    if (videoIds.length === 0) throw new Error('No videos found in that link.');

    const [{ results: allActiveArtists }, djNamesLower, detailsMap] = await Promise.all([
      env.DB.prepare('SELECT name, genre FROM artists WHERE active = 1').all<{ name: string; genre: string | null }>(),
      getActiveDjNamesLower(env.DB),
      fetchYoutubeVideoDetailsFullBatch(videoIds, apiKey),
    ]);
    const activeArtists = allActiveArtists.filter((a) => !djNamesLower.has(a.name.trim().toLowerCase()));
    const artistGenreByLower = new Map(activeArtists.map((a) => [a.name.trim().toLowerCase(), a.genre || 'Other']));

    const stmts: D1PreparedStatement[] = [];
    let found = 0;
    for (const detail of detailsMap.values()) {
      if (parsed.kind === 'playlist' && detail.durationSeconds !== null && detail.durationSeconds < 900) continue;
      const finalMatched = matchBandsInTitle(
        detail.title,
        activeArtists.map((a) => a.name),
      );
      const festival = extractBandFestival(detail.title, detail.channelTitle);
      const genre =
        finalMatched
          .map((n) => artistGenreByLower.get(n.trim().toLowerCase()))
          .find((g) => g && g !== 'Other') || 'Other';

      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO band_sets (
            id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
            duration_seconds, matched_artists_json, festival, genre, is_proshot, source_kind
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'approved_channel')`,
        ).bind(
          detail.id,
          detail.title,
          detail.channelTitle,
          detail.channelId,
          detail.publishedAt,
          detail.thumbnailUrl,
          `https://www.youtube.com/watch?v=${detail.id}`,
          detail.description.slice(0, 4000),
          detail.durationSeconds,
          JSON.stringify(finalMatched),
          festival,
          genre,
        ),
      );
      found++;
    }
    for (let i = 0; i < stmts.length; i += 35) {
      await env.DB.batch(stmts.slice(i, i + 35));
    }
    return {
      channelId: parsed.value,
      name: parsed.kind === 'video' ? 'video' : 'playlist',
      found,
    };
  }

  if (parsed.kind !== 'channel_id' && parsed.kind !== 'handle') {
    throw new Error('Paste a YouTube channel, playlist, or full-show video URL.');
  }
  const resolved = await resolveYoutubeChannel(parsed.value, apiKey);
  if (!resolved) throw new Error('Could not resolve that YouTube channel.');

  const festBrand = extractBandFestival(resolved.name, resolved.name) || resolved.name;
  await env.DB.prepare(
    `INSERT INTO band_channels (channel_id, name, handle, kind, festival_brand, enabled, is_starter)
     VALUES (?, ?, ?, ?, ?, 1, 0)
     ON CONFLICT(channel_id) DO UPDATE SET
       enabled = 1,
       name = excluded.name,
       kind = excluded.kind`,
  )
    .bind(resolved.channelId, resolved.name, resolved.handle, kind, festBrand)
    .run();

  const scanRes = await scanSpecificBandChannels(env, [resolved.channelId]);
  return { channelId: resolved.channelId, name: resolved.name, found: scanRes.found };
}

interface BandScanTarget {
  channelId: string;
  name: string;
  sourceKind: 'approved_channel' | 'artist_channel';
  channelKind: string;
  festivalBrand: string | null;
  ownerArtistNames: string[];
}

async function processBandTargets(
  env: Env,
  targets: BandScanTarget[],
  apiKey?: string,
): Promise<{ processed: number; found: number }> {
  if (targets.length === 0) return { processed: 0, found: 0 };

  const cutoffMs = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const RSS_CONCURRENCY = 6;
  const SUBREQUEST_BUDGET = 38;
  let subrequestsUsed = 0;

  const fetchedTargets: BandScanTarget[] = [];
  const postCutoffItems: Array<{ video: RawFeedVideo; target: BandScanTarget }> = [];

  for (let i = 0; i < targets.length; i += RSS_CONCURRENCY) {
    if (subrequestsUsed >= SUBREQUEST_BUDGET) break;
    const chunk = targets.slice(i, i + RSS_CONCURRENCY);
    const maxAttempts = subrequestsUsed < 30 ? 2 : 1;
    const results = await Promise.all(
      chunk.map(async (target) => ({
        target,
        rss: await fetchChannelRssUploadsWithStatus(target.channelId, {
          maxAttempts,
          onFetch: () => {
            subrequestsUsed++;
          },
        }),
      })),
    );
    for (const r of results) {
      if (!r.rss.ok) continue;
      fetchedTargets.push(r.target);
      for (const v of r.rss.items) {
        const pubMs = Date.parse(v.publishedAt);
        if (!Number.isFinite(pubMs) || pubMs < cutoffMs) continue;
        postCutoffItems.push({ video: v, target: r.target });
      }
    }
  }

  const now = new Date().toISOString();
  const markCheckedStmts: D1PreparedStatement[] = [];
  for (const t of fetchedTargets) {
    if (t.sourceKind === 'approved_channel') {
      markCheckedStmts.push(
        env.DB.prepare('UPDATE band_channels SET last_checked_at = ? WHERE channel_id = ?').bind(now, t.channelId),
      );
    }
  }

  if (postCutoffItems.length === 0) {
    for (let i = 0; i < markCheckedStmts.length; i += 35) {
      await env.DB.batch(markCheckedStmts.slice(i, i + 35));
    }
    return { processed: fetchedTargets.length, found: 0 };
  }

  const allCandidateIds = [...new Set(postCutoffItems.map((item) => item.video.videoId))];
  const existingSet = await fetchExistingIds(env.DB, 'band_sets', allCandidateIds);
  const newItems = postCutoffItems.filter((item) => !existingSet.has(item.video.videoId));

  if (newItems.length === 0) {
    for (let i = 0; i < markCheckedStmts.length; i += 35) {
      await env.DB.batch(markCheckedStmts.slice(i, i + 35));
    }
    return { processed: fetchedTargets.length, found: 0 };
  }

  const [allActiveArtists, djNamesLower] = await Promise.all([
    env.DB.prepare('SELECT name, genre FROM artists WHERE active = 1')
      .all<Pick<ArtistRow, 'name'> & { genre: string | null }>()
      .then((r) => r.results),
    getActiveDjNamesLower(env.DB),
  ]);
  const activeArtists = allActiveArtists.filter((a) => !djNamesLower.has(a.name.trim().toLowerCase()));
  const activeArtistNames = activeArtists.map((a) => a.name);
  const artistGenreByLower = new Map(
    activeArtists.map((a) => [a.name.trim().toLowerCase(), a.genre || 'Other']),
  );

  const prelim: Array<{ video: RawFeedVideo; target: BandScanTarget; matched: string[] }> = [];
  for (const { video: v, target } of newItems) {
    const matched =
      target.sourceKind === 'artist_channel' && target.ownerArtistNames.length > 0
        ? target.ownerArtistNames.filter((n) => !djNamesLower.has(n.trim().toLowerCase()))
        : matchBandsInTitle(v.title, activeArtistNames);
    if (matched.length === 0) continue;
    prelim.push({ video: v, target, matched: [...new Set(matched)] });
  }

  const newIds = [...new Set(prelim.map((p) => p.video.videoId))];
  const detailsMap = apiKey && newIds.length > 0 ? await fetchYoutubeVideoDetailsFullBatch(newIds, apiKey) : new Map();

  const stmts: D1PreparedStatement[] = [];
  let newlyFound = 0;

  for (const p of prelim) {
    if (existingSet.has(p.video.videoId)) continue;
    const detail = detailsMap.get(p.video.videoId);
    const title = detail?.title || p.video.title;
    const description = detail?.description || '';
    const duration = detail?.durationSeconds ?? null;
    const tags = detail?.tags ?? [];
    const chName = detail?.channelTitle || p.video.channelName || p.target.name;

    if (apiKey && duration === null) continue;
    if (
      !isBandFullSetCandidate({
        title,
        description,
        durationSeconds: duration,
        tags,
        sourceKind: p.target.sourceKind,
        channelKind: p.target.channelKind,
        channelName: chName,
      })
    ) {
      continue;
    }

    const festival = extractBandFestival(title, chName, p.target.festivalBrand);
    const genre =
      p.matched
        .map((n) => artistGenreByLower.get(n.trim().toLowerCase()))
        .find((g) => g && g !== 'Other') || 'Other';

    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO band_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_artists_json, festival, genre, is_proshot, source_kind
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      ).bind(
        p.video.videoId,
        title,
        chName,
        p.target.channelId,
        detail?.publishedAt || p.video.publishedAt,
        detail?.thumbnailUrl || p.video.thumbnailUrl,
        `https://www.youtube.com/watch?v=${p.video.videoId}`,
        description.slice(0, 4000),
        duration,
        JSON.stringify(p.matched),
        festival,
        genre,
        p.target.sourceKind,
      ),
    );
    existingSet.add(p.video.videoId);
    newlyFound++;
  }

  stmts.push(...markCheckedStmts);

  for (let i = 0; i < stmts.length; i += 35) {
    await env.DB.batch(stmts.slice(i, i + 35));
  }

  return { processed: fetchedTargets.length, found: newlyFound };
}

export async function scanSpecificBandChannels(
  env: Env,
  channelIds: string[],
): Promise<{ processed: number; found: number }> {
  if (channelIds.length === 0) return { processed: 0, found: 0 };
  const apiKey = await getYoutubeApiKey(env);
  const { results: channels } = await env.DB.prepare('SELECT * FROM band_channels WHERE enabled = 1').all<BandChannelRow>();
  const idSet = new Set(channelIds);
  const targets: BandScanTarget[] = channels
    .filter((c) => idSet.has(c.channel_id))
    .map((c) => ({
      channelId: c.channel_id,
      name: c.name,
      sourceKind: 'approved_channel' as const,
      channelKind: c.kind,
      festivalBrand: c.festival_brand,
      ownerArtistNames: [],
    }));
  return processBandTargets(env, targets, apiKey);
}

export async function runBandSetsBatch(
  env: Env,
  limitChannels = 16,
  opts?: { staleHours?: number },
): Promise<{ processed: number; found: number; remaining: number }> {
  const apiKey = await getYoutubeApiKey(env);
  const staleFilter = opts?.staleHours ? 'AND (last_checked_at IS NULL OR last_checked_at < ?)' : '';
  const staleCutoff = opts?.staleHours ? new Date(Date.now() - opts.staleHours * 3600_000).toISOString() : '';

  const channelsStmt = env.DB.prepare(
    `SELECT * FROM band_channels
     WHERE enabled = 1 AND channel_id LIKE 'UC%'
       ${staleFilter}
     ORDER BY last_checked_at ASC
     LIMIT ?`,
  );
  const artistSourcesStmt = env.DB.prepare(
    `SELECT * FROM video_sources
     WHERE enabled = 1 AND kind = 'artist' AND channel_id LIKE 'UC%'
       ${staleFilter}
     ORDER BY last_checked_at ASC
     LIMIT 4`,
  );

  const [{ results: channels }, { results: artistSources }] = await Promise.all([
    opts?.staleHours
      ? channelsStmt.bind(staleCutoff, limitChannels).all<BandChannelRow>()
      : channelsStmt.bind(limitChannels).all<BandChannelRow>(),
    opts?.staleHours
      ? artistSourcesStmt.bind(staleCutoff).all<VideoSourceRow>()
      : artistSourcesStmt.all<VideoSourceRow>(),
  ]);

  const approvedTargets: BandScanTarget[] = channels.map((c) => ({
    channelId: c.channel_id,
    name: c.name,
    sourceKind: 'approved_channel',
    channelKind: c.kind,
    festivalBrand: c.festival_brand,
    ownerArtistNames: [],
  }));

  const approvedIds = new Set(approvedTargets.map((t) => t.channelId));
  const artistTargets: BandScanTarget[] = artistSources
    .filter((s) => !approvedIds.has(s.channel_id))
    .map((s) => ({
      channelId: s.channel_id,
      name: s.handle || s.channel_id,
      sourceKind: 'artist_channel',
      channelKind: 'artist',
      festivalBrand: null,
      ownerArtistNames: JSON.parse(s.artist_names_json || '[]') as string[],
    }));

  const res = await processBandTargets(env, [...approvedTargets, ...artistTargets], apiKey);
  return { ...res, remaining: 0 };
}

export async function backfillBandSetsForArtist(
  env: Env,
  artistName: string,
): Promise<{ found: number; scanned: number }> {
  const apiKey = await getYoutubeApiKey(env);
  if (!apiKey) throw new Error('YouTube API key is required to search for pro-shot sets.');
  const cleanName = artistName.trim();
  if (cleanName.length < 2) throw new Error('Enter an artist name.');

  const [
    { results: approvedChannels },
    { results: artistSources },
    { results: allActiveArtists },
    djNamesLower,
  ] = await Promise.all([
    env.DB.prepare('SELECT channel_id, kind, festival_brand FROM band_channels WHERE enabled = 1').all<
      Pick<BandChannelRow, 'channel_id' | 'kind' | 'festival_brand'>
    >(),
    env.DB.prepare("SELECT channel_id, artist_names_json FROM video_sources WHERE enabled = 1 AND kind = 'artist'").all<
      Pick<VideoSourceRow, 'channel_id' | 'artist_names_json'>
    >(),
    env.DB.prepare('SELECT name, genre FROM artists WHERE active = 1').all<{ name: string; genre: string | null }>(),
    getActiveDjNamesLower(env.DB),
  ]);

  if (djNamesLower.has(cleanName.toLowerCase())) {
    return { found: 0, scanned: 0 };
  }
  const activeArtists = allActiveArtists.filter((a) => !djNamesLower.has(a.name.trim().toLowerCase()));

  const approvedMap = new Map(approvedChannels.map((c) => [c.channel_id, c]));
  const artistChannelIds = new Set(artistSources.map((s) => s.channel_id));
  const ownChannelIds = artistSources
    .filter((s) => {
      const names = JSON.parse(s.artist_names_json || '[]') as string[];
      return names.some((n) => n.trim().toLowerCase() === cleanName.toLowerCase());
    })
    .map((s) => s.channel_id);

  const artistGenreByLower = new Map(activeArtists.map((a) => [a.name.trim().toLowerCase(), a.genre || 'Other']));

  // 1) Check the band's own mapped YouTube channel uploads playlist (2 quota units for 100 videos!)
  const ownUploadIds: string[] = [];
  for (const chId of ownChannelIds.slice(0, 2)) {
    const ids = await fetchChannelUploadsPlaylistIds(chId, apiKey, 100);
    ownUploadIds.push(...ids);
  }

  // 2) YouTube Search for pro-shot / full show / major festivals
  const query = `"${cleanName}" ("pro-shot" OR "full set" OR "full concert" OR "full show" OR "ARTE" OR "Wacken" OR "Hellfest" OR "hate5six" OR "aliveproduction")`;
  const qs = new URLSearchParams({
    part: 'id',
    type: 'video',
    videoDuration: 'long',
    order: 'relevance',
    maxResults: '20',
    q: query,
    key: apiKey,
  });
  const res = await fetch(`${YT_API_ROOT}/search?${qs.toString()}`).catch(() => null);
  const searchIds = res?.ok
    ? (((await res.json()) as { items?: Array<{ id?: { videoId?: string } }> }).items || [])
        .map((i) => i.id?.videoId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];

  const rawIds = [...new Set([...ownUploadIds, ...searchIds])];
  const existingSet = await fetchExistingIds(env.DB, 'band_sets', rawIds);
  const videoIds = rawIds.filter((id) => !existingSet.has(id));
  const detailsMap = await fetchYoutubeVideoDetailsFullBatch(videoIds, apiKey);
  const stmts: D1PreparedStatement[] = [];
  let found = 0;

  for (const detail of detailsMap.values()) {
    const approved = approvedMap.get(detail.channelId);
    const isOwnChannel = artistChannelIds.has(detail.channelId);
    const sourceKind = approved ? 'approved_channel' : isOwnChannel ? 'artist_channel' : 'proshot_search';

    if (
      !isBandFullSetCandidate({
        title: detail.title,
        description: detail.description,
        durationSeconds: detail.durationSeconds,
        tags: detail.tags,
        sourceKind,
        channelKind: approved?.kind,
        channelName: detail.channelTitle,
      })
    ) {
      continue;
    }

    if (!bandTitleMatchesArtist(detail.title, cleanName)) continue;

    const matched = matchBandsInTitle(
      detail.title,
      activeArtists.map((a) => a.name),
    );
    const finalMatched = matched.length > 0 ? matched : [cleanName];
    const festival = extractBandFestival(detail.title, detail.channelTitle, approved?.festival_brand);
    const genre =
      finalMatched
        .map((n) => artistGenreByLower.get(n.trim().toLowerCase()))
        .find((g) => g && g !== 'Other') || 'Other';

    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO band_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_artists_json, festival, genre, is_proshot, source_kind
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      ).bind(
        detail.id,
        detail.title,
        detail.channelTitle,
        detail.channelId,
        detail.publishedAt,
        detail.thumbnailUrl,
        `https://www.youtube.com/watch?v=${detail.id}`,
        detail.description.slice(0, 4000),
        detail.durationSeconds,
        JSON.stringify(finalMatched),
        festival,
        genre,
        sourceKind,
      ),
    );
    found++;
  }

  for (let i = 0; i < stmts.length; i += 35) {
    await env.DB.batch(stmts.slice(i, i + 35));
  }

  return { found, scanned: detailsMap.size };
}

export async function backfillBandSetsForChannel(
  env: Env,
  channelId: string,
  maxItems = 150,
): Promise<{ found: number; scanned: number }> {
  const apiKey = await getYoutubeApiKey(env);
  if (!apiKey) {
    throw new Error('YouTube API key is required to scan a channel archive.');
  }

  const ch = await env.DB.prepare('SELECT * FROM band_channels WHERE channel_id = ?')
    .bind(channelId)
    .first<BandChannelRow>();
  if (!ch) throw new Error('Channel not found');

  const [{ results: allActiveArtists }, djNamesLower] = await Promise.all([
    env.DB.prepare('SELECT name, genre FROM artists WHERE active = 1').all<
      Pick<ArtistRow, 'name'> & { genre: string | null }
    >(),
    getActiveDjNamesLower(env.DB),
  ]);
  const activeArtists = allActiveArtists.filter((a) => !djNamesLower.has(a.name.trim().toLowerCase()));
  const artistGenreByLower = new Map(activeArtists.map((a) => [a.name.trim().toLowerCase(), a.genre || 'Other']));

  const uploadIds = await fetchChannelUploadsPlaylistIds(channelId, apiKey, maxItems);
  const existingSet = await fetchExistingIds(env.DB, 'band_sets', uploadIds);
  const newIds = uploadIds.filter((id) => !existingSet.has(id));
  const detailsMap = await fetchYoutubeVideoDetailsFullBatch(newIds, apiKey);

  const stmts: D1PreparedStatement[] = [];
  let found = 0;

  for (const detail of detailsMap.values()) {
    if (detail.durationSeconds === null) continue;
    if (
      !isBandFullSetCandidate({
        title: detail.title,
        description: detail.description,
        durationSeconds: detail.durationSeconds,
        tags: detail.tags,
        sourceKind: 'approved_channel',
        channelKind: ch.kind,
        channelName: detail.channelTitle || ch.name,
      })
    ) {
      continue;
    }

    const finalMatched = matchBandsInTitle(
      detail.title,
      activeArtists.map((a) => a.name),
    );
    if (finalMatched.length === 0) continue;
    const festival = extractBandFestival(detail.title, detail.channelTitle || ch.name, ch.festival_brand);
    const genre =
      finalMatched
        .map((n) => artistGenreByLower.get(n.trim().toLowerCase()))
        .find((g) => g && g !== 'Other') || 'Other';

    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO band_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_artists_json, festival, genre, is_proshot, source_kind
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'approved_channel')`,
      ).bind(
        detail.id,
        detail.title,
        detail.channelTitle || ch.name,
        channelId,
        detail.publishedAt,
        detail.thumbnailUrl,
        `https://www.youtube.com/watch?v=${detail.id}`,
        detail.description.slice(0, 4000),
        detail.durationSeconds,
        JSON.stringify(finalMatched),
        festival,
        genre,
      ),
    );
    found++;
  }

  stmts.push(
    env.DB.prepare('UPDATE band_channels SET last_checked_at = ? WHERE channel_id = ?').bind(
      new Date().toISOString(),
      channelId,
    ),
  );
  for (let i = 0; i < stmts.length; i += 35) {
    await env.DB.batch(stmts.slice(i, i + 35));
  }

  return { found, scanned: detailsMap.size };
}

export function formatBandSetRow(row: BandSetRow, rating = 0) {
  return {
    id: row.id,
    itemId: `bandset:${row.id}`,
    title: row.title,
    channelName: row.channel_name,
    channelId: row.channel_id,
    publishedAt: row.published_at,
    date: (row.published_at || '').slice(0, 10),
    thumbnailUrl: row.thumbnail_url,
    url: row.url,
    durationSeconds: row.duration_seconds,
    matchedArtists: JSON.parse(row.matched_artists_json || '[]') as string[],
    festival: row.festival,
    genre: row.genre || 'Other',
    isProShot: Boolean(row.is_proshot),
    sourceKind: row.source_kind,
    rating,
  };
}

export interface BandSmartAddPreview {
  kind: 'video' | 'channel' | 'playlist' | 'search';
  video?: {
    id: string;
    title: string;
    channelName: string;
    channelId: string;
    publishedAt: string;
    thumbnailUrl: string;
    url: string;
    description: string;
    durationSeconds: number | null;
    festival: string | null;
  };
  playlistId?: string;
  playlistCount?: number;
  suggestedArtists: Array<{
    mbid: string | null;
    name: string;
    alreadyTracked: boolean;
    genre?: string;
  }>;
  suggestedChannel?: {
    channelId: string;
    name: string;
    handle: string | null;
    kind: 'festival' | 'proshot' | 'session';
    festivalBrand: string | null;
    alreadyTracked: boolean;
    recentSampleCount?: number;
  };
}

export interface BandSmartAddCommitPayload {
  artists?: Array<{ mbid: string; name: string }>;
  channel?: {
    channelId: string;
    name: string;
    handle?: string | null;
    kind: 'festival' | 'proshot' | 'session';
    festivalBrand?: string | null;
  } | null;
  saveVideo?: {
    id: string;
    title: string;
    channelName: string;
    channelId: string;
    publishedAt: string;
    thumbnailUrl: string;
    url: string;
    description: string;
    durationSeconds: number | null;
    festival: string | null;
  } | null;
  videoArtistNames?: string[];
  playlistId?: string | null;
}

function inferBandChannelKind(name: string): 'festival' | 'proshot' | 'session' {
  const lower = name.toLowerCase();
  if (/\b(?:kexp|audiotree|tiny\s+desk|session|sessions|radio|bbc|triple\s*j|la\s+blogoth|colors)\b/i.test(lower)) {
    return 'session';
  }
  if (
    /\b(?:fest|festival|open\s+air|wacken|download|hellfest|rock\s+am|rock\s+im|resurrection|bloodstock|outbreak|sound\s+and\s+fury|furnace|summer\s+breeze|graspop|brutal\s+assault)\b/i.test(
      lower,
    )
  ) {
    return 'festival';
  }
  return 'proshot';
}

function extractLeadingBandName(title: string): string | null {
  const cleaned = title.replace(/^\s*(?:\[[^\]]+\]|\([^)]+\))\s*/g, '').trim();
  const m = /^([^|\-–—@]+?)(?:\s+(?:[-–—|@]|live\b|full\s+set\b|full\s+concert\b))/i.exec(cleaned);
  const candidate = (m ? m[1] : '').replace(/["']/g, '').trim();
  if (candidate.length >= 2 && candidate.length <= 60) return candidate;
  return null;
}

export async function inspectBandYoutubeInput(env: Env, rawInput: string): Promise<BandSmartAddPreview> {
  const input = rawInput.trim();
  if (!input) throw new Error('Paste a YouTube link or enter a band name.');
  const apiKey = await getYoutubeApiKey(env);
  const contact = env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
  const parsed = extractYoutubeIdFromUrl(input);

  const [{ results: activeArtists }, { results: existingChannels }] = await Promise.all([
    env.DB.prepare('SELECT mbid, name, genre FROM artists WHERE active = 1').all<
      Pick<ArtistRow, 'mbid' | 'name'> & { genre: string | null }
    >(),
    env.DB.prepare('SELECT channel_id FROM band_channels').all<{ channel_id: string }>(),
  ]);
  const trackedChannelIds = new Set(existingChannels.map((c) => c.channel_id));
  const trackedByLower = new Map(activeArtists.map((a) => [a.name.trim().toLowerCase(), a]));

  if (parsed.kind === 'video') {
    let title = '';
    let channelName = '';
    let channelId = '';
    let publishedAt = new Date().toISOString();
    let thumbnailUrl = `https://i.ytimg.com/vi/${parsed.value}/hqdefault.jpg`;
    let description = '';
    let durationSeconds: number | null = null;

    if (apiKey) {
      const map = await fetchYoutubeVideoDetailsFullBatch([parsed.value], apiKey);
      const detail = map.get(parsed.value);
      if (detail) {
        title = detail.title;
        channelName = detail.channelTitle;
        channelId = detail.channelId;
        publishedAt = detail.publishedAt;
        thumbnailUrl = detail.thumbnailUrl;
        description = detail.description;
        durationSeconds = detail.durationSeconds;
      }
    }

    if (!title) {
      const oeRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${parsed.value}`)}&format=json`,
      ).catch(() => null);
      if (!oeRes?.ok) throw new Error('Could not load details for that YouTube video.');
      const oe = (await oeRes.json()) as { title?: string; author_name?: string; author_url?: string };
      title = oe.title || 'Untitled video';
      channelName = oe.author_name || '';
      if (oe.author_url) {
        const ch = await resolveYoutubeChannel(oe.author_url, apiKey).catch(() => null);
        if (ch) channelId = ch.channelId;
      }
    }

    const festival = extractBandFestival(title, channelName);
    const matchedNames = new Set(
      matchBandsInTitle(
        title,
        activeArtists.map((a) => a.name),
      ),
    );
    const matched = activeArtists.filter((a) => matchedNames.has(a.name));
    const suggestedArtists: BandSmartAddPreview['suggestedArtists'] = matched.map((a) => ({
      mbid: a.mbid,
      name: a.name,
      alreadyTracked: true,
      genre: a.genre || 'Other',
    }));

    if (suggestedArtists.length === 0) {
      const guess = extractLeadingBandName(title);
      if (guess) {
        const mb = await searchMusicBrainzArtists(guess, contact, 2).catch(() => []);
        for (const m of mb) {
          const existing = trackedByLower.get(m.name.trim().toLowerCase());
          suggestedArtists.push({
            mbid: m.id,
            name: m.name,
            alreadyTracked: Boolean(existing),
            genre: existing?.genre || undefined,
          });
        }
      }
    }

    return {
      kind: 'video',
      video: {
        id: parsed.value,
        title,
        channelName,
        channelId,
        publishedAt,
        thumbnailUrl,
        url: `https://www.youtube.com/watch?v=${parsed.value}`,
        description,
        durationSeconds,
        festival,
      },
      suggestedArtists,
      suggestedChannel: channelId
        ? {
            channelId,
            name: channelName || channelId,
            handle: null,
            kind: inferBandChannelKind(channelName || title),
            festivalBrand: festival,
            alreadyTracked: trackedChannelIds.has(channelId),
          }
        : undefined,
    };
  }

  if (parsed.kind === 'channel_id' || parsed.kind === 'handle') {
    const resolved = await resolveYoutubeChannel(parsed.value, apiKey);
    if (!resolved) throw new Error('Could not resolve that YouTube channel.');
    const rss = await fetchChannelRssUploads(resolved.channelId).catch(() => []);
    const festivalBrand = extractBandFestival(resolved.name, resolved.name);
    return {
      kind: 'channel',
      suggestedArtists: [],
      suggestedChannel: {
        channelId: resolved.channelId,
        name: resolved.name,
        handle: resolved.handle,
        kind: inferBandChannelKind(resolved.name),
        festivalBrand,
        alreadyTracked: trackedChannelIds.has(resolved.channelId),
        recentSampleCount: rss.length,
      },
    };
  }

  if (parsed.kind === 'playlist') {
    if (!apiKey) throw new Error('YouTube API key is required to inspect playlists.');
    const videoIds = await fetchAnyPlaylistIds(parsed.value, apiKey, 100);
    if (videoIds.length === 0) throw new Error('No videos found in that playlist.');
    let suggestedChannel: BandSmartAddPreview['suggestedChannel'];
    const firstMap = await fetchYoutubeVideoDetailsFullBatch([videoIds[0]], apiKey);
    const first = firstMap.get(videoIds[0]);
    if (first?.channelId) {
      suggestedChannel = {
        channelId: first.channelId,
        name: first.channelTitle || first.channelId,
        handle: null,
        kind: inferBandChannelKind(first.channelTitle || first.title),
        festivalBrand: extractBandFestival(first.title, first.channelTitle),
        alreadyTracked: trackedChannelIds.has(first.channelId),
      };
    }
    return {
      kind: 'playlist',
      playlistId: parsed.value,
      playlistCount: videoIds.length,
      suggestedArtists: [],
      suggestedChannel,
    };
  }

  // Fallback: MusicBrainz artist search
  const mb = await searchMusicBrainzArtists(input, contact, 5).catch(() => []);
  return {
    kind: 'search',
    suggestedArtists: mb.map((m) => {
      const existing = trackedByLower.get(m.name.trim().toLowerCase());
      return {
        mbid: m.id,
        name: m.name,
        alreadyTracked: Boolean(existing),
        genre: existing?.genre || undefined,
      };
    }),
  };
}

export async function commitBandSmartAdd(
  env: Env,
  payload: BandSmartAddCommitPayload,
): Promise<{ addedArtists: number; addedChannel: boolean; found: number }> {
  let addedArtists = 0;
  let addedChannel = false;
  let found = 0;

  for (const a of payload.artists || []) {
    if (!a.mbid || !a.name?.trim()) continue;
    await env.DB.prepare(
      `INSERT INTO artists (mbid, name, manual_tracking, active)
       VALUES (?, ?, 1, 1)
       ON CONFLICT(mbid) DO UPDATE SET active = 1, manual_tracking = 1, name = excluded.name`,
    )
      .bind(a.mbid, a.name.trim())
      .run();
    await env.DB.prepare(
      "DELETE FROM blacklist WHERE kind IN ('artist_mbid', 'artist_name') AND (value = ? OR LOWER(value) = LOWER(?))",
    )
      .bind(a.mbid, a.name.trim())
      .run();
    addedArtists++;
  }

  if (payload.channel?.channelId) {
    const ch = payload.channel;
    await env.DB.prepare(
      `INSERT INTO band_channels (channel_id, name, handle, kind, festival_brand, enabled, is_starter)
       VALUES (?, ?, ?, ?, ?, 1, 0)
       ON CONFLICT(channel_id) DO UPDATE SET
         name = excluded.name,
         handle = COALESCE(excluded.handle, band_channels.handle),
         kind = excluded.kind,
         festival_brand = COALESCE(excluded.festival_brand, band_channels.festival_brand),
         enabled = 1`,
    )
      .bind(ch.channelId, ch.name, ch.handle || null, ch.kind || 'proshot', ch.festivalBrand || null)
      .run();
    addedChannel = true;
    const scanRes = await scanSpecificBandChannels(env, [ch.channelId]).catch(() => ({ found: 0 }));
    found += scanRes.found;
  }

  if (payload.saveVideo?.id) {
    const v = payload.saveVideo;
    const { results: activeArtists } = await env.DB.prepare(
      'SELECT name, genre FROM artists WHERE active = 1',
    ).all<{ name: string; genre: string | null }>();
    const artistGenreByLower = new Map(activeArtists.map((a) => [a.name.trim().toLowerCase(), a.genre || 'Other']));
    const matched =
      payload.videoArtistNames && payload.videoArtistNames.length > 0
        ? payload.videoArtistNames
        : matchBandsInTitle(
            v.title,
            activeArtists.map((a) => a.name),
          );
    const finalMatched = [...new Set(matched)];
    const festival = v.festival || extractBandFestival(v.title, v.channelName);
    const genre =
      finalMatched
        .map((n) => artistGenreByLower.get(n.trim().toLowerCase()))
        .find((g) => g && g !== 'Other') || 'Other';

    const res = await env.DB.prepare(
      `INSERT OR IGNORE INTO band_sets (
        id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
        duration_seconds, matched_artists_json, festival, genre, is_proshot, source_kind
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'approved_channel')`,
    )
      .bind(
        v.id,
        v.title,
        v.channelName,
        v.channelId,
        v.publishedAt,
        v.thumbnailUrl,
        v.url,
        (v.description || '').slice(0, 4000),
        v.durationSeconds,
        JSON.stringify(finalMatched),
        festival,
        genre,
      )
      .run();
    if ((res.meta?.changes || 0) > 0) found++;
  }

  if (payload.playlistId) {
    const plRes = await addBandChannelFromInput(
      env,
      `https://www.youtube.com/playlist?list=${payload.playlistId}`,
    ).catch(() => ({ found: 0 }));
    found += plRes.found;
  }

  return { addedArtists, addedChannel, found };
}
