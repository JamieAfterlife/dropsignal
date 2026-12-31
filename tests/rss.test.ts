import { describe, expect, it } from 'vitest';
import {
  generateDailyDigestRss,
  generateFullSetsRss,
  generateReleaseRss,
  localDateAtHourUtc,
} from '../worker/rss';
import type { BandSetRow, BlacklistRow, DjSetRow, Env, ReleaseRow } from '../worker/types';

interface MockArtist {
  mbid: string;
  genre: string | null;
}

function makeRelease(overrides: Partial<ReleaseRow>): ReleaseRow {
  return {
    id: 'rel-1',
    title: 'Test Album',
    artist: 'Test Band',
    artist_ids_json: '[]',
    watched_artist: 'Test Band',
    watched_artist_id: 'mbid-1',
    release_date: '2026-12-20',
    type: 'Album',
    secondary_types_json: '[]',
    is_live: 0,
    is_appearance: 0,
    appearance_track_count: null,
    cover_url: null,
    musicbrainz_url: 'https://musicbrainz.org/release-group/rel-1',
    links_json: '{}',
    tracklist_json: '[]',
    edition_id: null,
    source: 'musicbrainz',
    genre: null,
    first_seen_at: '2026-12-20T00:00:00Z',
    metadata_checked_at: null,
    notified_at: null,
    ...overrides,
  };
}

function createMockDb(options: {
  settings?: Record<string, string>;
  artists?: MockArtist[];
  releases?: ReleaseRow[];
  blacklist?: BlacklistRow[];
  djSets?: DjSetRow[];
  bandSets?: BandSetRow[];
}) {
  const queries: string[] = [];
  const settingsMap = {
    feed_title: "Jamie's new music",
    timezone: 'Pacific/Auckland',
    lookback_days: '45',
    rss_token: 'test-token',
    ...(options.settings || {}),
  };
  const artistsByMbid = new Map((options.artists || []).map((a) => [a.mbid, a]));
  const releases = options.releases || [];
  const blacklist = options.blacklist || [];
  const djSets = options.djSets || [];
  const bandSets = options.bandSets || [];

  const db = {
    prepare(sql: string) {
      queries.push(sql);
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        async all<T>() {
          if (sql.includes('FROM user_settings') || sql.includes('FROM settings')) {
            return {
              results: Object.entries(settingsMap).map(([key, value]) => ({ key, value })) as T[],
            };
          }
          if (sql.includes('FROM blacklist')) {
            return { results: blacklist as T[] };
          }
          if (sql.includes('FROM user_dj_artists')) {
            return {
              results: djSets.flatMap((s) =>
                JSON.parse(s.matched_djs_json || '[]').map((name: string) => ({ name, aliases_json: '[]' })),
              ) as T[],
            };
          }
          if (sql.includes('FROM user_artists')) {
            return { results: [] as T[] };
          }
          if (sql.includes('FROM dj_channels')) {
            return { results: [] as T[] };
          }
          if (sql.includes('FROM dj_sets')) {
            return { results: djSets.filter((s) => s.hidden === 0) as T[] };
          }
          if (sql.includes('FROM band_sets')) {
            return { results: bandSets.filter((s) => s.hidden === 0) as T[] };
          }
          if (sql.includes('FROM videos')) {
            throw new Error('Unexpected query to videos table');
          }
          if (sql.includes('FROM releases')) {
            const [, start, end] = bound as [string, string, string];
            const filtered = releases
              .filter((r) => r.release_date >= start && r.release_date <= end)
              .map((r) => {
                const artistGenre = r.watched_artist_id ? artistsByMbid.get(r.watched_artist_id)?.genre : null;
                const rGenre = r.genre && r.genre !== '' && r.genre !== 'Other' ? r.genre : null;
                const aGenre = artistGenre && artistGenre !== '' ? artistGenre : null;
                return {
                  ...r,
                  resolved_genre: rGenre || aGenre || 'Other',
                };
              });
            return { results: filtered as T[] };
          }
          return { results: [] as T[] };
        },
        async run() {
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;

  return { db, queries };
}

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    ASSETS: {} as Fetcher,
  };
}

describe('localDateAtHourUtc', () => {
  it('converts Pacific/Auckland 06:00 AM accurately in both NZDT and NZST', () => {
    expect(localDateAtHourUtc('2026-12-30', 6, 'Pacific/Auckland').toISOString()).toBe(
      '2026-12-29T17:00:00.000Z',
    );
    expect(localDateAtHourUtc('2026-07-15', 6, 'Pacific/Auckland').toISOString()).toBe(
      '2026-07-14T18:00:00.000Z',
    );
  });
});

describe('generateReleaseRss', () => {
  it('excludes music videos, includes resolved genre, and respects filters', async () => {
    const { db, queries } = createMockDb({
      artists: [
        { mbid: 'mbid-metal', genre: 'Metal' },
        { mbid: 'mbid-empty', genre: '' },
      ],
      releases: [
        makeRelease({
          id: 'rel-metal',
          artist: 'Spiritbox',
          title: 'Tsunami Sea',
          watched_artist: 'Spiritbox',
          watched_artist_id: 'mbid-metal',
          release_date: '2026-12-28',
          type: 'Album',
          genre: 'Other',
        }),
        makeRelease({
          id: 'rel-explicit',
          artist: 'Pendulum',
          title: 'Inertia',
          watched_artist: 'Pendulum',
          watched_artist_id: 'mbid-empty',
          release_date: '2026-12-27',
          type: 'Single',
          genre: 'Electronic / DnB',
        }),
        makeRelease({
          id: 'rel-blacklisted',
          artist: 'Blocked Artist',
          title: 'Nope',
          watched_artist: 'Blocked Artist',
          release_date: '2026-12-26',
        }),
        makeRelease({
          id: 'rel-comp-demo',
          artist: 'Demo Artist',
          title: 'Old Demo',
          watched_artist: 'Demo Artist',
          release_date: '2026-12-25',
          is_appearance: 1,
          secondary_types_json: JSON.stringify(['Compilation', 'Demo']),
        }),
      ],
      blacklist: [{ kind: 'artist_name', value: 'Blocked Artist' }],
    });

    const xml = await generateReleaseRss(
      db,
      makeEnv(db),
      'https://dropsignal.example',
      new Date('2026-12-30T00:00:00Z'),
    );

    expect(queries.some((q) => q.includes('FROM videos'))).toBe(false);
    expect(xml).not.toContain('(Music Video)');
    expect(xml).toContain('<description>New releases from your DropSignal watchlist</description>');

    expect(xml).toContain('Spiritbox — Tsunami Sea (Album · Metal)');
    expect(xml).toContain('<category>Metal</category>');
    expect(xml).toContain('Genre: Metal · Released: 2026-12-28');

    expect(xml).toContain('Pendulum — Inertia (Single · Electronic / DnB)');
    expect(xml).toContain('<category>Electronic / DnB</category>');

    expect(xml).not.toContain('Blocked Artist');
    expect(xml).not.toContain('Old Demo');
  });
});

describe('generateDailyDigestRss', () => {
  it('emits rolling daily digests when today and yesterday have no releases and keeps pubDate stable', async () => {
    const { db } = createMockDb({
      artists: [{ mbid: 'mbid-1', genre: 'Metal' }],
      releases: [
        makeRelease({
          id: 'rel-past-1',
          artist: 'Architects',
          title: 'Whiplash',
          watched_artist: 'Architects',
          watched_artist_id: 'mbid-1',
          release_date: '2026-12-20',
          type: 'Single',
        }),
        makeRelease({
          id: 'rel-past-2',
          artist: 'Sub Focus',
          title: 'Solar',
          watched_artist: 'Sub Focus',
          watched_artist_id: 'mbid-2',
          release_date: '2026-12-20',
          type: 'EP',
          genre: 'Electronic / DnB',
        }),
        makeRelease({
          id: 'rel-older',
          artist: 'Turnstile',
          title: 'Glow',
          watched_artist: 'Turnstile',
          watched_artist_id: 'mbid-3',
          release_date: '2026-12-10',
          type: 'Album',
          genre: 'Hardcore / Punk',
        }),
      ],
    });

    const xmlPoll1 = await generateDailyDigestRss(
      db,
      makeEnv(db),
      'https://dropsignal.example',
      new Date('2026-12-30T00:00:00Z'),
    );
    const xmlPoll2 = await generateDailyDigestRss(
      db,
      makeEnv(db),
      'https://dropsignal.example',
      new Date('2026-12-30T05:30:00Z'),
    );

    const expectedDec20Pub = localDateAtHourUtc('2026-12-20', 6, 'Pacific/Auckland').toUTCString();
    const expectedDec10Pub = localDateAtHourUtc('2026-12-10', 6, 'Pacific/Auckland').toUTCString();

    expect(xmlPoll1).toContain("Jamie&apos;s new music — Daily Digest (2026-12-20 · 2 releases)");
    expect(xmlPoll1).toContain('<link>https://dropsignal.example/#digest-2026-12-20</link>');
    expect(xmlPoll1).toContain('<guid isPermaLink="false">dropsignal:digest:2026-12-20</guid>');
    expect(xmlPoll1).toContain(`<pubDate>${expectedDec20Pub}</pubDate>`);
    expect(xmlPoll1).toContain('<category>Metal</category>');
    expect(xmlPoll1).toContain('<category>Electronic / DnB</category>');
    expect(xmlPoll1).toContain('Architects — Whiplash</a> · Metal</li>');
    expect(xmlPoll1).toContain('Sub Focus — Solar</a> · Electronic / DnB</li>');

    expect(xmlPoll1).toContain("Jamie&apos;s new music — Daily Digest (2026-12-10 · 1 release)");
    expect(xmlPoll1).toContain('<link>https://dropsignal.example/#digest-2026-12-10</link>');
    expect(xmlPoll1).toContain('<guid isPermaLink="false">dropsignal:digest:2026-12-10</guid>');
    expect(xmlPoll1).toContain(`<pubDate>${expectedDec10Pub}</pubDate>`);

    // pubDate for past days must not drift between polls
    const pubDates1 = xmlPoll1.match(/<pubDate>.*?<\/pubDate>/g);
    const pubDates2 = xmlPoll2.match(/<pubDate>.*?<\/pubDate>/g);
    expect(pubDates1).toEqual(pubDates2);
  });

  it('withholds today digest before 06:00 local time and publishes it at/after 06:00', async () => {
    const { db } = createMockDb({
      releases: [
        makeRelease({
          id: 'rel-today',
          artist: 'Sleep Token',
          title: 'Caramel',
          watched_artist: 'Sleep Token',
          release_date: '2026-12-30',
          type: 'Single',
          genre: 'Metal',
        }),
      ],
    });

    // 2026-12-30 06:00 NZDT == 2026-12-29T17:00:00Z
    const beforeSixAm = await generateDailyDigestRss(
      db,
      makeEnv(db),
      'https://dropsignal.example',
      new Date('2026-12-29T16:59:00Z'),
    );
    expect(beforeSixAm).not.toContain('dropsignal:digest:2026-12-30');

    const atSixAm = await generateDailyDigestRss(
      db,
      makeEnv(db),
      'https://dropsignal.example',
      new Date('2026-12-29T17:00:00Z'),
    );
    expect(atSixAm).toContain('dropsignal:digest:2026-12-30');
    expect(atSixAm).toContain('Sleep Token — Caramel</a> · Metal</li>');
    expect(atSixAm).toContain(`<pubDate>${new Date('2026-12-29T17:00:00Z').toUTCString()}</pubDate>`);
  });
});

describe('generateFullSetsRss', () => {
  it('combines DJ and Band sets newest-first, hides hidden sets, and formats metadata cleanly', async () => {
    const djSet: DjSetRow = {
      id: 'dj-1',
      title: 'A.M.C — Live at Rampage Open Air 2026',
      channel_name: 'Rampage',
      channel_id: 'ch-rampage',
      published_at: '2026-12-28T18:00:00Z',
      thumbnail_url: 'https://img.youtube.com/dj-1.jpg',
      url: 'https://www.youtube.com/watch?v=dj-1',
      description: 'Full DnB set',
      duration_seconds: 3725,
      matched_djs_json: JSON.stringify(['A.M.C']),
      all_artists_json: JSON.stringify(['A.M.C']),
      is_b2b: 0,
      festival: 'Rampage Open Air',
      event_title: 'Rampage Open Air 2026',
      stage: 'Mainstage',
      genres_json: JSON.stringify(['Neurofunk', 'Jump Up']),
      parent_genres_json: JSON.stringify(['Drum & Bass']),
      genre_source: 'title',
      tags_json: '[]',
      hidden: 0,
      first_seen_at: '2026-12-28T18:05:00Z',
    };

    const hiddenDjSet: DjSetRow = {
      ...djSet,
      id: 'dj-hidden',
      title: 'Hidden Set',
      hidden: 1,
    };

    const bandSet: BandSetRow = {
      id: 'band-1',
      title: 'Live at Wacken Open Air 2026',
      channel_name: 'WackenTV',
      channel_id: 'ch-wacken',
      published_at: '2026-12-29T12:00:00Z',
      thumbnail_url: 'https://img.youtube.com/band-1.jpg',
      url: 'https://www.youtube.com/watch?v=band-1',
      description: 'Pro-shot concert',
      duration_seconds: 2740,
      matched_artists_json: JSON.stringify(['Spiritbox']),
      festival: 'Wacken Open Air',
      genre: 'Metal',
      is_proshot: 1,
      source_kind: 'festival',
      hidden: 0,
      first_seen_at: '2026-12-29T12:05:00Z',
    };

    const { db } = createMockDb({
      djSets: [djSet, hiddenDjSet],
      bandSets: [bandSet],
    });

    const xml = await generateFullSetsRss(
      db,
      makeEnv(db),
      'https://dropsignal.example',
      new Date('2026-12-30T00:00:00Z'),
    );

    expect(xml).toContain("Jamie&apos;s new music · Full Sets");
    expect(xml).toContain('Full DJ sets and live band concerts from your DropSignal watchlist');
    expect(xml).not.toContain('Hidden Set');

    // Band set is newer than DJ set and should appear first
    const bandIndex = xml.indexOf('dropsignal:bandset:band-1');
    const djIndex = xml.indexOf('dropsignal:djset:dj-1');
    expect(bandIndex).toBeGreaterThan(-1);
    expect(djIndex).toBeGreaterThan(bandIndex);

    // Band set prepends artist name because it is not in the title
    expect(xml).toContain('Spiritbox — Live at Wacken Open Air 2026 (Band Set · Pro-Shot · Metal · 45:40)');
    expect(xml).toContain('<category>Band Set</category>');
    expect(xml).toContain('<category>Metal</category>');
    expect(xml).toContain('Festival: Wacken Open Air');
    expect(xml).toContain('<media:thumbnail url="https://img.youtube.com/band-1.jpg" />');

    // DJ set avoids duplicating artist name since A.M.C is already in title
    expect(xml).toContain('<title>A.M.C — Live at Rampage Open Air 2026 (DJ Set · Neurofunk · Jump Up · 1:02:05)</title>');
    expect(xml).toContain('<category>DJ Set</category>');
    expect(xml).toContain('<category>Neurofunk</category>');
    expect(xml).toContain('<category>Jump Up</category>');
    expect(xml).toContain('Stage: Mainstage');
    expect(xml).toContain('Festival: Rampage Open Air');
    expect(xml).toContain('<media:thumbnail url="https://img.youtube.com/dj-1.jpg" />');
  });
});
