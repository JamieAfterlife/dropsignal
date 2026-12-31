import { fetchExistingIds, getSettings, getSettingValue } from '../db';
import {
  extractDjGenresFromText,
  extractFestivalAndEvent,
  hasMusicOrDjContext,
  isDjFullSetCandidate,
  isFanCompilationOrReupload,
  isObviouslyExcludedDjVideo,
  matchesChannelFilter,
  parentGenresFor,
  parseDjSetMetadata,
  resolveDjSetGenres,
} from '../dj-genres';
import type { DjArtistRow, DjChannelFilterMode, DjChannelRow, DjSetRow, Env } from '../types';
import { mbFetchJson, searchMusicBrainzArtists } from './musicbrainz';
import {
  fetchChannelRssUploads,
  fetchChannelRssUploadsWithStatus,
  fetchChannelUploadsPlaylistIds,
  fetchYoutubeVideoDetailsFullBatch,
  type RawFeedVideo,
} from './youtube';

const YT_API_ROOT = 'https://www.googleapis.com/youtube/v3';
const YT_FEED_ROOT = 'https://www.youtube.com/feeds/videos.xml';

export interface StarterDjChannelDef {
  key: string;
  name: string;
  handle: string;
  channel_id: string | null;
  kind: 'festival' | 'curator' | 'label';
  festival_brand: string | null;
  default_filter_mode: DjChannelFilterMode;
  default_allowed_genres: string[];
}

export const STARTER_DJ_CHANNELS: StarterDjChannelDef[] = [
  {
    key: 'tomorrowland',
    name: 'Tomorrowland',
    handle: '@tomorrowland',
    channel_id: 'UCsN8M73DMWa8SPp5o_0IAQQ',
    kind: 'festival',
    festival_brand: 'Tomorrowland',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'coachella',
    name: 'Coachella',
    handle: '@Coachella',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Coachella',
    default_filter_mode: 'tracked_or_genres',
    default_allowed_genres: ['House', 'Techno', 'Trance', 'Drum & Bass', 'Dubstep & Bass'],
  },
  {
    key: 'ultra',
    name: 'UMF TV (Ultra)',
    handle: '@UMFTV',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Ultra',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'insomniac',
    name: 'Insomniac (EDC)',
    handle: '@insomniac',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'EDC',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'lost_lands',
    name: 'Lost Lands',
    handle: '@LostLandsFestival',
    channel_id: null,
    kind: 'festival',
    festival_brand: 'Lost Lands',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'boiler_room',
    name: 'Boiler Room',
    handle: '@boilerroom',
    channel_id: 'UCGBpxWJr9FNOcFYA5GkKrMg',
    kind: 'curator',
    festival_brand: 'Boiler Room',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'cercle',
    name: 'Cercle',
    handle: '@Cercle',
    channel_id: 'UCPKT_csvP72boVX0XrMtagQ',
    kind: 'curator',
    festival_brand: 'Cercle',
    default_filter_mode: 'all',
    default_allowed_genres: [],
  },
  {
    key: 'mixmag',
    name: 'Mixmag',
    handle: '@mixmag',
    channel_id: null,
    kind: 'curator',
    festival_brand: 'Mixmag',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'hor_berlin',
    name: 'HÖR BERLIN',
    handle: '@HORBERLIN',
    channel_id: null,
    kind: 'curator',
    festival_brand: 'HÖR Berlin',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'asot',
    name: 'A State of Trance',
    handle: '@asot',
    channel_id: null,
    kind: 'curator',
    festival_brand: 'A State of Trance',
    default_filter_mode: 'tracked_or_genres',
    default_allowed_genres: ['Trance'],
  },
  {
    key: 'defected',
    name: 'Defected Records',
    handle: '@DefectedRecords',
    channel_id: null,
    kind: 'label',
    festival_brand: 'Defected',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'ukf_dnb',
    name: 'UKF Drum & Bass',
    handle: '@UKFDrumandBass',
    channel_id: null,
    kind: 'label',
    festival_brand: null,
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'liquicity',
    name: 'Liquicity',
    handle: '@Liquicity',
    channel_id: null,
    kind: 'label',
    festival_brand: 'Liquicity',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
  {
    key: 'drumcode',
    name: 'Drumcode',
    handle: '@DrumcodeOfficial',
    channel_id: null,
    kind: 'label',
    festival_brand: 'Drumcode',
    default_filter_mode: 'tracked_djs',
    default_allowed_genres: [],
  },
];

function slugifyDjId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `dj-${Date.now()}`;
}

const IMPLAUSIBLE_SENTENCE_START_RE =
  /^(?:seeing|how|all|the\s+only|we'll|we\s+will|when|what|why|watch|this|that|here|welcome|road\s+to|presents)\b/i;

const FESTIVAL_EVENT_NAME_RE =
  /\b(?:tomorrowland|coachella|ultra\s+music\s+festival|umf|edc|electric\s+daisy\s+carnival|lost\s+lands|boiler\s+room|cercle|defqon|awakenings|time\s+warp|creamfields|parookaville|mysteryland|shambhala|bass\s+canyon|rampage|printworks|dekmantel|kappa\s+futur|beyond\s+wonderland|dreamstate|escape\s+halloween|nocturnal\s+wonderland|verknipt|kinetic\s*field|circuit\s+grounds|neon\s+garden|cosmic\s+meadow|main\s*stage)\b|^(?:edc|boo|dreamstate|escape|nocturnal|insomniac)\s+/i;

export function isPlausibleDjName(name: string): boolean {
  const cleaned = name.trim();
  if (cleaned.length < 2 || cleaned.length > 36) return false;
  // Reject @mentions, questions, exclamations, colons, commas (multi-artist track credits), or emojis/pictographs
  if (/[@?!:,]/.test(cleaned)) return false;
  if (/[\p{Extended_Pictographic}\u2600-\u27BF]/u.test(cleaned)) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  if (IMPLAUSIBLE_SENTENCE_START_RE.test(cleaned)) return false;
  if (FESTIVAL_EVENT_NAME_RE.test(cleaned)) return false;
  return true;
}

export function extractYoutubeIdFromUrl(input: string): {
  kind: 'video' | 'playlist' | 'channel_id' | 'handle' | 'search';
  value: string;
} {
  const trimmed = input.trim();
  if (!trimmed) return { kind: 'search', value: '' };

  if (/^UC[a-zA-Z0-9_-]{20,}$/.test(trimmed)) {
    return { kind: 'channel_id', value: trimmed };
  }
  if (/^@[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return { kind: 'handle', value: trimmed };
  }

  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    const host = u.hostname.replace(/^www\.|^m\./i, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id) return { kind: 'video', value: id };
    }

    if (host === 'youtube.com' || host === 'music.youtube.com') {
      const v = u.searchParams.get('v');
      if (v) return { kind: 'video', value: v };

      const list = u.searchParams.get('list');
      if (list && (u.pathname.includes('/playlist') || !v)) {
        return { kind: 'playlist', value: list };
      }

      const liveMatch = /^\/(?:live|shorts|embed)\/([a-zA-Z0-9_-]{6,})/.exec(u.pathname);
      if (liveMatch?.[1]) return { kind: 'video', value: liveMatch[1] };

      const chMatch = /^\/channel\/(UC[a-zA-Z0-9_-]{20,})/.exec(u.pathname);
      if (chMatch?.[1]) return { kind: 'channel_id', value: chMatch[1] };

      const handleMatch = /^\/(@[a-zA-Z0-9._-]+)/.exec(u.pathname);
      if (handleMatch?.[1]) return { kind: 'handle', value: handleMatch[1] };

      const customMatch = /^\/(?:c|user)\/([a-zA-Z0-9._-]+)/.exec(u.pathname);
      if (customMatch?.[1]) return { kind: 'handle', value: customMatch[1] };
    }
  } catch {
    // Plain text DJ name search
  }

  return { kind: 'search', value: trimmed };
}

export async function getYoutubeApiKey(env: Env): Promise<string | undefined> {
  if (env.YOUTUBE_API_KEY) return env.YOUTUBE_API_KEY;
  const val = await getSettingValue(env.DB, 'youtube_api_key');
  return val || undefined;
}

export async function resolveYoutubeChannel(
  identifier: string,
  apiKey?: string,
): Promise<{ channelId: string; name: string; handle: string | null } | null> {
  const clean = identifier.trim();
  if (!clean) return null;

  if (clean.startsWith('UC') && apiKey) {
    const qs = new URLSearchParams({ part: 'snippet', id: clean, key: apiKey });
    const res = await fetch(`${YT_API_ROOT}/channels?${qs.toString()}`);
    if (res.ok) {
      const data = (await res.json()) as {
        items?: Array<{ id?: string; snippet?: { title?: string; customUrl?: string } }>;
      };
      const item = data.items?.[0];
      if (item?.id) {
        return {
          channelId: item.id,
          name: item.snippet?.title || item.id,
          handle: item.snippet?.customUrl || null,
        };
      }
    }
  }

  if (clean.startsWith('@') && apiKey) {
    const qs = new URLSearchParams({ part: 'snippet', forHandle: clean.replace(/^@/, ''), key: apiKey });
    const res = await fetch(`${YT_API_ROOT}/channels?${qs.toString()}`);
    if (res.ok) {
      const data = (await res.json()) as {
        items?: Array<{ id?: string; snippet?: { title?: string; customUrl?: string } }>;
      };
      const item = data.items?.[0];
      if (item?.id) {
        return {
          channelId: item.id,
          name: item.snippet?.title || clean,
          handle: item.snippet?.customUrl || clean,
        };
      }
    }
  }

  if (clean.startsWith('UC')) {
    const rss = await fetchChannelRssUploads(clean).catch(() => []);
    return {
      channelId: clean,
      name: rss[0]?.channelName || clean,
      handle: null,
    };
  }

  // Fallback: fetch YouTube channel page HTML to extract canonical channelId
  const path = clean.startsWith('@') ? clean : `@${clean}`;
  const res = await fetch(`https://www.youtube.com/${encodeURI(path)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DropSignal/3.4)', 'Accept-Language': 'en-US,en;q=0.9' },
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const html = await res.text();
  const idMatch =
    /<link[^>]+rel="canonical"[^>]+href="https:\/\/www\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{20,})"/.exec(html) ||
    /"externalId":"(UC[a-zA-Z0-9_-]{20,})"/.exec(html) ||
    /<meta[^>]+itemprop="identifier"[^>]+content="(UC[a-zA-Z0-9_-]{20,})"/.exec(html);
  if (!idMatch?.[1]) return null;
  const titleMatch =
    /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/.exec(html) ||
    /<title>([^<]+?)(?:\s*-\s*YouTube)?<\/title>/.exec(html);
  return {
    channelId: idMatch[1],
    name: titleMatch?.[1]?.trim() || clean,
    handle: clean.startsWith('@') ? clean : null,
  };
}

async function fetchPlaylistRss(playlistId: string): Promise<RawFeedVideo[]> {
  const url = `${YT_FEED_ROOT}?playlist_id=${encodeURIComponent(playlistId)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/atom+xml', 'User-Agent': 'DropSignal/3.4' },
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const entries: RawFeedVideo[] = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const idMatch = /<yt:videoId>([^<]+)<\/yt:videoId>/i.exec(block);
    const titleMatch = /<title>([^<]+)<\/title>/i.exec(block);
    const pubMatch = /<published>([^<]+)<\/published>/i.exec(block);
    const authorMatch = /<author>\s*<name>([^<]+)<\/name>/i.exec(block);
    const chIdMatch = /<yt:channelId>([^<]+)<\/yt:channelId>/i.exec(block);
    const thumbMatch = /<media:thumbnail[^>]*url="([^"]+)"/i.exec(block);
    if (!idMatch || !pubMatch) continue;
    const videoId = idMatch[1].trim();
    entries.push({
      videoId,
      title: (titleMatch?.[1] || 'Untitled video').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'"),
      publishedAt: pubMatch[1].trim(),
      channelName: (authorMatch?.[1] || '').replace(/&amp;/g, '&').trim(),
      channelId: chIdMatch?.[1]?.trim() || '',
      thumbnailUrl: thumbMatch?.[1] || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    });
  }
  return entries;
}

async function fetchYoutubeVideoFallback(videoId: string): Promise<{
  id: string;
  title: string;
  description: string;
  channelId: string;
  channelTitle: string;
  publishedAt: string;
  thumbnailUrl: string;
  durationSeconds: number | null;
  tags: string[];
} | null> {
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
  const oembedRes = await fetch(oembedUrl).catch(() => null);
  let title = '';
  let channelTitle = '';
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  if (oembedRes?.ok) {
    const oembed = (await oembedRes.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
    title = oembed.title || '';
    channelTitle = oembed.author_name || '';
    if (oembed.thumbnail_url) thumbnailUrl = oembed.thumbnail_url;
  }

  let channelId = '';
  let description = '';
  let durationSeconds: number | null = null;
  let publishedAt = new Date().toISOString();

  const pageRes = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DropSignal/3.4)', 'Accept-Language': 'en-US,en;q=0.9' },
  }).catch(() => null);
  if (pageRes?.ok) {
    const html = await pageRes.text();
    if (!title) {
      const m = /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/.exec(html);
      if (m?.[1]) title = m[1];
    }
    const chMatch =
      /"channelId":"(UC[a-zA-Z0-9_-]{20,})"/.exec(html) ||
      /<meta[^>]+itemprop="identifier"[^>]+content="(UC[a-zA-Z0-9_-]{20,})"/.exec(html);
    if (chMatch?.[1]) channelId = chMatch[1];
    const lenMatch = /"lengthSeconds":"(\d+)"/.exec(html);
    if (lenMatch?.[1]) durationSeconds = Number(lenMatch[1]);
    const pubMatch = /"publishDate":"([^"]+)"/.exec(html) || /<meta[^>]+itemprop="datePublished"[^>]+content="([^"]+)"/.exec(html);
    if (pubMatch?.[1]) publishedAt = pubMatch[1];
    const descMatch = /"shortDescription":"((?:\\.|[^"\\])*)"/.exec(html);
    if (descMatch?.[1]) {
      try {
        description = JSON.parse(`"${descMatch[1]}"`) as string;
      } catch {
        description = '';
      }
    }
  }

  if (!title) return null;
  return {
    id: videoId,
    title,
    description,
    channelId,
    channelTitle: channelTitle || 'YouTube',
    publishedAt,
    thumbnailUrl,
    durationSeconds,
    tags: [],
  };
}

async function lookupMusicBrainzDjMeta(
  name: string,
  contact: string,
  lastfmApiKey?: string,
): Promise<{ mbid: string | null; genres: string[]; youtubeChannelId: string | null }> {
  try {
    const results = await searchMusicBrainzArtists(name, contact, 5);
    const exact = results.find((r) => r.name.toLowerCase() === name.toLowerCase()) || results[0];
    if (!exact) return { mbid: null, genres: [], youtubeChannelId: null };

    const detail = await mbFetchJson<{
      genres?: Array<{ name?: string; count?: number }>;
      tags?: Array<{ name?: string; count?: number }>;
      relations?: Array<{ type?: string; url?: { resource?: string } }>;
    }>(`artist/${exact.id}`, { inc: 'tags+genres+url-rels' }, contact);

    const combinedTags = [...(detail.genres || []), ...(detail.tags || [])]
      .filter((t) => (t.count ?? 0) >= 0 && t.name)
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .map((t) => t.name || '')
      .join(' ');
    let genres = extractDjGenresFromText(combinedTags);

    if (genres.length === 0 && lastfmApiKey) {
      const lfmUrl = `https://ws.audioscrobbler.com/2.0/?method=artist.gettoptags&artist=${encodeURIComponent(
        name,
      )}&api_key=${encodeURIComponent(lastfmApiKey)}&format=json`;
      const lfmRes = await fetch(lfmUrl).catch(() => null);
      if (lfmRes?.ok) {
        const lfmData = (await lfmRes.json()) as {
          toptags?: { tag?: Array<{ name?: string; count?: number }> };
        };
        const lfmText = (lfmData.toptags?.tag || [])
          .filter((t) => (t.count ?? 0) > 5 && t.name)
          .slice(0, 12)
          .map((t) => t.name || '')
          .join(' ');
        genres = extractDjGenresFromText(lfmText);
      }
    }

    let youtubeChannelId: string | null = null;
    for (const rel of detail.relations || []) {
      const resource = rel.url?.resource || '';
      const ch = /youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{20,})/i.exec(resource);
      if (ch?.[1]) {
        youtubeChannelId = ch[1];
        break;
      }
    }

    return { mbid: exact.id, genres, youtubeChannelId };
  } catch {
    return { mbid: null, genres: [], youtubeChannelId: null };
  }
}

export function inferChannelKind(
  channelName: string,
  channelId: string,
  recentTitles: string[],
  primaryArtistName?: string,
): 'dj' | 'festival' | 'curator' | 'label' {
  const starter = STARTER_DJ_CHANNELS.find((s) => s.channel_id && s.channel_id === channelId);
  if (starter) return starter.kind;

  if (/\b(?:festival|tomorrowland|coachella|ultra|umf|edc|insomniac|lost lands|defqon|awakenings|creamfields)\b/i.test(channelName)) {
    return 'festival';
  }
  if (
    /\b(?:boiler room|cercle|mixmag|h[öo]r|dj mag|asot|a state of trance|club|gotec|radio|sessions|warehouse|fabric|tresor|events|tv|collective|underground|stage|sound\s*system)\b/i.test(
      channelName,
    )
  ) {
    return 'curator';
  }
  if (/\b(?:records|recordings|music|label|ukf|liquicity|drumcode|defected)\b/i.test(channelName)) {
    return 'label';
  }

  // Heuristic: only classify as 'curator' when >= 5 recent uploads have distinct, plausible DJ prefixes before a separator.
  // Avoid counting mix/genre/series titles (e.g. "Late Night Acid Mix | ...") on solo DJ channels like K3YRYU.
  const mixTitlePrefixRe =
    /\b(?:mix|set|vol|ep|episode|part|pt|rave|vibes|session|sessions|mixtape|techno|house|trance|dnb|dubstep|hardstyle|acid|melodic|202\d)\b/i;
  const chLower = channelName.replace(/\s*(?:official|music|dj)\s*$/i, '').trim().toLowerCase();
  const distinctPrefixes = new Set<string>();
  for (const t of recentTitles.slice(0, 12)) {
    const m = /^(.+?)\s*(?:[|–—]|\s-\s|\s+(?:at|@)\s+)/i.exec(t);
    if (!m?.[1]) continue;
    const rawSeg = m[1].trim();
    if (!rawSeg || !isPlausibleDjName(rawSeg)) continue;
    if (mixTitlePrefixRe.test(rawSeg)) continue;
    if (chLower.length >= 2 && rawSeg.toLowerCase().includes(chLower)) continue;
    distinctPrefixes.add(rawSeg.toLowerCase());
  }
  if (primaryArtistName && channelName.toLowerCase().includes(primaryArtistName.toLowerCase())) {
    return 'dj';
  }
  if (distinctPrefixes.size >= 5) return 'curator';
  return 'dj';
}

export interface SmartAddSuggestedDj {
  id: string;
  name: string;
  mbid: string | null;
  youtubeChannelId: string | null;
  youtubeChannelName: string | null;
  defaultGenres: string[];
  alreadyTracked: boolean;
  disambiguation?: string;
}

export interface SmartAddPreview {
  kind: 'video' | 'channel' | 'playlist' | 'search';
  query: string;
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
    eventTitle: string | null;
    stage: string | null;
    genres: string[];
    parentGenres: string[];
    genreSource: 'title' | 'description' | 'artist_fallback' | 'unknown';
    isB2b: boolean;
    allArtists: string[];
  };
  suggestedDjs: SmartAddSuggestedDj[];
  suggestedChannel: {
    channelId: string;
    name: string;
    handle: string | null;
    kind: 'festival' | 'curator' | 'label';
    festivalBrand: string | null;
    filterMode: DjChannelFilterMode;
    allowedGenres: string[];
    alreadyTracked: boolean;
  } | null;
  defaultAsChannel?: boolean;
}

export async function inspectYoutubeInput(env: Env, rawInput: string): Promise<SmartAddPreview> {
  const input = rawInput.trim();
  const parsed = extractYoutubeIdFromUrl(input);
  const apiKey = await getYoutubeApiKey(env);
  const contact = env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';

  const [{ results: existingDjs }, { results: existingChannels }] = await Promise.all([
    env.DB.prepare('SELECT id, name, aliases_json, default_genres_json FROM dj_artists').all<
      Pick<DjArtistRow, 'id' | 'name' | 'aliases_json' | 'default_genres_json'>
    >(),
    env.DB.prepare('SELECT channel_id FROM dj_channels').all<{ channel_id: string }>(),
  ]);

  const trackedDjNames = new Set(existingDjs.map((d) => d.name.toLowerCase()));
  const trackedChannelIds = new Set(existingChannels.map((c) => c.channel_id));
  const trackedForParser = existingDjs.map((d) => ({
    name: d.name,
    aliases: JSON.parse(d.aliases_json || '[]') as string[],
    defaultGenres: JSON.parse(d.default_genres_json || '[]') as string[],
  }));

  // 1) VIDEO URL
  if (parsed.kind === 'video') {
    const videoId = parsed.value;
    let detail = apiKey
      ? (await fetchYoutubeVideoDetailsFullBatch([videoId], apiKey)).get(videoId) || null
      : null;
    if (!detail) detail = await fetchYoutubeVideoFallback(videoId);
    if (!detail) throw new Error('Could not load details for that YouTube video.');

    const rss = detail.channelId ? await fetchChannelRssUploads(detail.channelId).catch(() => []) : [];
    const meta = parseDjSetMetadata({
      title: detail.title,
      channelName: detail.channelTitle,
      description: detail.description,
      trackedDjs: trackedForParser,
    });
    const genreRes = resolveDjSetGenres({
      title: detail.title,
      description: detail.description,
      tags: detail.tags,
      fallbackGenres: meta.fallbackGenres,
    });

    let channelKind = inferChannelKind(
      detail.channelTitle,
      detail.channelId,
      rss.map((r) => r.title),
      meta.allArtists[0],
    );

    const cleanChTitle = detail.channelTitle.replace(/\s*(?:official|music|dj)\s*$/i, '').trim();
    // If the video title names the channel as a separate event/curator segment alongside a different DJ
    // (e.g. "Hard Trance, Bounce & Techno Set - Charleen Herzig - Fastway2Move @ Kuka Dinslaken"),
    // upgrade the channel to 'curator' so the DJ isn't replaced by the channel name.
    if (
      channelKind === 'dj' &&
      cleanChTitle.length >= 2 &&
      meta.allArtists.length > 0 &&
      !meta.allArtists.some((a) => a.toLowerCase() === cleanChTitle.toLowerCase()) &&
      new RegExp(`(?:[-–—|]\\s*${cleanChTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${cleanChTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*@)`, 'i').test(
        detail.title,
      )
    ) {
      channelKind = 'curator';
    }

    const resolvedArtists =
      channelKind === 'dj' && !meta.isB2b && cleanChTitle.length >= 2
        ? [cleanChTitle]
        : meta.allArtists;

    const suggestedDjs: SmartAddSuggestedDj[] = [];
    for (const artistName of resolvedArtists.slice(0, 4)) {
      const mbMeta = await lookupMusicBrainzDjMeta(artistName, contact, env.LASTFM_API_KEY);
      const isOwnerChannel = channelKind === 'dj' && resolvedArtists.length === 1;
      const mergedGenres =
        genreRes.source === 'title' || genreRes.source === 'description'
          ? [...new Set([...genreRes.genres, ...mbMeta.genres])]
          : mbMeta.genres.length > 0
            ? mbMeta.genres
            : genreRes.genres;

      suggestedDjs.push({
        id: slugifyDjId(artistName),
        name: artistName,
        mbid: mbMeta.mbid,
        youtubeChannelId: isOwnerChannel ? detail.channelId || mbMeta.youtubeChannelId : mbMeta.youtubeChannelId,
        youtubeChannelName: isOwnerChannel ? detail.channelTitle : null,
        defaultGenres: mergedGenres,
        alreadyTracked: trackedDjNames.has(artistName.toLowerCase()),
      });
    }

    const starterMatch = STARTER_DJ_CHANNELS.find((s) => s.channel_id && s.channel_id === detail.channelId);
    const suggestedChannel =
      detail.channelId && channelKind !== 'dj'
        ? {
            channelId: detail.channelId,
            name: detail.channelTitle,
            handle: starterMatch?.handle || null,
            kind: channelKind,
            festivalBrand: starterMatch?.festival_brand || meta.festival,
            filterMode: starterMatch?.default_filter_mode || 'tracked_djs',
            allowedGenres: starterMatch?.default_allowed_genres || [],
            alreadyTracked: trackedChannelIds.has(detail.channelId),
          }
        : null;

    return {
      kind: 'video',
      query: input,
      video: {
        id: detail.id,
        title: detail.title,
        channelName: detail.channelTitle,
        channelId: detail.channelId,
        publishedAt: detail.publishedAt,
        thumbnailUrl: detail.thumbnailUrl,
        url: `https://www.youtube.com/watch?v=${detail.id}`,
        description: detail.description.slice(0, 4000),
        durationSeconds: detail.durationSeconds,
        festival: meta.festival,
        eventTitle: meta.eventTitle,
        stage: meta.stage,
        genres: genreRes.genres,
        parentGenres: genreRes.parentGenres,
        genreSource: genreRes.source,
        isB2b: meta.isB2b,
        allArtists: meta.allArtists,
      },
      suggestedDjs,
      suggestedChannel,
    };
  }

  // 2) CHANNEL URL or @HANDLE
  if (parsed.kind === 'channel_id' || parsed.kind === 'handle') {
    const resolved = await resolveYoutubeChannel(parsed.value, apiKey);
    if (!resolved) throw new Error('Could not resolve that YouTube channel.');

    const rss = await fetchChannelRssUploads(resolved.channelId).catch(() => []);
    const channelKind = inferChannelKind(
      resolved.name,
      resolved.channelId,
      rss.map((r) => r.title),
    );

    if (channelKind === 'dj') {
      const cleanName = resolved.name.replace(/\s*(?:official|music|dj)\s*$/i, '').trim() || resolved.name;
      const mbMeta = await lookupMusicBrainzDjMeta(cleanName, contact, env.LASTFM_API_KEY);
      return {
        kind: 'channel',
        query: input,
        defaultAsChannel: false,
        suggestedDjs: [
          {
            id: slugifyDjId(cleanName),
            name: cleanName,
            mbid: mbMeta.mbid,
            youtubeChannelId: resolved.channelId,
            youtubeChannelName: resolved.name,
            defaultGenres: mbMeta.genres,
            alreadyTracked: trackedDjNames.has(cleanName.toLowerCase()),
          },
        ],
        suggestedChannel: {
          channelId: resolved.channelId,
          name: resolved.name,
          handle: resolved.handle || null,
          kind: 'curator',
          festivalBrand: null,
          filterMode: 'tracked_djs',
          allowedGenres: [],
          alreadyTracked: trackedChannelIds.has(resolved.channelId),
        },
      };
    }

    const settings = await getSettings(env.DB, env);
    const minDurationSeconds = settings.dj_sets_min_duration_min * 60;
    const recentItems = rss.slice(0, 25);
    const detailsMap = apiKey
      ? await fetchYoutubeVideoDetailsFullBatch(
          recentItems.map((i) => i.videoId),
          apiKey,
        )
      : new Map();

    const foundArtists = new Map<string, string[]>();
    for (const item of recentItems) {
      const detail = detailsMap.get(item.videoId);
      const title = detail?.title || item.title;
      const duration = detail?.durationSeconds ?? null;
      const tags = detail?.tags ?? [];
      // Only suggest DJs from genuine full sets (never Shorts, trailers, or single tracks!)
      if (apiKey && duration === null) continue;
      if (!isDjFullSetCandidate(title, duration, tags, minDurationSeconds, false)) continue;

      const m = parseDjSetMetadata({
        title,
        channelName: resolved.name,
        trackedDjs: trackedForParser,
      });
      const g = extractDjGenresFromText(title);
      for (const a of m.allArtists) {
        if (!isPlausibleDjName(a)) continue;
        if (!foundArtists.has(a)) foundArtists.set(a, g);
      }
    }

    const starterMatch = STARTER_DJ_CHANNELS.find((s) => s.channel_id && s.channel_id === resolved.channelId);
    const { festival } = extractFestivalAndEvent(resolved.name, resolved.name, starterMatch?.festival_brand);

    return {
      kind: 'channel',
      query: input,
      suggestedDjs: [...foundArtists.entries()].slice(0, 20).map(([name, genres]) => ({
        id: slugifyDjId(name),
        name,
        mbid: null,
        youtubeChannelId: null,
        youtubeChannelName: null,
        defaultGenres: genres,
        alreadyTracked: trackedDjNames.has(name.toLowerCase()),
      })),
      suggestedChannel: {
        channelId: resolved.channelId,
        name: resolved.name,
        handle: resolved.handle || starterMatch?.handle || null,
        kind: channelKind,
        festivalBrand: starterMatch?.festival_brand || festival,
        filterMode: starterMatch?.default_filter_mode || 'tracked_djs',
        allowedGenres: starterMatch?.default_allowed_genres || [],
        alreadyTracked: trackedChannelIds.has(resolved.channelId),
      },
    };
  }

  // 3) PLAYLIST URL
  if (parsed.kind === 'playlist') {
    const items = await fetchPlaylistRss(parsed.value).catch(() => []);
    if (items.length === 0) throw new Error('Could not load videos from that playlist.');
    const settings = await getSettings(env.DB, env);
    const minDurationSeconds = settings.dj_sets_min_duration_min * 60;
    const recentItems = items.slice(0, 25);
    const detailsMap = apiKey
      ? await fetchYoutubeVideoDetailsFullBatch(
          recentItems.map((i) => i.videoId),
          apiKey,
        )
      : new Map();

    const foundArtists = new Map<string, string[]>();
    for (const item of recentItems) {
      const detail = detailsMap.get(item.videoId);
      const title = detail?.title || item.title;
      const duration = detail?.durationSeconds ?? null;
      const tags = detail?.tags ?? [];
      if (apiKey && duration === null) continue;
      if (!isDjFullSetCandidate(title, duration, tags, minDurationSeconds, false)) continue;

      const m = parseDjSetMetadata({
        title,
        channelName: item.channelName,
        trackedDjs: trackedForParser,
      });
      const g = extractDjGenresFromText(title);
      for (const a of m.allArtists) {
        if (!isPlausibleDjName(a)) continue;
        if (!foundArtists.has(a)) foundArtists.set(a, g);
      }
    }
    return {
      kind: 'playlist',
      query: input,
      suggestedDjs: [...foundArtists.entries()].slice(0, 25).map(([name, genres]) => ({
        id: slugifyDjId(name),
        name,
        mbid: null,
        youtubeChannelId: null,
        youtubeChannelName: null,
        defaultGenres: genres,
        alreadyTracked: trackedDjNames.has(name.toLowerCase()),
      })),
      suggestedChannel: null,
    };
  }

  // 4) PLAIN NAME SEARCH
  if (input.length < 2) return { kind: 'search', query: input, suggestedDjs: [], suggestedChannel: null };
  const results = await searchMusicBrainzArtists(input, contact, 6);
  const top = results.slice(0, 3);
  const enriched = await Promise.all(
    top.map(async (r) => {
      const meta = await lookupMusicBrainzDjMeta(r.name, contact, env.LASTFM_API_KEY);
      return {
        id: slugifyDjId(r.name),
        name: r.name,
        mbid: r.id,
        youtubeChannelId: meta.youtubeChannelId,
        youtubeChannelName: null,
        defaultGenres: meta.genres,
        alreadyTracked: trackedDjNames.has(r.name.toLowerCase()),
        disambiguation: r.disambiguation || r.country,
      };
    }),
  );

  return {
    kind: 'search',
    query: input,
    suggestedDjs: enriched,
    suggestedChannel: null,
  };
}

export async function seedStarterDjChannels(
  db: D1Database,
  keys?: string[],
  apiKey?: string,
): Promise<{ added: number; resolved: number }> {
  const targets =
    keys && keys.length > 0
      ? STARTER_DJ_CHANNELS.filter((s) => keys.includes(s.key))
      : STARTER_DJ_CHANNELS;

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
          `INSERT INTO dj_channels (
            channel_id, name, handle, kind, festival_brand, filter_mode, allowed_genres_json, enabled, is_starter
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)
          ON CONFLICT(channel_id) DO UPDATE SET
            enabled = 1,
            is_starter = 1,
            festival_brand = COALESCE(dj_channels.festival_brand, excluded.festival_brand)`,
        )
        .bind(
          channelId,
          name,
          def.handle,
          def.kind,
          def.festival_brand,
          def.default_filter_mode,
          JSON.stringify(def.default_allowed_genres),
        ),
    );
    added++;
  }

  for (let i = 0; i < stmts.length; i += 30) {
    await db.batch(stmts.slice(i, i + 30));
  }
  return { added, resolved };
}

export async function reclassifyAllDjSets(db: D1Database): Promise<number> {
  const [{ results: djs }, { results: channels }, { results: sets }] = await Promise.all([
    db.prepare('SELECT * FROM dj_artists WHERE active = 1').all<DjArtistRow>(),
    db.prepare('SELECT * FROM dj_channels').all<DjChannelRow>(),
    db.prepare('SELECT * FROM dj_sets').all<DjSetRow>(),
  ]);

  const tracked = djs.map((d) => ({
    name: d.name,
    aliases: JSON.parse(d.aliases_json || '[]') as string[],
    defaultGenres: JSON.parse(d.default_genres_json || '[]') as string[],
  }));
  const channelById = new Map(channels.map((c) => [c.channel_id, c]));
  const djByChannel = new Map<string, DjArtistRow>();
  for (const d of djs) {
    if (d.youtube_channel_id) djByChannel.set(d.youtube_channel_id, d);
  }

  const stmts: D1PreparedStatement[] = [];
  for (const s of sets) {
    const ch = channelById.get(s.channel_id);
    const owner = djByChannel.get(s.channel_id);
    const tags = JSON.parse(s.tags_json || '[]') as string[];
    const meta = parseDjSetMetadata({
      title: s.title,
      channelName: s.channel_name,
      channelFestivalBrand: ch?.festival_brand,
      description: s.description,
      trackedDjs: tracked,
      channelOwnerDjName: owner?.name || null,
    });
    const genreRes = resolveDjSetGenres({
      title: s.title,
      description: s.description,
      tags,
      fallbackGenres: meta.fallbackGenres,
    });

    const nextMatched = JSON.stringify(meta.matchedDjs);
    const nextAllArtists = JSON.stringify(meta.allArtists);
    const nextIsB2b = meta.isB2b ? 1 : 0;
    const nextFestival = meta.festival;
    const nextEventTitle = meta.eventTitle;
    const nextStage = meta.stage;
    const nextGenres = JSON.stringify(genreRes.genres);
    const nextParentGenres = JSON.stringify(genreRes.parentGenres);
    const nextSource = genreRes.source;

    if (
      nextMatched === (s.matched_djs_json || '[]') &&
      nextAllArtists === (s.all_artists_json || '[]') &&
      nextIsB2b === Number(s.is_b2b ? 1 : 0) &&
      (nextFestival ?? null) === (s.festival ?? null) &&
      (nextEventTitle ?? null) === (s.event_title ?? null) &&
      (nextStage ?? null) === (s.stage ?? null) &&
      nextGenres === (s.genres_json || '[]') &&
      nextParentGenres === (s.parent_genres_json || '[]') &&
      nextSource === (s.genre_source || 'unknown')
    ) {
      continue;
    }

    stmts.push(
      db
        .prepare(
          `UPDATE dj_sets SET
            matched_djs_json = ?,
            all_artists_json = ?,
            is_b2b = ?,
            festival = ?,
            event_title = ?,
            stage = ?,
            genres_json = ?,
            parent_genres_json = ?,
            genre_source = ?
           WHERE id = ?`,
        )
        .bind(
          nextMatched,
          nextAllArtists,
          nextIsB2b,
          nextFestival,
          nextEventTitle,
          nextStage,
          nextGenres,
          nextParentGenres,
          nextSource,
          s.id,
        ),
    );
  }

  for (let i = 0; i < stmts.length; i += 35) {
    await db.batch(stmts.slice(i, i + 35));
  }
  return stmts.length;
}

interface ScanTarget {
  channelId: string;
  name: string;
  isDjChannel: boolean;
  ownerDjName: string | null;
  festivalBrand: string | null;
  filterMode: DjChannelFilterMode;
  allowedGenres: string[];
}

async function processTargets(
  env: Env,
  targets: ScanTarget[],
  apiKey?: string,
  minDurationMin = 20,
): Promise<{ processed: number; found: number }> {
  if (targets.length === 0) return { processed: 0, found: 0 };

  const cutoffMs = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const minDurationSeconds = minDurationMin * 60;
  const RSS_CONCURRENCY = 6;
  const SUBREQUEST_BUDGET = 38;
  let subrequestsUsed = 0;

  const fetchedTargets: ScanTarget[] = [];
  const prelim: Array<{ video: RawFeedVideo; target: ScanTarget }> = [];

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
        if (isObviouslyExcludedDjVideo(v.title)) continue;
        if (apiKey || isDjFullSetCandidate(v.title, null, [], minDurationSeconds, true)) {
          prelim.push({ video: v, target: r.target });
        }
      }
    }
  }

  const now = new Date().toISOString();
  const markCheckedStmts: D1PreparedStatement[] = [];
  for (const t of fetchedTargets) {
    if (t.isDjChannel) {
      markCheckedStmts.push(
        env.DB.prepare('UPDATE dj_artists SET last_checked_at = ? WHERE youtube_channel_id = ?').bind(now, t.channelId),
      );
    } else {
      markCheckedStmts.push(
        env.DB.prepare('UPDATE dj_channels SET last_checked_at = ? WHERE channel_id = ?').bind(now, t.channelId),
      );
    }
  }

  if (prelim.length === 0) {
    for (let i = 0; i < markCheckedStmts.length; i += 35) {
      await env.DB.batch(markCheckedStmts.slice(i, i + 35));
    }
    return { processed: fetchedTargets.length, found: 0 };
  }

  const candidateIds = [...new Set(prelim.map((p) => p.video.videoId))];
  const existingSet = await fetchExistingIds(env.DB, 'dj_sets', candidateIds);
  const newIds = candidateIds.filter((id) => !existingSet.has(id));

  if (newIds.length === 0) {
    for (let i = 0; i < markCheckedStmts.length; i += 35) {
      await env.DB.batch(markCheckedStmts.slice(i, i + 35));
    }
    return { processed: fetchedTargets.length, found: 0 };
  }

  const [{ results: activeDjs }, detailsMap] = await Promise.all([
    env.DB.prepare('SELECT * FROM dj_artists WHERE active = 1').all<DjArtistRow>(),
    apiKey ? fetchYoutubeVideoDetailsFullBatch(newIds, apiKey) : Promise.resolve(new Map()),
  ]);
  const trackedForParser = activeDjs.map((d) => ({
    name: d.name,
    aliases: JSON.parse(d.aliases_json || '[]') as string[],
    defaultGenres: JSON.parse(d.default_genres_json || '[]') as string[],
  }));

  const stmts: D1PreparedStatement[] = [];
  let newlyFound = 0;

  for (const p of prelim) {
    if (existingSet.has(p.video.videoId)) continue;
    const detail = detailsMap.get(p.video.videoId);
    const title = detail?.title || p.video.title;
    const description = detail?.description || '';
    const duration = detail?.durationSeconds ?? null;
    const tags = detail?.tags ?? [];

    // When a YouTube API key is configured, require a known duration so un-enriched clips never slip through.
    if (apiKey && duration === null) continue;
    if (!isDjFullSetCandidate(title, duration, tags, minDurationSeconds, true)) continue;

    const meta = parseDjSetMetadata({
      title,
      channelName: detail?.channelTitle || p.video.channelName || p.target.name,
      channelFestivalBrand: p.target.festivalBrand,
      description,
      trackedDjs: trackedForParser,
      channelOwnerDjName: p.target.ownerDjName,
    });

    const titleOrDescGenres = resolveDjSetGenres({ title, description, tags, fallbackGenres: [] });
    if (!p.target.isDjChannel) {
      const allowed = matchesChannelFilter({
        filterMode: p.target.filterMode,
        allowedGenres: p.target.allowedGenres,
        matchedDjs: meta.matchedDjs,
        titleOrDescGenres: titleOrDescGenres.genres,
        titleOrDescParentGenres: titleOrDescGenres.parentGenres,
      });
      if (!allowed) continue;
    }

    const finalGenres =
      titleOrDescGenres.genres.length > 0
        ? titleOrDescGenres
        : resolveDjSetGenres({ title, description, tags, fallbackGenres: meta.fallbackGenres });

    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO dj_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_djs_json, all_artists_json, is_b2b, festival, event_title, stage,
          genres_json, parent_genres_json, genre_source, tags_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        p.video.videoId,
        title,
        detail?.channelTitle || p.video.channelName || p.target.name,
        p.target.channelId,
        detail?.publishedAt || p.video.publishedAt,
        detail?.thumbnailUrl || p.video.thumbnailUrl,
        `https://www.youtube.com/watch?v=${p.video.videoId}`,
        description.slice(0, 4000),
        duration,
        JSON.stringify(meta.matchedDjs),
        JSON.stringify(meta.allArtists),
        meta.isB2b ? 1 : 0,
        meta.festival,
        meta.eventTitle,
        meta.stage,
        JSON.stringify(finalGenres.genres),
        JSON.stringify(finalGenres.parentGenres),
        finalGenres.source,
        JSON.stringify(tags),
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

export async function runDjSetsBatch(
  env: Env,
  limitSources = 20,
  opts?: { staleHours?: number },
): Promise<{ processed: number; found: number; remaining: number }> {
  const settings = await getSettings(env.DB, env);
  const apiKey = await getYoutubeApiKey(env);
  const staleFilter = opts?.staleHours ? 'AND (last_checked_at IS NULL OR last_checked_at < ?)' : '';
  const staleCutoff = opts?.staleHours ? new Date(Date.now() - opts.staleHours * 3600_000).toISOString() : '';

  const djsStmt = env.DB.prepare(
    `SELECT * FROM dj_artists
     WHERE active = 1 AND youtube_channel_id LIKE 'UC%'
       ${staleFilter}
     ORDER BY last_checked_at ASC
     LIMIT ?`,
  );
  const channelsStmt = env.DB.prepare(
    `SELECT * FROM dj_channels
     WHERE enabled = 1 AND channel_id LIKE 'UC%'
       ${staleFilter}
     ORDER BY last_checked_at ASC
     LIMIT ?`,
  );

  const [{ results: djs }, { results: channels }] = await Promise.all([
    opts?.staleHours
      ? djsStmt.bind(staleCutoff, Math.ceil(limitSources / 2)).all<DjArtistRow>()
      : djsStmt.bind(Math.ceil(limitSources / 2)).all<DjArtistRow>(),
    opts?.staleHours
      ? channelsStmt.bind(staleCutoff, limitSources).all<DjChannelRow>()
      : channelsStmt.bind(limitSources).all<DjChannelRow>(),
  ]);

  const targets: ScanTarget[] = [
    ...djs.map((d) => ({
      channelId: d.youtube_channel_id!,
      name: d.youtube_channel_name || d.name,
      isDjChannel: true,
      ownerDjName: d.name,
      festivalBrand: null,
      filterMode: 'all' as DjChannelFilterMode,
      allowedGenres: [],
    })),
    ...channels.map((c) => ({
      channelId: c.channel_id,
      name: c.name,
      isDjChannel: false,
      ownerDjName: null,
      festivalBrand: c.festival_brand,
      filterMode: (c.filter_mode || 'tracked_djs') as DjChannelFilterMode,
      allowedGenres: JSON.parse(c.allowed_genres_json || '[]') as string[],
    })),
  ].slice(0, limitSources);

  const res = await processTargets(env, targets, apiKey, settings.dj_sets_min_duration_min);
  return { ...res, remaining: 0 };
}

export async function scanSpecificDjChannels(
  env: Env,
  channelIds: string[],
): Promise<{ processed: number; found: number }> {
  if (channelIds.length === 0) return { processed: 0, found: 0 };
  const settings = await getSettings(env.DB, env);
  const apiKey = await getYoutubeApiKey(env);

  const [{ results: djs }, { results: channels }] = await Promise.all([
    env.DB.prepare('SELECT * FROM dj_artists WHERE active = 1 AND youtube_channel_id LIKE \'UC%\'').all<DjArtistRow>(),
    env.DB.prepare('SELECT * FROM dj_channels WHERE enabled = 1').all<DjChannelRow>(),
  ]);

  const idSet = new Set(channelIds);
  const targets: ScanTarget[] = [
    ...djs
      .filter((d) => d.youtube_channel_id && idSet.has(d.youtube_channel_id))
      .map((d) => ({
        channelId: d.youtube_channel_id!,
        name: d.youtube_channel_name || d.name,
        isDjChannel: true,
        ownerDjName: d.name,
        festivalBrand: null,
        filterMode: 'all' as DjChannelFilterMode,
        allowedGenres: [],
      })),
    ...channels
      .filter((c) => idSet.has(c.channel_id))
      .map((c) => ({
        channelId: c.channel_id,
        name: c.name,
        isDjChannel: false,
        ownerDjName: null,
        festivalBrand: c.festival_brand,
        filterMode: (c.filter_mode || 'tracked_djs') as DjChannelFilterMode,
        allowedGenres: JSON.parse(c.allowed_genres_json || '[]') as string[],
      })),
  ];

  return processTargets(env, targets, apiKey, settings.dj_sets_min_duration_min);
}

async function searchYoutubeSetsForDjs(
  env: Env,
  djs: DjArtistRow[],
  apiKey: string,
  minDurationMin: number,
  maxResultsPerDj: number,
  order: 'date' | 'relevance',
): Promise<{ processed: number; found: number; scanned: number }> {
  if (djs.length === 0) return { processed: 0, found: 0, scanned: 0 };

  const [{ results: allActive }, { results: trackedChannels }] = await Promise.all([
    env.DB.prepare('SELECT * FROM dj_artists WHERE active = 1').all<DjArtistRow>(),
    env.DB.prepare('SELECT channel_id FROM dj_channels WHERE enabled = 1').all<{ channel_id: string }>(),
  ]);
  const knownChannelIds = new Set<string>([
    ...trackedChannels.map((c) => c.channel_id),
    ...allActive.map((d) => d.youtube_channel_id).filter((id): id is string => Boolean(id)),
  ]);
  const trackedForParser = allActive.map((d) => ({
    name: d.name,
    aliases: JSON.parse(d.aliases_json || '[]') as string[],
    defaultGenres: JSON.parse(d.default_genres_json || '[]') as string[],
  }));

  const foundIds: string[] = [];
  for (const dj of djs) {
    // Prefer a fuller multi-word alias (e.g. "Joanna Kuchta" over "joanna ☆") when searching YouTube
    const aliases = JSON.parse(dj.aliases_json || '[]') as string[];
    const cleanMain = dj.name.replace(/[^a-zA-Z0-9\s.&'-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const multiWordAlias = aliases
      .map((a) => a.trim())
      .find((a) => a.split(/\s+/).length >= 2);
    const searchName =
      cleanMain.split(/\s+/).length === 1 && multiWordAlias ? multiWordAlias : cleanMain || dj.name;
    const query = `"${searchName}" (dj OR set OR mix OR live OR HÖR OR "boiler room" OR techno OR house OR trance OR dnb OR dubstep)`;

    const qs = new URLSearchParams({
      part: 'id',
      type: 'video',
      videoDuration: 'long',
      order,
      maxResults: String(maxResultsPerDj),
      q: query,
      key: apiKey,
    });
    const res = await fetch(`${YT_API_ROOT}/search?${qs.toString()}`).catch(() => null);
    if (!res?.ok) continue;
    const data = (await res.json()) as { items?: Array<{ id?: { videoId?: string } }> };
    for (const item of data.items || []) {
      const vid = item.id?.videoId;
      if (vid) foundIds.push(vid);
    }
  }

  const existingSet = await fetchExistingIds(env.DB, 'dj_sets', foundIds);
  const uniqueIds = [...new Set(foundIds)].filter((id) => !existingSet.has(id)).slice(0, 50);
  const detailsMap = await fetchYoutubeVideoDetailsFullBatch(uniqueIds, apiKey);
  const minDurationSeconds = minDurationMin * 60;
  const stmts: D1PreparedStatement[] = [];
  let newlyFound = 0;

  for (const detail of detailsMap.values()) {
    if (!isDjFullSetCandidate(detail.title, detail.durationSeconds, detail.tags, minDurationSeconds, false)) {
      continue;
    }
    if (
      !knownChannelIds.has(detail.channelId) &&
      (!hasMusicOrDjContext({
        title: detail.title,
        description: detail.description,
        tags: detail.tags,
        channelName: detail.channelTitle,
        categoryId: detail.categoryId,
      }) ||
        isFanCompilationOrReupload(detail.title, detail.description))
    ) {
      continue;
    }
    const meta = parseDjSetMetadata({
      title: detail.title,
      channelName: detail.channelTitle,
      description: detail.description,
      trackedDjs: trackedForParser,
    });
    if (meta.matchedDjs.length === 0) continue;

    const genreRes = resolveDjSetGenres({
      title: detail.title,
      description: detail.description,
      tags: detail.tags,
      fallbackGenres: meta.fallbackGenres,
    });

    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO dj_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_djs_json, all_artists_json, is_b2b, festival, event_title, stage,
          genres_json, parent_genres_json, genre_source, tags_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        JSON.stringify(meta.matchedDjs),
        JSON.stringify(meta.allArtists),
        meta.isB2b ? 1 : 0,
        meta.festival,
        meta.eventTitle,
        meta.stage,
        JSON.stringify(genreRes.genres),
        JSON.stringify(genreRes.parentGenres),
        genreRes.source,
        JSON.stringify(detail.tags),
      ),
    );
    newlyFound++;
  }

  const now = new Date().toISOString();
  for (const dj of djs) {
    stmts.push(env.DB.prepare('UPDATE dj_artists SET last_checked_at = ? WHERE id = ?').bind(now, dj.id));
  }
  for (let i = 0; i < stmts.length; i += 35) {
    await env.DB.batch(stmts.slice(i, i + 35));
  }

  return { processed: djs.length, found: newlyFound, scanned: uniqueIds.length };
}

/**
 * Optional YouTube Search API fallback (100 quota units per DJ searched).
 * Only runs when dj_sets_youtube_search_fallback is enabled AND YOUTUBE_API_KEY is configured.
 * Drops "full set" from the query because videoDuration=long already enforces >= 20 min,
 * allowing HÖR / Boiler Room / festival titles without the words "full set" to match.
 */
export async function runDjSetsSearchFallback(
  env: Env,
  limitDjs = 2,
): Promise<{ processed: number; found: number }> {
  const settings = await getSettings(env.DB, env);
  const apiKey = await getYoutubeApiKey(env);
  if (!settings.dj_sets_youtube_search_fallback || !apiKey) {
    return { processed: 0, found: 0 };
  }

  const { results: djs } = await env.DB.prepare(
    `SELECT * FROM dj_artists
     WHERE active = 1
     ORDER BY COALESCE(last_checked_at, '') ASC
     LIMIT ?`,
  )
    .bind(limitDjs)
    .all<DjArtistRow>();

  const res = await searchYoutubeSetsForDjs(env, djs, apiKey, settings.dj_sets_min_duration_min, 15, 'date');
  return { processed: res.processed, found: res.found };
}

/**
 * On-demand single-DJ archive backfill (1 YouTube Search API call, ~100 quota units).
 * Finds older sets on high-volume channels like HÖR BERLIN whose 15-item RSS window has already rolled over.
 */
export async function backfillDjSetsForArtist(
  env: Env,
  djId: string,
): Promise<{ found: number; scanned: number }> {
  const settings = await getSettings(env.DB, env);
  const apiKey = await getYoutubeApiKey(env);
  if (!apiKey) {
    throw new Error('YouTube API key is required to search for older sets.');
  }

  const dj = await env.DB.prepare('SELECT * FROM dj_artists WHERE id = ?').bind(djId).first<DjArtistRow>();
  if (!dj) throw new Error('DJ not found');

  const res = await searchYoutubeSetsForDjs(env, [dj], apiKey, settings.dj_sets_min_duration_min, 25, 'relevance');
  return { found: res.found, scanned: res.scanned };
}

/**
 * Cheap playlist-based archive backfill for a festival/curator channel (uses UU... uploads playlist:
 * 1 quota unit per 50 videos instead of 100 units for search.list!).
 */
export async function backfillDjSetsForChannel(
  env: Env,
  channelId: string,
  maxItems = 150,
): Promise<{ found: number; scanned: number }> {
  const settings = await getSettings(env.DB, env);
  const apiKey = await getYoutubeApiKey(env);
  if (!apiKey) {
    throw new Error('YouTube API key is required to scan a channel archive.');
  }

  const ch = await env.DB.prepare('SELECT * FROM dj_channels WHERE channel_id = ?')
    .bind(channelId)
    .first<DjChannelRow>();
  if (!ch) throw new Error('Channel not found');

  const { results: activeDjs } = await env.DB.prepare('SELECT * FROM dj_artists WHERE active = 1').all<DjArtistRow>();
  const trackedForParser = activeDjs.map((d) => ({
    name: d.name,
    aliases: JSON.parse(d.aliases_json || '[]') as string[],
    defaultGenres: JSON.parse(d.default_genres_json || '[]') as string[],
  }));

  const uploadIds = await fetchChannelUploadsPlaylistIds(channelId, apiKey, maxItems);
  const existingSet = await fetchExistingIds(env.DB, 'dj_sets', uploadIds);
  const newIds = uploadIds.filter((id) => !existingSet.has(id));
  const detailsMap = await fetchYoutubeVideoDetailsFullBatch(newIds, apiKey);

  const filterMode = (ch.filter_mode || 'tracked_djs') as DjChannelFilterMode;
  const allowedGenres = JSON.parse(ch.allowed_genres_json || '[]') as string[];
  const minDurationSeconds = settings.dj_sets_min_duration_min * 60;
  const stmts: D1PreparedStatement[] = [];
  let found = 0;

  for (const detail of detailsMap.values()) {
    if (detail.durationSeconds === null) continue;
    if (!isDjFullSetCandidate(detail.title, detail.durationSeconds, detail.tags, minDurationSeconds, true)) {
      continue;
    }

    const meta = parseDjSetMetadata({
      title: detail.title,
      channelName: detail.channelTitle || ch.name,
      channelFestivalBrand: ch.festival_brand,
      description: detail.description,
      trackedDjs: trackedForParser,
    });

    const titleOrDescGenres = resolveDjSetGenres({
      title: detail.title,
      description: detail.description,
      tags: detail.tags,
      fallbackGenres: [],
    });

    const allowed = matchesChannelFilter({
      filterMode,
      allowedGenres,
      matchedDjs: meta.matchedDjs,
      titleOrDescGenres: titleOrDescGenres.genres,
      titleOrDescParentGenres: titleOrDescGenres.parentGenres,
    });
    if (!allowed) continue;

    const finalGenres =
      titleOrDescGenres.genres.length > 0
        ? titleOrDescGenres
        : resolveDjSetGenres({
            title: detail.title,
            description: detail.description,
            tags: detail.tags,
            fallbackGenres: meta.fallbackGenres,
          });

    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO dj_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_djs_json, all_artists_json, is_b2b, festival, event_title, stage,
          genres_json, parent_genres_json, genre_source, tags_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        JSON.stringify(meta.matchedDjs),
        JSON.stringify(meta.allArtists),
        meta.isB2b ? 1 : 0,
        meta.festival,
        meta.eventTitle,
        meta.stage,
        JSON.stringify(finalGenres.genres),
        JSON.stringify(finalGenres.parentGenres),
        finalGenres.source,
        JSON.stringify(detail.tags),
      ),
    );
    found++;
  }

  stmts.push(
    env.DB.prepare('UPDATE dj_channels SET last_checked_at = ? WHERE channel_id = ?').bind(
      new Date().toISOString(),
      channelId,
    ),
  );
  for (let i = 0; i < stmts.length; i += 35) {
    await env.DB.batch(stmts.slice(i, i + 35));
  }

  return { found, scanned: detailsMap.size };
}

export function formatDjSetRow(row: DjSetRow, rating = 0) {
  return {
    id: row.id,
    itemId: `djset:${row.id}`,
    title: row.title,
    channelName: row.channel_name,
    channelId: row.channel_id,
    publishedAt: row.published_at,
    date: (row.published_at || '').slice(0, 10),
    thumbnailUrl: row.thumbnail_url,
    url: row.url,
    durationSeconds: row.duration_seconds,
    matchedDjs: JSON.parse(row.matched_djs_json || '[]') as string[],
    allArtists: JSON.parse(row.all_artists_json || '[]') as string[],
    isB2b: Boolean(row.is_b2b),
    festival: row.festival,
    eventTitle: row.event_title,
    stage: row.stage,
    genres: JSON.parse(row.genres_json || '[]') as string[],
    parentGenres: JSON.parse(row.parent_genres_json || '[]') as string[],
    genreSource: row.genre_source,
    rating,
  };
}

export { parentGenresFor };
