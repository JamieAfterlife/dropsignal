import type { ArtistRow, Env, VideoSourceRow } from '../types';
import { fetchExistingIds, fetchVideoBlacklistForIds, getSettingValue } from '../db';
import { buildRoutedSetInsert, classifyFullSetDestination, loadSetRoutingContext } from './set-routing';

const YT_FEED_ROOT = 'https://www.youtube.com/feeds/videos.xml';
const YT_API_ROOT = 'https://www.googleapis.com/youtube/v3';

export const OFFICIAL_VIDEO_RE =
  /\b(?:official\s+music\s+video|official\s+video|music\s+(?:live\s+)?video|official\s+live\s+video)\b/i;

export const LIVE_CONCERT_RE =
  /\b(?:live\s+(?:in|at|from)\s+[a-z0-9]+|pro[\s-]?shot|full\s+concert|studio\s+live|live\s+(?:performance|session|concert)|blackboard\s+version|the\s+first\s+take|audiotree\s+live|tiny\s+desk)\b|(?:\(|\[)\s*live\s*(?:\)|\])/i;

export const MAYBE_VIDEO_RE = /\b(?:official|music\s+video|premiere)\b/i;

export const EXCLUDED_VIDEO_RE =
  /\b(?:official\s+audio|official\s+stream|audio[\s-]+only|full\s+album(?:\s+stream)?|album\s+stream|full\s+ep(?:\s+stream)?|ep\s+stream|visuali[sz]er|lyrics?\s+video|vlog|behind[\s-]+the[\s-]+(?:scenes|track|song|album|music|video)|track[\s-]+by[\s-]+track|song[\s-]+by[\s-]+song|(?:album|track|song)\s+commentary|trailers?|teasers?|previews?|sneak\s+peek|promos?|promotional|recap|highlights?|vertical\s+videos?|documentary|docuseries|interview|podcast|making\s+of|compilation|unboxing|reaction|tour\s+(?:diary|update|dates)|tickets?\s+on\s+sale|available\s+now|out\s+now|video\s+out\b|out\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight)|available\s+on\s+our\s+channel|full\s+video\s+on|watch\s+us\s+play|pre[\s-]?(?:order|save)|stream\s+now|on\s+(?:apple\s+music|spotify)|collection\b|merch\b|track\s+\d+)\b|(?:^|\s)[a-z0-9-]+\.(?:com|net|org|store|shop)\b|#(short|shorts|vertical|fyp|foryou|tiktok|reels)\b/i;

const ISO_DURATION_RE = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/;

export function stripHashtags(value: string): string {
  return value.replace(/#[a-z0-9_]+/gi, ' ').replace(/\s+/g, ' ').trim();
}

export function countHashtags(value: string): number {
  return (value.match(/#[a-z0-9_]+/gi) || []).length;
}

export const HAS_CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

export function normalizedText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[æÆ]/g, 'ae')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function artistSearchNames(artist: Pick<ArtistRow, 'name' | 'aliases_json'>): string[] {
  const out = [artist.name.trim()].filter(Boolean);
  const seen = new Set(out.map((n) => n.toLowerCase()));
  if (artist.aliases_json) {
    try {
      const parsed = JSON.parse(artist.aliases_json) as unknown[];
      for (const item of parsed) {
        if (typeof item !== 'string') continue;
        const clean = item.trim();
        const key = clean.toLowerCase();
        if (clean && !seen.has(key)) {
          seen.add(key);
          out.push(clean);
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }
  return out;
}

export function nameVariants(value: string): string[] {
  const tokens = normalizedText(value).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const variants = new Set<string>([tokens.join(' ')]);
  const collapsed: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    let end = i;
    while (end < tokens.length && tokens[end].length === 1) end++;
    if (end - i >= 2) {
      collapsed.push(tokens.slice(i, end).join(''));
      i = end;
    } else {
      collapsed.push(tokens[i]);
      i++;
    }
  }
  if (collapsed.length > 0) variants.add(collapsed.join(' '));
  return [...variants];
}

export function titleMentionsArtist(title: string, artist: string): boolean {
  // Never match artist names hidden inside social #hashtags (e.g. #mugshot, #excision)
  const haystack = normalizedText(stripHashtags(title));
  const compactHay = haystack.replace(/\s+/g, '');
  return nameVariants(artist).some((needle) => {
    if (HAS_CJK_RE.test(needle)) {
      const compactNeedle = needle.replace(/\s+/g, '');
      return compactNeedle.length > 0 && compactHay.includes(compactNeedle);
    }
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(haystack);
  });
}

const FEATURE_SEGMENT_RE = /\b(?:feat\.?|ft\.?|featuring|with)\s+([^()[\]|]+?)(?=[()[\]|]|$)/gi;

export function labelTitleMentionsArtist(title: string, artist: string): boolean {
  const variants = nameVariants(artist);
  if (variants.length === 0) return false;
  if (variants.some((v) => v.includes(' ') || HAS_CJK_RE.test(v))) {
    return titleMentionsArtist(title, artist);
  }

  const clean = stripHashtags(title);
  const sepMatch = /\s(?:[-–—|]|\s?["'])\s*|:\s+/.exec(clean);
  const artistSlot = sepMatch ? clean.slice(0, sepMatch.index).trim() : clean;
  const candidateSegments: string[] = [];

  for (const part of artistSlot.split(/\s*(?:&|\+|,|\/|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing|\bwith)\s*/i)) {
    const norm = normalizedText(part);
    if (norm) candidateSegments.push(norm);
  }

  FEATURE_SEGMENT_RE.lastIndex = 0;
  let featMatch: RegExpExecArray | null;
  while ((featMatch = FEATURE_SEGMENT_RE.exec(clean)) !== null) {
    for (const part of featMatch[1].split(/\s*(?:&|\+|,|\/|\bx\b|\band\b)\s*/i)) {
      const norm = normalizedText(part);
      if (norm) candidateSegments.push(norm);
    }
  }

  const needles = new Set(variants);
  return candidateSegments.some((seg) => needles.has(seg));
}

export function parseYoutubeDuration(iso: string | undefined): number | null {
  if (!iso) return null;
  const m = ISO_DURATION_RE.exec(iso.trim());
  if (!m) return null;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const s = Number(m[3] || 0);
  return h * 3600 + min * 60 + s;
}

export function isExcludedVideo(
  title: string,
  durationSeconds?: number | null,
  tags?: string[],
): boolean {
  if (EXCLUDED_VIDEO_RE.test(title)) return true;
  // Social clips / TikToks / Shorts almost always stuff 3+ hashtags into the title
  if (countHashtags(title) >= 3) return true;
  // Real music videos & live songs are >= 90s; short cellphone clips & promos are shorter
  if (durationSeconds !== null && durationSeconds !== undefined && durationSeconds < 90) return true;
  // Only apply short-form SEO tag filtering when duration is unknown or < 90s
  // (full-length music videos often carry "shorts"/"tiktok" tags for discoverability)
  if (durationSeconds === null || durationSeconds === undefined || durationSeconds < 90) {
    const badTags = new Set(['short', 'shorts', 'vertical', 'verticalvideo', 'vertical video', 'fyp', 'tiktok']);
    if ((tags || []).some((t) => badTags.has(t.toLowerCase().trim().replace(/^#/, '')))) return true;
  }
  return false;
}

const NON_SONG_ARTIST_TITLE_RE =
  /\b(?:episode|part\s+\d+|tour|update|announc(?:e|ement|ing)|merch|stream|audio|cover|playthrough|drum\s+cam|guitar\s+cam|bass\s+cam)\b/i;

export function isCleanArtistSongTitle(title: string, mappedArtists: string[]): boolean {
  if (countHashtags(title) > 0) return false;
  const trimmed = title.trim();
  for (const rawName of mappedArtists) {
    const artist = rawName.trim();
    if (!artist) continue;
    const escaped = artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escaped}(?:\\s*[-–—:]\\s+|\\s+["'])(.+)$`, 'i');
    const m = re.exec(trimmed);
    if (!m) continue;
    const song = m[1].replace(/["']\s*$/, '').trim();
    if (song.length >= 2 && song.length <= 90 && !NON_SONG_ARTIST_TITLE_RE.test(song)) {
      return true;
    }
  }
  return false;
}

export function classifyVideo(
  title: string,
  source: { kind: string; artistNames: string[] },
  trackedArtistNames: string[],
): { status: 'auto' | 'review' | 'ignore'; matched: string[]; reason: string } {
  if (isExcludedVideo(title)) {
    return { status: 'ignore', matched: [], reason: 'Excluded ad, teaser, documentary, compilation, or social clip' };
  }

  const cleanTitle = stripHashtags(title);
  const strong = OFFICIAL_VIDEO_RE.test(cleanTitle) || LIVE_CONCERT_RE.test(cleanTitle);
  const maybe = MAYBE_VIDEO_RE.test(cleanTitle);
  const mapped = source.artistNames.map((n) => n.trim()).filter(Boolean);

  if (source.kind === 'artist' && mapped.length > 0) {
    if (strong) {
      return {
        status: 'auto',
        matched: mapped,
        reason: LIVE_CONCERT_RE.test(cleanTitle)
          ? 'Live performance video on artist channel'
          : 'Official video on mapped artist channel',
      };
    }
    if (maybe) {
      return { status: 'review', matched: mapped, reason: 'Artist channel upload with possible official video signal' };
    }
    if (isCleanArtistSongTitle(title, mapped)) {
      return { status: 'auto', matched: mapped, reason: 'Artist - Song video on mapped artist channel' };
    }
    return { status: 'ignore', matched: [], reason: 'No official music-video or live-concert signal' };
  }

  const candidates = mapped.length > 0 ? mapped : trackedArtistNames;
  const matched = [...new Set(candidates.filter((a) => labelTitleMentionsArtist(title, a)))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );
  if (strong && matched.length > 0) {
    return { status: 'auto', matched, reason: 'Official or live music video matching tracked artist' };
  }
  if (maybe && matched.length > 0) {
    return { status: 'review', matched, reason: 'Tracked artist named with uncertain video signal' };
  }
  return { status: 'ignore', matched: [], reason: 'No reliable tracked-artist match' };
}

export interface RawFeedVideo {
  videoId: string;
  title: string;
  publishedAt: string;
  channelName: string;
  channelId: string;
  thumbnailUrl: string;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

/**
 * Fetch a YouTube channel's official public Atom RSS feed (0 YouTube Data API quota!)
 * with status & single retry on transient failure.
 */
export async function fetchChannelRssUploadsWithStatus(
  channelId: string,
  options?: { maxAttempts?: number; onFetch?: () => void },
): Promise<{ ok: boolean; channelName: string; items: RawFeedVideo[] }> {
  if (!channelId.startsWith('UC')) return { ok: false, channelName: channelId, items: [] };
  const url = `${YT_FEED_ROOT}?channel_id=${encodeURIComponent(channelId)}`;
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 2);

  let xml = '';
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      options?.onFetch?.();
      const res = await fetch(url, {
        headers: { Accept: 'application/atom+xml', 'User-Agent': 'DropSignal/3.0' },
      });
      if (res.ok) {
        xml = await res.text();
        break;
      }
    } catch {
      // retry once below
    }
    if (attempt + 1 < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  if (!xml) return { ok: false, channelName: channelId, items: [] };

  const channelTitleMatch = /<author>\s*<name>([^<]+)<\/name>/i.exec(xml) || /<title>([^<]+)<\/title>/i.exec(xml);
  const channelName = channelTitleMatch ? decodeXmlEntities(channelTitleMatch[1].trim()) : channelId;
  if (channelName.toLowerCase().endsWith(' - topic')) return { ok: true, channelName, items: [] };

  const entries: RawFeedVideo[] = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    // YouTube RSS tags Shorts with /shorts/ in the alternate link — skip them with zero extra fetches!
    if (/<link[^>]*href="[^"]*\/shorts\//i.test(block)) continue;
    const idMatch = /<yt:videoId>([^<]+)<\/yt:videoId>/i.exec(block);
    const titleMatch = /<title>([^<]+)<\/title>/i.exec(block);
    const pubMatch = /<published>([^<]+)<\/published>/i.exec(block);
    const thumbMatch = /<media:thumbnail[^>]*url="([^"]+)"/i.exec(block);
    if (!idMatch || !pubMatch) continue;
    const videoId = idMatch[1].trim();
    entries.push({
      videoId,
      title: titleMatch ? decodeXmlEntities(titleMatch[1].trim()) : 'Untitled video',
      publishedAt: pubMatch[1].trim(),
      channelName,
      channelId,
      thumbnailUrl: thumbMatch ? thumbMatch[1] : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    });
  }
  return { ok: true, channelName, items: entries };
}

/**
 * Fetch a YouTube channel's official public Atom RSS feed (0 YouTube Data API quota!).
 */
export async function fetchChannelRssUploads(
  channelId: string,
  options?: { maxAttempts?: number; onFetch?: () => void },
): Promise<RawFeedVideo[]> {
  const res = await fetchChannelRssUploadsWithStatus(channelId, options);
  return res.items;
}

export interface YoutubeVideoDetailFull {
  id: string;
  title: string;
  description: string;
  channelId: string;
  channelTitle: string;
  publishedAt: string;
  thumbnailUrl: string;
  durationSeconds: number | null;
  tags: string[];
  categoryId?: string | null;
}

/**
 * Fetch up to `maxItems` recent upload video IDs from a channel's automatic `UU...` uploads playlist.
 * Costs only 1 YouTube API quota unit per 50 videos (100x cheaper than search.list!).
 */
export async function fetchChannelUploadsPlaylistIds(
  channelId: string,
  apiKey: string,
  maxItems = 150,
): Promise<string[]> {
  if (!apiKey || !channelId.startsWith('UC')) return [];
  const uploadsPlaylistId = `UU${channelId.slice(2)}`;
  const ids: string[] = [];
  let pageToken = '';

  while (ids.length < maxItems) {
    const qs = new URLSearchParams({
      part: 'contentDetails',
      playlistId: uploadsPlaylistId,
      maxResults: '50',
      key: apiKey,
    });
    if (pageToken) qs.set('pageToken', pageToken);

    const res = await fetch(`${YT_API_ROOT}/playlistItems?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
    }).catch(() => null);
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

/**
 * Fetch full snippet + duration for up to 50 video IDs in ONE YouTube Data API call (1 quota unit).
 */
export async function fetchYoutubeVideoDetailsFullBatch(
  videoIds: string[],
  apiKey: string,
): Promise<Map<string, YoutubeVideoDetailFull>> {
  const out = new Map<string, YoutubeVideoDetailFull>();
  if (!apiKey || videoIds.length === 0) return out;
  const capped = [...new Set(videoIds)].slice(0, 250);
  for (let i = 0; i < capped.length; i += 50) {
    const chunk = capped.slice(i, i + 50);
    const qs = new URLSearchParams({
      part: 'contentDetails,snippet',
      id: chunk.join(','),
      key: apiKey,
    });
    const res = await fetch(`${YT_API_ROOT}/videos?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) continue;
    const data = (await res.json()) as {
      items?: Array<{
        id?: string;
        contentDetails?: { duration?: string };
        snippet?: {
          title?: string;
          description?: string;
          channelId?: string;
          channelTitle?: string;
          publishedAt?: string;
          categoryId?: string;
          tags?: string[];
          thumbnails?: {
            maxres?: { url?: string };
            high?: { url?: string };
            medium?: { url?: string };
            default?: { url?: string };
          };
        };
      }>;
    };
    for (const item of data.items || []) {
      if (!item.id) continue;
      const sn = item.snippet;
      const thumb =
        sn?.thumbnails?.high?.url ||
        sn?.thumbnails?.medium?.url ||
        sn?.thumbnails?.default?.url ||
        `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`;
      out.set(item.id, {
        id: item.id,
        title: sn?.title || 'Untitled video',
        description: sn?.description || '',
        channelId: sn?.channelId || '',
        channelTitle: sn?.channelTitle || '',
        publishedAt: sn?.publishedAt || new Date().toISOString(),
        thumbnailUrl: thumb,
        durationSeconds: parseYoutubeDuration(item.contentDetails?.duration),
        tags: sn?.tags || [],
        categoryId: sn?.categoryId || null,
      });
    }
  }
  return out;
}

/**
 * Fetch duration & tags for up to 50 brand-new video IDs in ONE YouTube Data API call (1 quota unit).
 */
export async function fetchYoutubeVideoDetailsBatch(
  videoIds: string[],
  apiKey: string,
): Promise<Map<string, { durationSeconds: number | null; tags: string[] }>> {
  const full = await fetchYoutubeVideoDetailsFullBatch(videoIds, apiKey);
  const out = new Map<string, { durationSeconds: number | null; tags: string[] }>();
  for (const [id, detail] of full.entries()) {
    out.set(id, { durationSeconds: detail.durationSeconds, tags: detail.tags });
  }
  return out;
}

export interface ScannedVideoItem {
  id: string;
  title: string;
  channel_name: string;
  channel_id: string;
  published_at: string;
  thumbnail_url: string;
  url: string;
  matched_artists: string[];
  status: 'auto' | 'review';
  duration_seconds: number | null;
  tags: string[];
  reason: string;
}

export async function scanYoutubeBatchDetailed(
  sources: VideoSourceRow[],
  trackedArtists: Array<Pick<ArtistRow, 'name' | 'aliases_json'>>,
  existingVideoIds: Set<string>,
  approvedIds: Set<string>,
  rejectedIds: Set<string>,
  apiKey?: string,
  options?: {
    subrequestBudget?: number;
    resolveVideoState?: (candidateIds: string[]) => Promise<{
      existingIds: Set<string>;
      approvedIds: Set<string>;
      rejectedIds: Set<string>;
    }>;
  },
): Promise<{ videos: ScannedVideoItem[]; checkedChannelIds: string[]; existingVideoIds: Set<string> }> {
  const cutoffMs = Date.now() - 180 * 24 * 60 * 60 * 1000;
  const aliasToCanonical = new Map<string, string>();
  const artistByName = new Map<string, Pick<ArtistRow, 'name' | 'aliases_json'>>();
  const trackedNames: string[] = [];
  for (const a of trackedArtists) {
    artistByName.set(a.name, a);
    for (const term of artistSearchNames(a)) {
      trackedNames.push(term);
      aliasToCanonical.set(term.toLowerCase(), a.name);
    }
  }
  const checkedChannelIds: string[] = [];
  const budget = options?.subrequestBudget ?? 42;
  let subrequestsUsed = 0;

  // Fetch channel RSS feeds in bounded batches of 6 to avoid YouTube RSS rate-limiting.
  // When an API key is available, skip RSS retries (1-unit playlistItems fallback is faster
  // and cheaper in subrequests) and trip a per-batch circuit breaker if an entire chunk fails.
  const feedEntries: Array<{ source: VideoSourceRow; items: RawFeedVideo[] }> = [];
  const fallbackQueue: Array<{ source: VideoSourceRow; ids: string[] }> = [];
  const RSS_CONCURRENCY = 6;
  const fallbackReserve = apiKey ? 6 : 0;
  let rssBlocked = false;

  async function runPlaylistFallbackChunk(targets: VideoSourceRow[]) {
    const remaining = Math.max(0, budget - fallbackReserve - subrequestsUsed);
    if (!apiKey || remaining === 0 || targets.length === 0) return;
    const batch = targets.slice(0, remaining);
    const fbResults = await Promise.all(
      batch.map(async (source) => {
        subrequestsUsed++;
        try {
          const ids = await fetchChannelUploadsPlaylistIds(source.channel_id, apiKey, 15);
          return { source, ok: true, ids };
        } catch {
          return { source, ok: false, ids: [] as string[] };
        }
      }),
    );
    for (const fb of fbResults) {
      if (fb.ids.length > 0) {
        fallbackQueue.push({ source: fb.source, ids: fb.ids });
      } else if (fb.ok) {
        checkedChannelIds.push(fb.source.channel_id);
      }
    }
  }

  for (let i = 0; i < sources.length; i += RSS_CONCURRENCY) {
    if (subrequestsUsed >= budget - fallbackReserve) break;
    const chunk = sources.slice(i, i + RSS_CONCURRENCY);

    if (rssBlocked && apiKey) {
      await runPlaylistFallbackChunk(chunk);
      continue;
    }

    const maxAttempts = apiKey ? 1 : subrequestsUsed >= budget - 10 ? 1 : 2;
    const results = await Promise.all(
      chunk.map(async (source) => ({
        source,
        rss: await fetchChannelRssUploadsWithStatus(source.channel_id, {
          maxAttempts,
          onFetch: () => {
            subrequestsUsed++;
          },
        }),
      })),
    );
    let rssOkCount = 0;
    const failedSources: VideoSourceRow[] = [];
    for (const r of results) {
      if (r.rss.ok) {
        rssOkCount++;
        checkedChannelIds.push(r.source.channel_id);
        feedEntries.push({ source: r.source, items: r.rss.items });
      } else {
        failedSources.push(r.source);
      }
    }
    if (apiKey && chunk.length >= 4 && rssOkCount === 0) {
      rssBlocked = true;
    }
    if (apiKey && failedSources.length > 0) {
      await runPlaylistFallbackChunk(failedSources);
    }
  }

  // Batch all fallback video detail fetches into one call
  if (apiKey && fallbackQueue.length > 0) {
    const allFallbackIds = [...new Set(fallbackQueue.flatMap((f) => f.ids))].slice(0, 200);
    const full = await fetchYoutubeVideoDetailsFullBatch(allFallbackIds, apiKey).catch(
      () => new Map<string, YoutubeVideoDetailFull>(),
    );
    for (const entry of fallbackQueue) {
      const items: RawFeedVideo[] = [];
      for (const vid of entry.ids) {
        const d = full.get(vid);
        if (!d || d.channelTitle.toLowerCase().endsWith(' - topic')) continue;
        items.push({
          videoId: d.id,
          title: d.title,
          publishedAt: d.publishedAt,
          channelName: d.channelTitle || entry.source.channel_id,
          channelId: d.channelId || entry.source.channel_id,
          thumbnailUrl: d.thumbnailUrl,
        });
      }
      checkedChannelIds.push(entry.source.channel_id);
      feedEntries.push({ source: entry.source, items });
    }
  }

  // Collect all post-cutoff candidate IDs so resolveVideoState can check only relevant rows in D1
  const postCutoffEntries: Array<{ source: VideoSourceRow; video: RawFeedVideo }> = [];
  for (const { source, items } of feedEntries) {
    for (const v of items) {
      const pubMs = Date.parse(v.publishedAt);
      if (!Number.isFinite(pubMs) || pubMs < cutoffMs) continue;
      postCutoffEntries.push({ source, video: v });
    }
  }

  let resolvedExisting = existingVideoIds;
  let resolvedApproved = approvedIds;
  let resolvedRejected = rejectedIds;
  if (options?.resolveVideoState && postCutoffEntries.length > 0) {
    const candidateVideoIds = [...new Set(postCutoffEntries.map((e) => e.video.videoId))];
    const state = await options.resolveVideoState(candidateVideoIds);
    resolvedExisting = state.existingIds;
    resolvedApproved = state.approvedIds;
    resolvedRejected = state.rejectedIds;
  }

  const candidates: Array<{
    video: RawFeedVideo;
    source: VideoSourceRow;
    prelimStatus: 'auto' | 'review';
    matched: string[];
    reason: string;
  }> = [];

  const expandedNamesCache = new Map<string, string[]>();
  for (const { source, video: v } of postCutoffEntries) {
    if (resolvedRejected.has(v.videoId)) continue;
    let expandedArtistNames = expandedNamesCache.get(source.channel_id);
    if (!expandedArtistNames) {
      const rawArtistNames: string[] = JSON.parse(source.artist_names_json || '[]');
      expandedArtistNames = [
        ...new Set(
          rawArtistNames.flatMap((n) => {
            const canonical = aliasToCanonical.get(n.trim().toLowerCase());
            const row = canonical ? artistByName.get(canonical) : undefined;
            return row ? artistSearchNames(row) : [n];
          }),
        ),
      ];
      expandedNamesCache.set(source.channel_id, expandedArtistNames);
    }
    const cls = classifyVideo(v.title, { kind: source.kind, artistNames: expandedArtistNames }, trackedNames);
    const canonicalMatched = [
      ...new Set(cls.matched.map((m) => aliasToCanonical.get(m.toLowerCase()) || m)),
    ].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    let status = cls.status;
    let reason = cls.reason;
    if (resolvedApproved.has(v.videoId) && !isExcludedVideo(v.title)) {
      status = 'auto';
      reason = 'Approved in review queue';
    }
    if (status === 'ignore') continue;
    candidates.push({ video: v, source, prelimStatus: status, matched: canonicalMatched, reason });
  }

  // Only call YouTube Data API for NEW video IDs not yet in D1 (1 batched call for up to 50 videos)
  const newIds = [...new Set(candidates.map((c) => c.video.videoId).filter((id) => !resolvedExisting.has(id)))];
  const detailsMap = apiKey ? await fetchYoutubeVideoDetailsBatch(newIds, apiKey) : new Map();

  const accepted: ScannedVideoItem[] = [];

  for (const c of candidates) {
    const detail = detailsMap.get(c.video.videoId);
    const duration = detail?.durationSeconds ?? null;
    const tags = detail?.tags ?? [];
    if (isExcludedVideo(c.video.title, duration, tags)) continue;
    accepted.push({
      id: c.video.videoId,
      title: c.video.title,
      channel_name: c.video.channelName,
      channel_id: c.video.channelId,
      published_at: c.video.publishedAt,
      thumbnail_url: c.video.thumbnailUrl,
      url: `https://www.youtube.com/watch?v=${c.video.videoId}`,
      matched_artists: c.matched,
      status: c.prelimStatus,
      duration_seconds: duration,
      tags,
      reason: c.reason,
    });
  }

  return { videos: accepted, checkedChannelIds, existingVideoIds: resolvedExisting };
}

export async function scanYoutubeBatch(
  sources: VideoSourceRow[],
  trackedArtists: ArtistRow[],
  existingVideoIds: Set<string>,
  approvedIds: Set<string>,
  rejectedIds: Set<string>,
  apiKey?: string,
): Promise<ScannedVideoItem[]> {
  const { videos } = await scanYoutubeBatchDetailed(
    sources,
    trackedArtists,
    existingVideoIds,
    approvedIds,
    rejectedIds,
    apiKey,
  );
  return videos;
}

/**
 * Backfill older official music videos for a single tracked artist by scanning:
 * 1) The artist's own approved YouTube channel(s) via playlistItems (100 uploads, ~2 units)
 * 2) One YouTube Data API search for `"<artist>" "official music video"` (100 units)
 */
export async function backfillVideosForArtist(
  env: Env,
  artistName: string,
): Promise<{ found: number; scanned: number }> {
  const target = artistName.trim();
  if (!target) return { found: 0, scanned: 0 };

  const apiKey = env.YOUTUBE_API_KEY || (await getSettingValue(env.DB, 'youtube_api_key')) || '';
  if (!apiKey) return { found: 0, scanned: 0 };

  const [artistSourcesRes, artistRow] = await Promise.all([
    env.DB.prepare(
      "SELECT channel_id, artist_names_json FROM video_sources WHERE enabled = 1 AND kind = 'artist' AND channel_id LIKE 'UC%'",
    ).all<Pick<VideoSourceRow, 'channel_id' | 'artist_names_json'>>(),
    env.DB.prepare('SELECT name, aliases_json FROM artists WHERE LOWER(name) = LOWER(?)')
      .bind(target)
      .first<Pick<ArtistRow, 'name' | 'aliases_json'>>(),
  ]);

  const matchNames = artistRow ? artistSearchNames(artistRow) : [target];
  const matchNamesLower = new Set(matchNames.map((n) => n.toLowerCase()));
  const artistChannelIds = new Set<string>();

  for (const s of artistSourcesRes.results) {
    try {
      const names = JSON.parse(s.artist_names_json || '[]') as string[];
      if (names.some((n) => matchNamesLower.has(n.trim().toLowerCase()))) {
        artistChannelIds.add(s.channel_id);
      }
    } catch {
      // ignore invalid json
    }
  }

  const candidateIds = new Set<string>();
  const fromArtistPlaylistIds = new Set<string>();

  // 1) Artist's own approved channel uploads (cheap playlistItems)
  for (const cid of artistChannelIds) {
    const ids = await fetchChannelUploadsPlaylistIds(cid, apiKey, 100).catch(() => []);
    for (const id of ids) {
      candidateIds.add(id);
      fromArtistPlaylistIds.add(id);
    }
  }

  // 2) One YouTube search for older label-channel official music videos & live sessions
  try {
    const qs = new URLSearchParams({
      part: 'snippet',
      type: 'video',
      maxResults: '25',
      q: `"${target}" ("official music video" OR "official video" OR "live" OR "blackboard version")`,
      key: apiKey,
    });
    const res = await fetch(`${YT_API_ROOT}/search?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { items?: Array<{ id?: { videoId?: string } }> };
      for (const item of data.items || []) {
        const vid = item.id?.videoId;
        if (vid) candidateIds.add(vid);
      }
    }
  } catch {
    // non-fatal
  }

  if (candidateIds.size === 0) return { found: 0, scanned: 0 };
  const [videoIds, bandSetIds, djSetIds, bl] = await Promise.all([
    fetchExistingIds(env.DB, 'videos', [...candidateIds]),
    fetchExistingIds(env.DB, 'band_sets', [...candidateIds]),
    fetchExistingIds(env.DB, 'dj_sets', [...candidateIds]),
    fetchVideoBlacklistForIds(env.DB, [...candidateIds]),
  ]);
  const existingIds = new Set([...videoIds, ...bandSetIds, ...djSetIds]);

  const filteredIds = [...candidateIds].filter((id) => !bl.rejected.has(id));
  if (filteredIds.length === 0) return { found: 0, scanned: 0 };

  const fullMap = await fetchYoutubeVideoDetailsFullBatch(filteredIds, apiKey);
  const routingCtx = await loadSetRoutingContext(env.DB);
  const statements: D1PreparedStatement[] = [];
  let found = 0;

  for (const detail of fullMap.values()) {
    if (detail.channelTitle.toLowerCase().endsWith(' - topic')) continue;
    if (isExcludedVideo(detail.title, detail.durationSeconds, detail.tags)) continue;

    const isArtistChannel = artistChannelIds.has(detail.channelId) || fromArtistPlaylistIds.has(detail.id);
    const cls = classifyVideo(
      detail.title,
      isArtistChannel
        ? { kind: 'artist', artistNames: matchNames }
        : { kind: 'label', artistNames: [] },
      matchNames,
    );
    if (cls.status !== 'auto') continue;

    if (!existingIds.has(detail.id)) found++;
    const matchedArtists = [artistRow?.name || target];
    const channelName = detail.channelTitle || detail.channelId;
    const destination = classifyFullSetDestination({
      title: detail.title,
      description: detail.description,
      durationSeconds: detail.durationSeconds,
      tags: detail.tags,
      channelName,
      matchedArtists,
      artistGenreByLower: routingCtx.artistGenreByLower,
      djNamesLower: routingCtx.djNamesLower,
    });

    if (destination === 'band_sets' || destination === 'dj_sets') {
      statements.push(
        buildRoutedSetInsert(
          env.DB,
          destination,
          {
            id: detail.id,
            title: detail.title,
            channelName,
            channelId: detail.channelId,
            publishedAt: detail.publishedAt,
            thumbnailUrl: detail.thumbnailUrl,
            url: `https://www.youtube.com/watch?v=${detail.id}`,
            description: detail.description,
            durationSeconds: detail.durationSeconds,
            matchedArtists,
            tags: detail.tags,
          },
          routingCtx,
        ),
      );
      continue;
    }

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
        detail.id,
        detail.title,
        channelName,
        detail.channelId,
        detail.publishedAt,
        detail.thumbnailUrl,
        `https://www.youtube.com/watch?v=${detail.id}`,
        JSON.stringify(matchedArtists),
        'auto',
        detail.durationSeconds,
        JSON.stringify(detail.tags),
        cls.reason,
      ),
    );
  }

  for (let i = 0; i < statements.length; i += 40) {
    await env.DB.batch(statements.slice(i, i + 40));
  }

  return { found, scanned: fullMap.size };
}
