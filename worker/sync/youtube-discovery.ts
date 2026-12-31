import { getSettingValue } from '../db';
import type { ArtistRow, Env } from '../types';
import { mbFetchJson } from './musicbrainz';
import { fetchChannelRssUploadsWithStatus, titleMentionsArtist } from './youtube';

const YT_CHANNEL_ID_RE = /youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{20,})/i;
const YT_HANDLE_URL_RE = /youtube\.com\/@([a-zA-Z0-9._-]{2,})/i;
const YT_API_ROOT = 'https://www.googleapis.com/youtube/v3';

export async function resolveYoutubeChannelHandle(
  urlOrHandle: string,
  apiKey?: string,
  onFetch?: () => void,
): Promise<{ channelId: string; handle: string | null; channelName?: string } | null> {
  const raw = urlOrHandle.trim();
  if (!raw) return null;

  if (/^UC[a-zA-Z0-9_-]{20,}$/.test(raw)) {
    return { channelId: raw, handle: null };
  }

  const directIdMatch = YT_CHANNEL_ID_RE.exec(raw);
  if (directIdMatch) {
    return { channelId: directIdMatch[1], handle: null };
  }

  const handleMatch = YT_HANDLE_URL_RE.exec(raw) || /^@?([a-zA-Z0-9._-]{2,})$/.exec(raw);
  if (!handleMatch) return null;
  const handle = `@${handleMatch[1].replace(/^@/, '')}`;

  // Prefer official YouTube Data API channels?forHandle= (1 quota unit, zero HTML scraping!)
  if (apiKey) {
    try {
      const qs = new URLSearchParams({
        part: 'snippet',
        forHandle: handle,
        key: apiKey,
      });
      onFetch?.();
      const res = await fetch(`${YT_API_ROOT}/channels?${qs.toString()}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{ id?: string; snippet?: { title?: string } }>;
        };
        const item = data.items?.[0];
        if (item?.id) {
          return {
            channelId: item.id,
            handle,
            channelName: item.snippet?.title,
          };
        }
        return null;
      }
    } catch {
      // fall through to HTML lookup below
    }
  }

  try {
    onFetch?.();
    const res = await fetch(`https://www.youtube.com/${encodeURIComponent(handle)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; DropSignal/3.0)',
        Accept: 'text/html',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m =
      /channel\/(UC[a-zA-Z0-9_-]{20,})/.exec(html) ||
      /"(?:externalId|channelId)":"(UC[a-zA-Z0-9_-]{20,})"/.exec(html);
    if (!m) return null;
    return { channelId: m[1], handle };
  } catch {
    return null;
  }
}

export interface ChannelPreviewItem {
  videoId: string;
  title: string;
  publishedAt: string;
}

export interface YoutubeChannelCandidate {
  channelId: string;
  handle: string | null;
  channelName: string;
  description?: string;
  thumbnailUrl?: string | null;
  preview: ChannelPreviewItem[];
}

function isDirectYoutubeChannelInput(raw: string): boolean {
  const s = raw.trim();
  return (
    /^UC[a-zA-Z0-9_-]{20,}$/.test(s) ||
    YT_CHANNEL_ID_RE.test(s) ||
    YT_HANDLE_URL_RE.test(s) ||
    s.startsWith('@')
  );
}

/**
 * Resolve a direct YouTube URL/@handle/UC ID or search by artist name,
 * returning candidate channels with recent video titles via free RSS.
 */
export async function previewYoutubeChannels(
  _env: Env,
  queryOrUrl: string,
  apiKey?: string,
): Promise<{ candidates: YoutubeChannelCandidate[]; usedApi: boolean }> {
  const raw = queryOrUrl.trim();
  if (!raw) return { candidates: [], usedApi: false };

  if (isDirectYoutubeChannelInput(raw)) {
    const resolved = await resolveYoutubeChannelHandle(raw, apiKey);
    if (!resolved) return { candidates: [], usedApi: Boolean(apiKey) };
    const rss = await fetchChannelRssUploadsWithStatus(resolved.channelId);
    const preview = rss.items.slice(0, 5).map((v) => ({
      videoId: v.videoId,
      title: v.title,
      publishedAt: v.publishedAt,
    }));
    return {
      candidates: [
        {
          channelId: resolved.channelId,
          handle: resolved.handle,
          channelName: (rss.ok && rss.channelName) || resolved.channelName || resolved.handle || resolved.channelId,
          preview,
        },
      ],
      usedApi: Boolean(apiKey),
    };
  }

  // Name search with YouTube Data API v3 (when configured)
  if (apiKey) {
    try {
      const qs = new URLSearchParams({
        part: 'snippet',
        type: 'channel',
        maxResults: '5',
        q: raw,
        key: apiKey,
      });
      const res = await fetch(`${YT_API_ROOT}/search?${qs.toString()}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{
            id?: { channelId?: string };
            snippet?: {
              title?: string;
              description?: string;
              thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
            };
          }>;
        };
        const items = (data.items || []).filter((it) => Boolean(it.id?.channelId)).slice(0, 5);
        const candidates = await Promise.all(
          items.map(async (it): Promise<YoutubeChannelCandidate> => {
            const channelId = it.id!.channelId!;
            const rss = await fetchChannelRssUploadsWithStatus(channelId).catch(() => null);
            const preview = (rss?.items || []).slice(0, 4).map((v) => ({
              videoId: v.videoId,
              title: v.title,
              publishedAt: v.publishedAt,
            }));
            return {
              channelId,
              handle: null,
              channelName: (rss?.ok && rss.channelName) || it.snippet?.title || channelId,
              description: it.snippet?.description || undefined,
              thumbnailUrl: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url || null,
              preview,
            };
          }),
        );
        return { candidates, usedApi: true };
      }
    } catch {
      // Fall through to free handle guesses below
    }
  }

  // Free fallback without API key: try @handle guesses + RSS previews
  const guesses = buildHandleGuesses(raw).slice(0, 4);
  const resolvedList = await Promise.all(
    guesses.map(async (guess): Promise<YoutubeChannelCandidate | null> => {
      const resolved = await resolveYoutubeChannelHandle(guess).catch(() => null);
      if (!resolved) return null;
      const rss = await fetchChannelRssUploadsWithStatus(resolved.channelId).catch(() => null);
      if (!rss || !rss.ok) return null;
      return {
        channelId: resolved.channelId,
        handle: resolved.handle,
        channelName: rss.channelName || resolved.channelName || guess,
        preview: rss.items.slice(0, 4).map((v) => ({
          videoId: v.videoId,
          title: v.title,
          publishedAt: v.publishedAt,
        })),
      };
    }),
  );

  const seen = new Set<string>();
  const candidates: YoutubeChannelCandidate[] = [];
  for (const c of resolvedList) {
    if (!c || seen.has(c.channelId)) continue;
    seen.add(c.channelId);
    candidates.push(c);
  }
  return { candidates, usedApi: false };
}

export function buildHandleGuesses(artistName: string): string[] {
  const slug = artistName.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (slug.length < 4) return [];
  return [`@${slug}`, `@${slug}official`, `@${slug}band`, `@${slug}music`];
}

/**
 * YouTube channel discovery using official channels?forHandle= (1 unit) + MusicBrainz URL relations.
 * All newly discovered artist channels are inserted with status='pending' and enabled=0
 * so the user reviews & approves them before they are scanned.
 */
export async function discoverYoutubeChannelsFromMusicBrainz(
  env: Env,
  limitArtists = 10,
): Promise<{ checked: number; added: number }> {
  const contact = env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
  const apiKey = env.YOUTUBE_API_KEY || (await getSettingValue(env.DB, 'youtube_api_key')) || undefined;

  const { results: existingSources } = await env.DB.prepare(
    'SELECT channel_id, artist_names_json, status FROM video_sources',
  ).all<{ channel_id: string; artist_names_json: string; status: string | null }>();

  // Keep ALL channel_ids (including rejected) so bad channels are never suggested again
  const mappedIds = new Set(existingSources.map((s) => s.channel_id));
  // Only skip artist names that already have a pending or approved channel
  const mappedNames = new Set<string>();
  for (const s of existingSources) {
    if ((s.status || 'approved') === 'rejected') continue;
    try {
      for (const n of JSON.parse(s.artist_names_json || '[]') as string[]) {
        mappedNames.add(n.trim().toLowerCase());
      }
    } catch {
      // ignore
    }
  }

  const { results: candidates } = await env.DB.prepare(
    `SELECT mbid, name FROM artists
     WHERE active = 1 AND COALESCE(no_youtube_channel, 0) = 0
     ORDER BY yt_checked_at ASC, manual_tracking DESC, COALESCE(lastfm_scrobbles, 0) DESC, name COLLATE NOCASE ASC`,
  ).all<Pick<ArtistRow, 'mbid' | 'name'>>();

  const unmapped = candidates
    .filter((a) => !mappedNames.has(a.name.trim().toLowerCase()))
    .slice(0, limitArtists);

  const MAX_SUBREQUESTS = 40;
  let subrequestsUsed = 0;
  const onFetch = () => {
    subrequestsUsed++;
  };
  let checked = 0;
  let added = 0;
  for (const artist of unmapped) {
    if (subrequestsUsed >= MAX_SUBREQUESTS - 4) break;
    checked++;
    try {
      let resolved: { channelId: string; handle: string | null; channelName?: string } | null = null;
      let rssPreview: { channelName: string; items: ChannelPreviewItem[] } | null = null;

      // 1. Fast exact-handle probe via YouTube Data API forHandle (1 unit each, zero scraping)
      if (apiKey) {
        for (const guess of buildHandleGuesses(artist.name).slice(0, 2)) {
          if (subrequestsUsed >= MAX_SUBREQUESTS) break;
          const h = await resolveYoutubeChannelHandle(guess, apiKey, onFetch);
          if (!h || mappedIds.has(h.channelId)) continue;
          const cname = (h.channelName || '').trim();
          if (cname.toLowerCase().endsWith(' - topic')) continue;
          if (cname && !titleMentionsArtist(cname, artist.name) && !titleMentionsArtist(guess, artist.name)) {
            continue;
          }
          resolved = h;
          break;
        }
      }

      // 2. Check MusicBrainz URL relations (/channel/UC... or /@handle)
      if (!resolved && subrequestsUsed < MAX_SUBREQUESTS - 2) {
        onFetch();
        const data = await mbFetchJson<{ relations?: Array<{ url?: { resource?: string } }> }>(
          `artist/${artist.mbid}`,
          { inc: 'url-rels' },
          contact,
          2,
        );
        for (const rel of data.relations || []) {
          const url = rel.url?.resource || '';
          const idMatch = YT_CHANNEL_ID_RE.exec(url);
          if (idMatch && !mappedIds.has(idMatch[1])) {
            resolved = { channelId: idMatch[1], handle: null };
            break;
          }
          const handleMatch = YT_HANDLE_URL_RE.exec(url);
          if (handleMatch && subrequestsUsed < MAX_SUBREQUESTS) {
            const h = await resolveYoutubeChannelHandle(`@${handleMatch[1]}`, apiKey, onFetch);
            if (h && !mappedIds.has(h.channelId)) {
              resolved = h;
              break;
            }
          }
        }
      }

      // 3. Fallback: try remaining handle guesses if no API key or still missing
      if (!resolved && !apiKey) {
        for (const guess of buildHandleGuesses(artist.name)) {
          if (subrequestsUsed >= MAX_SUBREQUESTS - 1) break;
          const h = await resolveYoutubeChannelHandle(guess, undefined, onFetch);
          if (!h || mappedIds.has(h.channelId)) continue;
          const rss = await fetchChannelRssUploadsWithStatus(h.channelId, { maxAttempts: 1, onFetch });
          if (!rss.ok || rss.channelName.toLowerCase().endsWith(' - topic')) continue;
          const matchesChannel = titleMentionsArtist(rss.channelName, artist.name);
          const matchesUpload = rss.items.slice(0, 5).some((v) => titleMentionsArtist(v.title, artist.name));
          if (matchesChannel || matchesUpload) {
            resolved = h;
            rssPreview = {
              channelName: rss.channelName,
              items: rss.items.slice(0, 3).map((v) => ({
                videoId: v.videoId,
                title: v.title,
                publishedAt: v.publishedAt,
              })),
            };
            break;
          }
        }
      }

      if (resolved && !mappedIds.has(resolved.channelId)) {
        if (!rssPreview && subrequestsUsed < MAX_SUBREQUESTS) {
          const rss = await fetchChannelRssUploadsWithStatus(resolved.channelId, { maxAttempts: 1, onFetch }).catch(() => null);
          if (rss?.ok && !rss.channelName.toLowerCase().endsWith(' - topic')) {
            rssPreview = {
              channelName: rss.channelName,
              items: rss.items.slice(0, 3).map((v) => ({
                videoId: v.videoId,
                title: v.title,
                publishedAt: v.publishedAt,
              })),
            };
          } else if (resolved.channelName) {
            rssPreview = { channelName: resolved.channelName, items: [] };
          }
        }

        mappedIds.add(resolved.channelId);
        await env.DB.prepare(
          `INSERT OR IGNORE INTO video_sources (channel_id, handle, kind, artist_names_json, enabled, discovered, status, channel_name, preview_json)
           VALUES (?, ?, 'artist', ?, 0, 1, 'pending', ?, ?)`,
        )
          .bind(
            resolved.channelId,
            resolved.handle,
            JSON.stringify([artist.name]),
            rssPreview?.channelName || resolved.channelName || null,
            JSON.stringify(rssPreview?.items || []),
          )
          .run();
        added++;
      }
    } catch {
      // Non-fatal
    } finally {
      await env.DB.prepare('UPDATE artists SET yt_checked_at = ? WHERE mbid = ?')
        .bind(new Date().toISOString(), artist.mbid)
        .run();
    }
  }

  return { checked, added };
}
