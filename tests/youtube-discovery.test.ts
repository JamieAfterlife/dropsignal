import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildHandleGuesses,
  discoverYoutubeChannelsFromMusicBrainz,
} from '../worker/sync/youtube-discovery';
import { invalidateSettingsCache } from '../worker/db';
import type { Env } from '../worker/types';

function createDiscoveryMockDb(opts: {
  existingSources?: Array<{ channel_id: string; artist_names_json: string; status: string | null }>;
  artists?: Array<{ mbid: string; name: string; no_youtube_channel?: number }>;
  youtubeApiKey?: string;
}) {
  const insertedSources: Array<unknown[]> = [];
  const checkedArtists: string[] = [];

  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        async all() {
          if (sql.includes('FROM settings')) {
            return {
              results: opts.youtubeApiKey
                ? [{ key: 'youtube_api_key', value: opts.youtubeApiKey }]
                : [],
            };
          }
          if (sql.includes('FROM video_sources')) {
            return { results: opts.existingSources || [] };
          }
          if (sql.includes('FROM artists')) {
            const rows = (opts.artists || []).filter((a) => !a.no_youtube_channel);
            return { results: rows };
          }
          return { results: [] };
        },
        async first() {
          return null;
        },
        async run() {
          if (sql.includes('INSERT OR IGNORE INTO video_sources')) {
            insertedSources.push(bound);
          } else if (sql.includes('UPDATE artists SET yt_checked_at')) {
            checkedArtists.push(String(bound[1]));
          }
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;

  return { db, insertedSources, checkedArtists };
}

afterEach(() => {
  vi.unstubAllGlobals();
  invalidateSettingsCache();
});

describe('buildHandleGuesses', () => {
  it('generates normalized handle guesses for standard artist names', () => {
    expect(buildHandleGuesses('Spiritbox')).toEqual([
      '@spiritbox',
      '@spiritboxofficial',
      '@spiritboxband',
      '@spiritboxmusic',
    ]);
    expect(buildHandleGuesses('Electric Callboy!')).toEqual([
      '@electriccallboy',
      '@electriccallboyofficial',
      '@electriccallboyband',
      '@electriccallboymusic',
    ]);
  });

  it('returns empty array for short slugs or CJK-only names', () => {
    expect(buildHandleGuesses('A')).toEqual([]);
    expect(buildHandleGuesses('Joe')).toEqual([]);
    expect(buildHandleGuesses('花冷え。')).toEqual([]);
  });
});

describe('discoverYoutubeChannelsFromMusicBrainz', () => {
  it('never re-suggests a rejected channel_id while still retrying the artist for a valid channel', async () => {
    const rejectedId = 'UC0000000000000000000001';
    const validId = 'UC0000000000000000000002';

    const { db, insertedSources, checkedArtists } = createDiscoveryMockDb({
      youtubeApiKey: 'test-key',
      existingSources: [
        {
          channel_id: rejectedId,
          artist_names_json: JSON.stringify(['Alpha Wolf']),
          status: 'rejected',
        },
      ],
      artists: [
        { mbid: 'mbid-alpha', name: 'Alpha Wolf' },
        { mbid: 'mbid-no-yt', name: 'NoYT Band', no_youtube_channel: 1 },
      ],
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('forHandle=%40alphawolf&')) {
        return new Response(
          JSON.stringify({ items: [{ id: rejectedId, snippet: { title: 'Alpha Wolf Fake' } }] }),
          { status: 200 },
        );
      }
      if (url.includes('forHandle=%40alphawolfofficial')) {
        return new Response(
          JSON.stringify({ items: [{ id: validId, snippet: { title: 'Alpha Wolf Official' } }] }),
          { status: 200 },
        );
      }
      if (url.includes('feeds/videos.xml')) {
        return new Response(
          '<feed><author><name>Alpha Wolf Official</name></author></feed>',
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const env = { DB: db } as unknown as Env;
    const res = await discoverYoutubeChannelsFromMusicBrainz(env, 10);

    expect(res).toEqual({ checked: 1, added: 1 });
    expect(insertedSources).toHaveLength(1);
    expect(insertedSources[0][0]).toBe(validId);
    expect(checkedArtists).toEqual(['mbid-alpha']);
  });

  it('stops cleanly before hitting the 40-subrequest cap and leaves unchecked artists unstamped', async () => {
    const artists = Array.from({ length: 20 }, (_, i) => ({
      mbid: `mbid-${i}`,
      name: `TestBand${i}`,
    }));
    const { db, checkedArtists } = createDiscoveryMockDb({
      youtubeApiKey: 'test-key',
      artists,
    });

    let fetchCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        fetchCount++;
        const url = String(input);
        const match = /forHandle=%40testband(\d+)/i.exec(url);
        if (match) {
          const idx = match[1];
          const cid = `UC${idx.padStart(22, '0')}`;
          return new Response(
            JSON.stringify({ items: [{ id: cid, snippet: { title: `TestBand${idx} Official` } }] }),
            { status: 200 },
          );
        }
        return new Response('<feed><author><name>TestBand Official</name></author></feed>', { status: 200 });
      }),
    );

    const env = { DB: db } as unknown as Env;
    const res = await discoverYoutubeChannelsFromMusicBrainz(env, 20);

    expect(fetchCount).toBeLessThanOrEqual(40);
    expect(res.checked).toBe(18);
    expect(res.checked).toBeLessThan(artists.length);
    expect(checkedArtists.length).toBe(res.checked);
  });
});
