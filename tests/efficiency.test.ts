import { describe, expect, it } from 'vitest';
import {
  fetchExistingIds,
  fetchVideoBlacklistForIds,
  getSettings,
  getSettingValue,
  invalidateSettingsCache,
} from '../worker/db';
import { isObviouslyExcludedDjVideo } from '../worker/dj-genres';
import { reclassifyAllDjSets } from '../worker/sync/dj-sets';

function createSettingsMockDb(initial: Record<string, string>) {
  let queryCount = 0;
  const rows = Object.entries(initial).map(([key, value]) => ({ key, value }));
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
          if (sql.includes('FROM settings')) {
            return { results: rows };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT OR IGNORE INTO settings')) {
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
    expect(dbA.getQueryCount()).toBe(1);
    expect(dbB.getQueryCount()).toBe(1);

    invalidateSettingsCache(dbA.db);
    await getSettingValue(dbA.db, 'app_name');
    expect(dbA.getQueryCount()).toBe(2);
    expect(dbB.getQueryCount()).toBe(1);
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
