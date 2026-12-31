import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchExistingIds,
  fetchVideoBlacklistForIds,
  getSettings,
  getSettingValue,
  getUserSettings,
  invalidateSettingsCache,
  invalidateUserSettingsCache,
} from '../worker/db';
import { isObviouslyExcludedDjVideo } from '../worker/dj-genres';
import { reclassifyAllDjSets } from '../worker/sync/dj-sets';
import { scanYoutubeBatchDetailed } from '../worker/sync/youtube';
import type { VideoSourceRow } from '../worker/types';

function createSettingsMockDb(initial: Record<string, string>) {
  let queryCount = 0;
  const rows = Object.entries(initial).map(([key, value]) => ({ key, value }));
  const userRows = new Map<string, Array<{ key: string; value: string }>>([
    ['admin', Object.entries(initial).map(([key, value]) => ({ key, value }))],
  ]);
  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        async all() {
          queryCount++;
          if (sql.includes('FROM user_settings')) {
            const uid = String(bound[0] || 'admin');
            return { results: userRows.get(uid) || [] };
          }
          if (sql.includes('FROM settings')) {
            return { results: rows };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT OR IGNORE INTO user_settings')) {
            const uid = String(bound[0]);
            const list = userRows.get(uid) || [];
            list.push({ key: String(bound[1]), value: String(bound[2]) });
            userRows.set(uid, list);
          } else if (sql.includes('INSERT OR IGNORE INTO settings')) {
            rows.push({ key: String(bound[0]), value: String(bound[1]) });
          }
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
  return { db, getQueryCount: () => queryCount };
}

describe('settings WeakMap TTL cache', () => {
  it('caches settings per D1Database instance and invalidates cleanly', async () => {
    const dbA = createSettingsMockDb({ app_name: 'AppA', rss_token: 'tok-a' });
    const dbB = createSettingsMockDb({ app_name: 'AppB', rss_token: 'tok-b' });

    const sA1 = await getSettings(dbA.db);
    const valA = await getSettingValue(dbA.db, 'app_name');
    const sB1 = await getSettings(dbB.db);

    expect(sA1.app_name).toBe('AppA');
    expect(valA).toBe('AppA');
    expect(sB1.app_name).toBe('AppB');
    // 1 global settings read + 1 user_settings read per DB
    expect(dbA.getQueryCount()).toBe(2);
    expect(dbB.getQueryCount()).toBe(2);

    invalidateSettingsCache(dbA.db);
    await getSettingValue(dbA.db, 'app_name');
    expect(dbA.getQueryCount()).toBe(3);
    expect(dbB.getQueryCount()).toBe(2);

    const uA = await getUserSettings(dbA.db, 'admin');
    expect(uA.rss_token).toBe('tok-a');
    expect(dbA.getQueryCount()).toBe(3);

    invalidateUserSettingsCache(dbA.db, 'admin');
    await getUserSettings(dbA.db, 'admin');
    expect(dbA.getQueryCount()).toBe(4);
  });
});

describe('scoped chunked D1 lookup helpers', () => {
  it('returns empty sets with 0 queries when ids are empty', async () => {
    let calls = 0;
    const db = {
      prepare() {
        calls++;
        throw new Error('should not query');
      },
    } as unknown as D1Database;

    const existing = await fetchExistingIds(db, 'videos', []);
    const bl = await fetchVideoBlacklistForIds(db, []);

    expect(existing.size).toBe(0);
    expect(bl.approved.size).toBe(0);
    expect(bl.rejected.size).toBe(0);
    expect(calls).toBe(0);
  });

  it('chunks large IN lists at 80 params to stay under D1 limit', async () => {
    const chunkSizes: number[] = [];
    const ids = Array.from({ length: 175 }, (_, i) => `v${i}`);
    const db = {
      prepare() {
        return {
          bind(...args: unknown[]) {
            chunkSizes.push(args.length);
            return {
              async all() {
                return {
                  results: args
                    .filter((id) => id === 'v0' || id === 'v174')
                    .map((id) => ({ id })),
                };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const existing = await fetchExistingIds(db, 'videos', ids);
    expect(chunkSizes).toEqual([80, 80, 15]);
    expect([...existing]).toEqual(['v0', 'v174']);
  });
});

describe('DJ set pre-filtering & diff-only reclassify', () => {
  it('pre-filters obvious non-set DJ uploads without dropping valid sets', () => {
    expect(isObviouslyExcludedDjVideo('Artist - Track (Official Music Video)')).toBe(true);
    expect(isObviouslyExcludedDjVideo('Tomorrowland 2026 Official Teaser #shorts')).toBe(true);
    expect(isObviouslyExcludedDjVideo('Festival 2026 Recap')).toBe(true);
    expect(isObviouslyExcludedDjVideo('Amelie Lens | Boiler Room London')).toBe(false);
    expect(isObviouslyExcludedDjVideo('Charlotte de Witte | Tomorrowland 2026 Full Set')).toBe(false);
  });

  it('skips UPDATE writes in reclassifyAllDjSets when metadata is unchanged', async () => {
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        return {
          bind() {
            return { sql };
          },
          async all() {
            if (sql.includes('FROM dj_artists')) {
              return {
                results: [
                  {
                    id: 'amelie-lens',
                    name: 'Amelie Lens',
                    aliases_json: '[]',
                    default_genres_json: JSON.stringify(['Techno']),
                    youtube_channel_id: null,
                  },
                ],
              };
            }
            if (sql.includes('FROM dj_channels')) {
              return { results: [] };
            }
            if (sql.includes('FROM dj_sets')) {
              return {
                results: [
                  {
                    id: 'set-1',
                    title: 'Amelie Lens | Boiler Room',
                    channel_name: 'Boiler Room',
                    channel_id: 'UCboiler',
                    description: '',
                    tags_json: '[]',
                    matched_djs_json: JSON.stringify(['Amelie Lens']),
                    all_artists_json: JSON.stringify(['Amelie Lens']),
                    is_b2b: 0,
                    festival: 'Boiler Room',
                    event_title: 'Boiler Room',
                    stage: null,
                    genres_json: JSON.stringify(['Techno']),
                    parent_genres_json: JSON.stringify(['Techno']),
                    genre_source: 'artist_fallback',
                  },
                ],
              };
            }
            return { results: [] };
          },
        };
      },
      async batch() {
        batchCalls++;
        return [];
      },
    } as unknown as D1Database;

    const updated = await reclassifyAllDjSets(db);
    expect(updated).toBe(0);
    expect(batchCalls).toBe(0);
  });
});

describe('YouTube RSS-first sync & circuit breaker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function makeSource(i: number): VideoSourceRow {
    const channelId = `UC${String(i).padStart(22, '0')}`;
    return {
      channel_id: channelId,
      handle: null,
      kind: 'artist',
      artist_names_json: JSON.stringify([`Band ${i}`]),
      enabled: 1,
      discovered: 0,
      last_checked_at: null,
      status: 'approved',
      channel_name: `Band ${i}`,
      preview_json: null,
    };
  }

  it('skips RSS retries and trips circuit breaker to playlistItems when apiKey is set', async () => {
    const rssCalls: string[] = [];
    const playlistCalls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/feeds/videos.xml')) {
        rssCalls.push(url);
        return new Response('rate limited', { status: 429 });
      }
      if (url.includes('/playlistItems')) {
        playlistCalls.push(url);
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const sources = Array.from({ length: 12 }, (_, i) => makeSource(i + 1));
    const res = await scanYoutubeBatchDetailed(
      sources,
      [],
      new Set(),
      new Set(),
      new Set(),
      'test-api-key',
      { subrequestBudget: 42 },
    );

    // Chunk 1 tries RSS once per channel (maxAttempts=1), trips rssBlocked,
    // and Chunk 2 skips RSS completely and goes straight to playlistItems.
    expect(rssCalls.length).toBe(6);
    expect(playlistCalls.length).toBe(12);
    expect(res.checkedChannelIds.length).toBe(12);
  });

  it('stays 100% RSS-only and retries transient failures when apiKey is omitted', async () => {
    const callsByChannel = new Map<string, number>();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/feeds/videos.xml')) {
        const m = /channel_id=([^&]+)/.exec(url);
        const cid = m ? decodeURIComponent(m[1]) : 'unknown';
        const count = (callsByChannel.get(cid) || 0) + 1;
        callsByChannel.set(cid, count);
        if (count === 1) return new Response('temp error', { status: 500 });
        return new Response(
          `<feed><author><name>Test Band</name></author></feed>`,
          { status: 200, headers: { 'Content-Type': 'application/atom+xml' } },
        );
      }
      throw new Error(`Unexpected non-RSS fetch: ${url}`);
    });

    const sources = [makeSource(1), makeSource(2)];
    const res = await scanYoutubeBatchDetailed(
      sources,
      [],
      new Set(),
      new Set(),
      new Set(),
      undefined,
      { subrequestBudget: 42 },
    );

    expect(callsByChannel.get(sources[0].channel_id)).toBe(2);
    expect(callsByChannel.get(sources[1].channel_id)).toBe(2);
    expect(res.checkedChannelIds.length).toBe(2);
  });
});
