import { describe, expect, it } from 'vitest';
import {
  bandTitleMatchesArtist,
  extractBandFestival,
  isBandFullSetCandidate,
  isFanCamUpload,
  isProShotMajorFestival,
  matchBandsInTitle,
  STARTER_BAND_CHANNELS,
} from '../worker/sync/band-sets';
import { classifyFullSetDestination } from '../worker/sync/set-routing';

describe('Band Full Sets pro-shot & festival rules', () => {
  it('includes aliveproduction.nz in the approved starter pack', () => {
    const alive = STARTER_BAND_CHANNELS.find((c) => c.key === 'aliveproduction');
    expect(alive).toBeDefined();
    expect(alive?.name).toBe('aliveproduction.nz');
    expect(alive?.handle).toBe('@aliveproduction-nz');
    expect(alive?.kind).toBe('proshot');
  });

  it('recognizes major festivals and approved pro-shot channels', () => {
    expect(extractBandFestival('Parkway Drive - Live at Wacken 2026', 'WackenTV')).toBe('Wacken');
    expect(extractBandFestival('Spiritbox - Hellfest 2026', 'ARTE Concert', 'ARTE Concert')).toBe('Hellfest');
    expect(extractBandFestival('Devilskin Live at Powerstation', 'aliveproduction.nz', 'aliveproduction.nz')).toBe(
      'aliveproduction.nz',
    );
    expect(extractBandFestival('Knocked Loose Full Set', 'hate5six', 'hate5six')).toBe('hate5six');
    expect(extractBandFestival('Turnstile: Tiny Desk Concert', 'NPR Music', 'Tiny Desk')).toBe('Tiny Desk');
    expect(extractBandFestival('Gojira - Full Show', 'KEXP', 'KEXP')).toBe('KEXP');
    expect(extractBandFestival('Sleep Token - Download Festival 2026', 'DownloadFest')).toBe('Download');
  });

  it('accepts approved channel pro-shot sets and rejects album streams, interviews, and short clips', () => {
    expect(
      isBandFullSetCandidate({
        title: 'Devilskin Live at The Powerstation (Full Concert)',
        durationSeconds: 3600,
        tags: [],
        sourceKind: 'approved_channel',
        channelKind: 'proshot',
        channelName: 'aliveproduction.nz',
      }),
    ).toBe(true);

    expect(
      isBandFullSetCandidate({
        title: 'Parkway Drive - "Prey (Live at the Sydney Opera House)" (Full Album Stream)',
        durationSeconds: 3600,
        tags: [],
        sourceKind: 'approved_channel',
        channelKind: 'festival',
        channelName: 'WackenTV',
      }),
    ).toBe(false);

    expect(
      isBandFullSetCandidate({
        title: 'Band Interview Backstage at Wacken 2026',
        durationSeconds: 1800,
        tags: [],
        sourceKind: 'approved_channel',
        channelKind: 'festival',
        channelName: 'WackenTV',
      }),
    ).toBe(false);

    expect(
      isBandFullSetCandidate({
        title: 'Band - Single Song Live',
        durationSeconds: 300,
        tags: [],
        sourceKind: 'approved_channel',
        channelKind: 'proshot',
        channelName: 'hate5six',
      }),
    ).toBe(false);
  });

  it('allows untracked uploads ONLY when pro-shot from a major festival and rejects fan cams', () => {
    expect(
      isProShotMajorFestival(
        'Parkway Drive - Live at Wacken 2026 (Pro-Shot Full Concert)',
        'Official multi-cam broadcast',
        'Metal Broadcast',
      ),
    ).toBe(true);

    expect(
      isFanCamUpload('Parkway Drive Live at Wacken 2026 (Front Row Fan Cam iPhone 16)', ''),
    ).toBe(true);
    expect(
      isProShotMajorFestival('Parkway Drive Live at Wacken 2026 (Front Row Fan Cam)', 'Shot on iPhone', 'Random Fan'),
    ).toBe(false);

    expect(
      isProShotMajorFestival('Parkway Drive Live at Wacken 2026', "I don't own this video, want me to remove?", 'Reupload'),
    ).toBe(false);

    expect(
      isBandFullSetCandidate({
        title: 'Parkway Drive - Live at Wacken 2026 (Pro-Shot Full Concert)',
        description: 'Official broadcast',
        durationSeconds: 3600,
        tags: [],
        sourceKind: 'proshot_search',
        channelName: 'Metal Archive',
      }),
    ).toBe(true);

    expect(
      isBandFullSetCandidate({
        title: 'Parkway Drive - Live at Small Club 2026',
        description: 'Cool show',
        durationSeconds: 3600,
        tags: [],
        sourceKind: 'proshot_search',
        channelName: 'Random Fan',
      }),
    ).toBe(false);

    expect(
      isBandFullSetCandidate({
        title: 'Electric Callboy - TEKKNO LIVE IN EUROPE (FULL SHOW)',
        description: 'Official full show on our YouTube channel!',
        durationSeconds: 5400,
        tags: [],
        sourceKind: 'artist_channel',
        channelName: 'Electric Callboy',
      }),
    ).toBe(true);

    expect(
      isBandFullSetCandidate({
        title: 'Mix Stream: Stick To Your Guns',
        description: 'Mixing the multitrack live audio',
        durationSeconds: 3600,
        tags: [],
        sourceKind: 'approved_channel',
        channelKind: 'proshot',
        channelName: 'Leo Sypniewski | Multitracked Concerts',
      }),
    ).toBe(false);
  });

  it('prevents single-word bands like Death or Sleep from matching unrelated bands', () => {
    expect(bandTitleMatchesArtist('Death Cab for Cutie: Tiny Desk Concert', 'Death')).toBe(false);
    expect(bandTitleMatchesArtist('Napalm Death: Tiny Desk Concert', 'Death')).toBe(false);
    expect(bandTitleMatchesArtist('Creeping Death - Live at JAG 2025', 'Death')).toBe(false);
    expect(bandTitleMatchesArtist('Iguana Death Cult - Full Performance (Live on KEXP)', 'Death')).toBe(false);
    expect(bandTitleMatchesArtist('Zulu - Live at Death Rites Aftershow', 'Death')).toBe(false);
    expect(bandTitleMatchesArtist('Cannibal Corpse – Full Set of Pure Death Metal Mayhem!', 'Death')).toBe(false);
    expect(bandTitleMatchesArtist('Death Angel - Wacken 2024', 'Death')).toBe(false);
    expect(bandTitleMatchesArtist('Sleep Token - Download 2026', 'Sleep')).toBe(false);

    expect(bandTitleMatchesArtist('Death - Live in L.A. (Full Concert)', 'Death')).toBe(true);
    expect(bandTitleMatchesArtist('[hate5six] Death - Full Set', 'Death')).toBe(true);
    expect(bandTitleMatchesArtist('Death | Wacken 1998', 'Death')).toBe(true);
    expect(bandTitleMatchesArtist('Death Live at Dynamo 1998', 'Death')).toBe(true);
  });

  it('excludes tour headliners, stage names, and substring artist collisions', () => {
    expect(
      matchBandsInTitle('Enterprise Earth Live!! Houston, Texas Hanabie Headline Tour 2026', [
        'Enterprise Earth',
        'Earth',
        'HANABIE.',
      ]),
    ).toEqual(['Enterprise Earth']);

    expect(
      matchBandsInTitle('PeelingFlesh - "Full Set" Live!! Lorna Shore Headliner 2025 Houston, TX', [
        'PEELINGFLESH',
        'Lorna Shore',
      ]),
    ).toEqual(['PEELINGFLESH']);

    expect(
      matchBandsInTitle('Synestia - "Full Set" Live!! Shadow of Intent Headliner 2026 San Antonio, TX', [
        'Shadow of Intent',
      ]),
    ).toEqual([]);

    expect(
      matchBandsInTitle('💀 WHITECHAPEL - Live Set Performance | Bloodstock 2024 | Ronnie James Dio Stage 🤘', [
        'Whitechapel',
        'Dio',
      ]),
    ).toEqual(['Whitechapel']);

    expect(
      matchBandsInTitle('The Ghost Inside - Graspop Metal Meeting 2023 (Full Show - Pro Shot HD)', [
        'The Ghost Inside',
        'Ghost',
      ]),
    ).toEqual(['The Ghost Inside']);

    expect(
      matchBandsInTitle('Kublai Khan TX - Full Set w/ Multitrack Audio - Live @ The Roxy', [
        'Kublai Khan TX',
        'Kublai Khan',
      ]),
    ).toEqual(['Kublai Khan TX']);

    expect(matchBandsInTitle('Full Set: Knocked Loose at Outbreak', ['Knocked Loose'])).toEqual(['Knocked Loose']);
    expect(bandTitleMatchesArtist('愛探眼影 - Full Set Live', '愛探眼影')).toBe(true);
  });
});

describe('Full set auto-routing between Band Sets, DJ Sets, and Live Videos', () => {
  const artistGenreByLower = new Map<string, string>([
    ['wargasm', 'Hardcore / Punk'],
    ['bilmuri', 'Rock'],
    ['silverstein', 'Metal'],
    ['jauz', 'Electronic / DnB'],
    ['skrillex', 'Electronic / DnB'],
    ['august burns red', 'Metal'],
    ['foo fighters', 'Rock'],
  ]);
  const djNamesLower = new Set<string>(['deadmau5']);

  it('routes long band live shows to band_sets', () => {
    expect(
      classifyFullSetDestination({
        title: '𝐖𝐀𝐑𝐆𝐀𝐒𝐌 - LIVE IN LONDON 2025 (Full show)',
        durationSeconds: 4036,
        tags: [],
        channelName: 'WARGASM',
        matchedArtists: ['WARGASM'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('band_sets');

    expect(
      classifyFullSetDestination({
        title: 'BILMURI - KINDA HARD LIVE IN NASHVILLE FULL SHOW (TURBO THICK EDITION)',
        durationSeconds: 4889,
        tags: [],
        channelName: 'Bilmuri',
        matchedArtists: ['Bilmuri'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('band_sets');

    expect(
      classifyFullSetDestination({
        title: 'Silverstein - Live at Vans Warped Tour 2026',
        durationSeconds: 2485,
        tags: [],
        channelName: 'UNFD',
        matchedArtists: ['Silverstein'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('band_sets');
  });

  it('routes long DJ / electronic live sets to dj_sets', () => {
    expect(
      classifyFullSetDestination({
        title: 'Jauz - Closing the Chapter [3 Hour Live Set From Academy Los Angeles]',
        durationSeconds: 8889,
        tags: [],
        channelName: 'JAUZ',
        matchedArtists: ['Jauz'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('dj_sets');

    expect(
      classifyFullSetDestination({
        title: 'Skrillex - Live at Ultra Music Festival 2026',
        durationSeconds: 3600,
        tags: [],
        channelName: 'Skrillex',
        matchedArtists: ['Skrillex'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('dj_sets');

    expect(
      classifyFullSetDestination({
        title: 'deadmau5 - Full Live Set at Red Rocks',
        durationSeconds: 5400,
        tags: [],
        channelName: 'deadmau5',
        matchedArtists: ['deadmau5'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('dj_sets');
  });

  it('keeps short live songs and long non-live videos in videos', () => {
    expect(
      classifyFullSetDestination({
        title: 'WARGASM - Spitfire (Live in London)',
        durationSeconds: 240,
        tags: [],
        channelName: 'WARGASM',
        matchedArtists: ['WARGASM'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('videos');

    expect(
      classifyFullSetDestination({
        title: 'August Burns Red - Winter Wilderness EP (Snow Globe Ambience)',
        durationSeconds: 1416,
        tags: [],
        channelName: 'augustburnsred',
        matchedArtists: ['August Burns Red'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('videos');

    expect(
      classifyFullSetDestination({
        title: 'Foo Fighters - Your Favorite Toy (Short Film)',
        durationSeconds: 1653,
        tags: [],
        channelName: 'Foo Fighters',
        matchedArtists: ['Foo Fighters'],
        artistGenreByLower,
        djNamesLower,
      }),
    ).toBe('videos');
  });
});
