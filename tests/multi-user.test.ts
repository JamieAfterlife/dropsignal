import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  findUserIdByRssToken,
  getBlacklistSets,
  getUserSettings,
  invalidateSettingsCache,
  invalidateUserSettingsCache,
} from '../worker/db';
import { sendDropPushNotificationsToUsers } from '../worker/push';
import { createSessionCookie } from '../worker/auth';
import { previewYoutubeChannels } from '../worker/sync/youtube-discovery';
import app from '../worker/index';
import type { Env } from '../worker/types';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('multi-user DB helpers isolation', () => {
  it('isolates user_settings per user while sharing global app_name', async () => {
    const db = {
      prepare(sql: string) {
        let bound: unknown[] = [];
        return {
          bind(...args: unknown[]) {
            bound = args;
            return this;
          },
          async all() {
            if (sql.includes('FROM settings')) {
              return { results: [{ key: 'app_name', value: 'DropSignal HQ' }] };
            }
            if (sql.includes('FROM user_settings')) {
              const uid = String(bound[0]);
              if (uid === 'admin') {
                return {
                  results: [
                    { key: 'feed_title', value: "Afterlife's Feed" },
                    { key: 'rss_token', value: 'tok-admin' },
                    { key: 'concert_city', value: 'Auckland' },
                  ],
                };
              }
              return {
                results: [
                  { key: 'feed_title', value: "Alex's Feed" },
                  { key: 'rss_token', value: 'tok-alex' },
                  { key: 'concert_city', value: 'Sydney' },
                ],
              };
            }
            return { results: [] };
          },
          async first() {
            if (sql.includes("key = 'rss_token'")) {
              const tok = String(bound[0]);
              if (tok === 'tok-admin') return { user_id: 'admin', value: 'tok-admin' };
              if (tok === 'tok-alex') return { user_id: 'alex', value: 'tok-alex' };
              return null;
            }
            return null;
          },
          async run() {
            return { success: true };
          },
        };
      },
    } as unknown as D1Database;

    invalidateSettingsCache(db);
    invalidateUserSettingsCache(db);

    const adminSettings = await getUserSettings(db, 'admin');
    const alexSettings = await getUserSettings(db, 'alex');

    expect(adminSettings.app_name).toBe('DropSignal HQ');
    expect(alexSettings.app_name).toBe('DropSignal HQ');
    expect(adminSettings.feed_title).toBe("Afterlife's Feed");
    expect(alexSettings.feed_title).toBe("Alex's Feed");
    expect(adminSettings.concert_city).toBe('Auckland');
    expect(alexSettings.concert_city).toBe('Sydney');

    expect(await findUserIdByRssToken(db, 'tok-admin')).toBe('admin');
    expect(await findUserIdByRssToken(db, 'tok-alex')).toBe('alex');
    expect(await findUserIdByRssToken(db, 'tok-invalid')).toBeNull();
  });

  it('scopes blacklist including dj_set_hidden and band_set_hidden per user', async () => {
    const db = {
      prepare() {
        let uid = '';
        return {
          bind(...args: unknown[]) {
            uid = String(args[0]);
            return this;
          },
          async all() {
            if (uid === 'user-a') {
              return {
                results: [
                  { kind: 'release_id', value: 'rel-1' },
                  { kind: 'dj_set_hidden', value: 'dj-9' },
                ],
              };
            }
            return {
              results: [{ kind: 'band_set_hidden', value: 'band-3' }],
            };
          },
        };
      },
    } as unknown as D1Database;

    const blA = await getBlacklistSets(db, 'user-a');
    const blB = await getBlacklistSets(db, 'user-b');

    expect(blA.releaseIds.has('rel-1')).toBe(true);
    expect(blA.djSetHidden.has('dj-9')).toBe(true);
    expect(blA.bandSetHidden.has('band-3')).toBe(false);

    expect(blB.releaseIds.has('rel-1')).toBe(false);
    expect(blB.djSetHidden.has('dj-9')).toBe(false);
    expect(blB.bandSetHidden.has('band-3')).toBe(true);
  });
});

describe('targeted Web Push dispatch', () => {
  it('sends push only to endpoints belonging to target userIds', async () => {
    const pushedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      pushedUrls.push(String(input));
      return new Response('', { status: 201 });
    });

    const summaryWrites: Array<{ userId: string; body: string }> = [];
    const subs = [
      { user_id: 'admin', endpoint: 'https://push.example/admin' },
      { user_id: 'alex', endpoint: 'https://push.example/alex' },
    ];

    const db = {
      prepare(sql: string) {
        let bound: unknown[] = [];
        return {
          sql,
          bind(...args: unknown[]) {
            bound = args;
            return this;
          },
          async all() {
            if (sql.includes('FROM settings')) {
              return { results: [] };
            }
            if (sql.includes('FROM push_subscriptions')) {
              const targetIds = new Set(bound.map(String));
              return { results: subs.filter((s) => targetIds.has(s.user_id)).map((s) => ({ endpoint: s.endpoint })) };
            }
            return { results: [] };
          },
          async run() {
            return { success: true };
          },
          getBound: () => bound,
        };
      },
      async batch(stmts: Array<{ sql?: string; getBound?: () => unknown[] }>) {
        for (const s of stmts) {
          if (s.sql?.includes('user_settings')) {
            const b = s.getBound?.() || [];
            summaryWrites.push({ userId: String(b[0]), body: String(b[1]) });
          }
        }
        return [];
      },
    } as unknown as D1Database;

    const env: Env = { DB: db, ASSETS: {} as Fetcher };
    const res = await sendDropPushNotificationsToUsers(env, ['alex'], 'New drop for Alex');

    expect(res.sent).toBe(1);
    expect(pushedUrls).toEqual(['https://push.example/alex']);
    expect(summaryWrites.map((w) => w.userId)).toEqual(['alex']);
    expect(summaryWrites[0].body).toContain('New drop for Alex');
  });
});

describe('API RBAC & concert override enforcement', () => {
  function makeApiEnv() {
    const overrideWrites: Array<{ userId: string; concertId: string; customImageUrl: string | null }> = [];
    const globalConcertUpdates: string[] = [];

    const db = {
      prepare(sql: string) {
        let bound: unknown[] = [];
        return {
          bind(...args: unknown[]) {
            bound = args;
            return this;
          },
          async first() {
            if (sql.includes('FROM users WHERE id = ?')) {
              const id = String(bound[0]);
              if (id === 'user-1') {
                return { id: 'user-1', username: 'alex', display_name: 'Alex', role: 'user' };
              }
              if (id === 'admin') {
                return { id: 'admin', username: 'Afterlife', display_name: 'Afterlife', role: 'admin' };
              }
              return null;
            }
            if (sql.includes('FROM concerts WHERE id = ?')) {
              return {
                id: 'c-1',
                title: 'Test Gig',
                matched_artists_json: '[]',
                lineup_text: 'Test Gig',
                venue: 'Powerstation',
                city: 'Auckland',
                region: 'North Island',
                event_date: '2027-02-01',
                end_date: null,
                event_time: '20:00',
                ticket_url: 'https://example.com/tickets',
                source: 'manual',
                image_url: 'https://example.com/global.jpg',
                genre: 'Rock',
                locked_fields_json: '[]',
                watchlisted: 0,
                country: 'NZ',
              };
            }
            if (sql.includes('FROM user_concert_overrides WHERE user_id = ?')) {
              const match = overrideWrites.find(
                (w) => w.userId === String(bound[0]) && w.concertId === String(bound[1]),
              );
              return match ? { custom_image_url: match.customImageUrl, watchlisted: 0 } : null;
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
          async run() {
            if (sql.includes('INSERT INTO user_concert_overrides')) {
              overrideWrites.push({
                userId: String(bound[0]),
                concertId: String(bound[1]),
                customImageUrl: bound[2] ? String(bound[2]) : null,
              });
            } else if (sql.includes('UPDATE concerts SET')) {
              globalConcertUpdates.push(sql);
            }
            return { success: true, meta: { changes: 1 } };
          },
        };
      },
      async batch() {
        return [];
      },
    } as unknown as D1Database;

    const env: Env = {
      DB: db,
      ASSETS: {} as Fetcher,
      SESSION_SECRET: 'rbac-test-secret-0123456789',
    };
    return { env, overrideWrites, globalConcertUpdates };
  }

  it('blocks non-admin global concert creation, edits, admin API, and heavy sync jobs', async () => {
    const { env, overrideWrites, globalConcertUpdates } = makeApiEnv();
    const userCookie = (await createSessionCookie(env, { id: 'user-1', role: 'user' }, false)).split(';')[0];

    const createRes = await app.fetch(
      new Request('http://localhost/api/concerts', {
        method: 'POST',
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'X', venue: 'Y', date: '2027-02-01' }),
      }),
      env,
    );
    expect(createRes.status).toBe(403);

    const globalEditRes = await app.fetch(
      new Request('http://localhost/api/concerts/c-1', {
        method: 'PATCH',
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Hacked Title' }),
      }),
      env,
    );
    expect(globalEditRes.status).toBe(403);

    const posterOverrideRes = await app.fetch(
      new Request('http://localhost/api/concerts/c-1', {
        method: 'PATCH',
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: 'https://example.com/custom.jpg' }),
      }),
      env,
    );
    expect(posterOverrideRes.status).toBe(200);
    const posterJson = (await posterOverrideRes.json()) as {
      concert: { imageUrl: string; hasCustomPoster: boolean };
    };
    expect(posterJson.concert.imageUrl).toBe('https://example.com/custom.jpg');
    expect(posterJson.concert.hasCustomPoster).toBe(true);
    expect(overrideWrites.length).toBe(1);
    expect(globalConcertUpdates.length).toBe(0);

    const adminRes = await app.fetch(
      new Request('http://localhost/api/admin/users', { headers: { Cookie: userCookie } }),
      env,
    );
    expect(adminRes.status).toBe(403);

    const heavySyncRes = await app.fetch(
      new Request('http://localhost/api/sync', {
        method: 'POST',
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ job: 'musicbrainz' }),
      }),
      env,
    );
    expect(heavySyncRes.status).toBe(403);

    const previewRes = await app.fetch(
      new Request('http://localhost/api/manage/video-sources/preview', {
        method: 'POST',
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Spiritbox' }),
      }),
      env,
    );
    expect(previewRes.status).toBe(403);
  });

  it('returns 503 with friendly message when MusicBrainz search is busy', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ error: 'busy' }), { status: 503, headers: { 'Retry-After': '0' } }),
    );
    const { env } = makeApiEnv();
    const userCookie = (await createSessionCookie(env, { id: 'user-1', role: 'user' }, false)).split(';')[0];

    const res = await app.fetch(
      new Request('http://localhost/api/search/artists?q=Metallica', {
        headers: { Cookie: userCookie },
      }),
      env,
    );
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain('MusicBrainz is busy');
  });
});

describe('previewYoutubeChannels', () => {
  it('resolves direct channel ID and returns recent video titles via RSS', async () => {
    const channelId = 'UC1234567890123456789012';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/feeds/videos.xml')) {
        return new Response(
          `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
            <author><name>Spiritbox Official</name></author>
            <entry>
              <yt:videoId>vid123</yt:videoId>
              <title>Spiritbox - Circle With Me (Official Music Video)</title>
              <published>2026-12-01T12:00:00Z</published>
            </entry>
          </feed>`,
          { status: 200, headers: { 'Content-Type': 'application/atom+xml' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const env: Env = { DB: {} as D1Database, ASSETS: {} as Fetcher };
    const result = await previewYoutubeChannels(env, channelId);
    expect(result.candidates.length).toBe(1);
    expect(result.candidates[0].channelId).toBe(channelId);
    expect(result.candidates[0].channelName).toBe('Spiritbox Official');
    expect(result.candidates[0].preview[0].title).toBe('Spiritbox - Circle With Me (Official Music Video)');
  });
});
