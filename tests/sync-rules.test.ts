import { describe, expect, it } from 'vitest';
import {
  buildBatchedAridQuery,
  extractCleanMbAliases,
  isVariousArtists,
  VARIOUS_ARTISTS_MBID,
} from '../worker/sync/musicbrainz';
import {
  classifyVideo,
  isExcludedVideo,
  parseYoutubeDuration,
  titleMentionsArtist,
} from '../worker/sync/youtube';
import {
  dedupeKey,
  isCoverArtArchiveUrl,
  matchesCoverLookupResult,
  pickPreferredCover,
  releaseDedupeKeys,
  sanitizeDeezerCover,
} from '../worker/sync/deezer';
import { filterEligibleListenBrainzArtists } from '../worker/sync/listenbrainz';
import { hashPassword, verifyPassword } from '../worker/auth';
import {
  applyConcertFieldLocks,
  concertDedupeId,
  concertTitleKey,
  dedupeAndMergeConcerts,
  extractFestivalInfo,
  extractJsonLdEvents,
  extractOgImage,
  getFestivalDedupeId,
  inferAuState,
  inferNzRegion,
  normalizeAuCity,
  normalizeConcertEndDate,
  normalizeNzCity,
  isNonConcertEvent,
  matchTrackedArtistsForConcert,
  OFFICIAL_NZ_FESTIVAL_SOURCES,
  parseAstorTheatreHtml,
  parseBigFanHtml,
  parseCentralConcertsFeed,
  parseCenturyVenueHtml,
  parseDestroyAllLinesIndexHtml,
  parseDestroyAllLinesTourHtml,
  parseDunedinVenuesHtml,
  parseEventfindaHtml,
  parseFlicketEventsPayload,
  parseForumMelbourneHtml,
  parseFrontierTouringHtml,
  parseLanewayLineupHtml,
  parseLanewayOfficialPageHtml,
  parseLiveNationVenueHtml,
  parseMetroCityPerthHtml,
  parseMetropolisTouringHtml,
  parseMusicFestivalsAustraliaJson,
  parseMuzeekEvents,
  parseNorthernBassLineupHtml,
  parseOfficialNzFestivalPageHtml,
  parseOztixHtml,
  parsePhoenixIndexHtml,
  parsePhoenixTourHtml,
  parseRhythmAndVinesLineupHtml,
  parseSquarespaceEventsJson,
  parseStudioVenueHtml,
  parseSwdPresentsAtom,
  parseTivoliHtml,
  parseTmrwEventsHtml,
  parseYourMateIndexHtml,
  parseYourMateTourHtml,
  parseTotaraStreetHtml,
  parseUntitledGroupHtml,
  preferRicherConcertTitle,
} from '../worker/sync/concerts';
import {
  collapseSameDayAlbumSingles,
  displayReleaseType,
  isCompilationDemoAppearance,
  isMonthOnlyDate,
  isYearOnlyDate,
} from '../worker/db';
import { resolvePrimaryReleaseLink } from '../src/components/ReleaseCard';
import { buildCalendarMonthGrid } from '../src/components/ConcertsCalendar';
import { formatDisplayDateRange } from '../src/dateFormat';
import type { FeedRelease } from '../src/types';

describe('MusicBrainz batching & release rules', () => {
  it('batches multiple artist MBIDs into one Lucene OR query', () => {
    const q = buildBatchedAridQuery(['id-1', 'id-2', 'id-3'], '2026-11-01', '2027-03-01');
    expect(q).toBe('(arid:id-1 OR arid:id-2 OR arid:id-3) AND firstreleasedate:[2026-11-01 TO 2027-03-01]');
  });

  it('excludes Various Artists by MBID or name', () => {
    expect(isVariousArtists('Various Artists', [])).toBe(true);
    expect(isVariousArtists('Someone Else', [VARIOUS_ARTISTS_MBID])).toBe(true);
    expect(isVariousArtists('Electric Callboy', ['cf075492-d880-4afc-b87b-d6b03e33dacc'])).toBe(false);
  });

  it('classifies a 1-track guest appearance on an album as Single', () => {
    expect(
      displayReleaseType({ type: 'Album', is_appearance: 1, appearance_track_count: 1 }),
    ).toBe('Single');
    expect(
      displayReleaseType({ type: 'Album', is_appearance: 1, appearance_track_count: 3 }),
    ).toBe('Album');
  });

  it('filters compilation + demo appearances', () => {
    expect(
      isCompilationDemoAppearance({
        is_appearance: 1,
        secondary_types_json: JSON.stringify(['Compilation', 'Demo']),
      }),
    ).toBe(true);
    expect(
      isCompilationDemoAppearance({
        is_appearance: 0,
        secondary_types_json: JSON.stringify(['Compilation', 'Demo']),
      }),
    ).toBe(false);
  });

  it('suppresses same-day singles when the same artist drops an album', () => {
    const items = [
      {
        id: 'alb-1',
        artist: 'Ninajirachi',
        watchedArtist: 'Ninajirachi',
        date: '2026-11-25',
        comparableDate: '2026-11-25',
        type: 'Album',
        isAppearance: false,
        rating: 0,
      },
      {
        id: 'sng-1',
        artist: 'Ninajirachi & Mallrat',
        watchedArtist: 'Ninajirachi',
        date: '2026-11-25',
        comparableDate: '2026-11-25',
        type: 'Single',
        isAppearance: false,
        rating: 0,
      },
      {
        id: 'sng-feat',
        artist: 'Someone Else',
        watchedArtist: 'Ninajirachi',
        date: '2026-11-25',
        comparableDate: '2026-11-25',
        type: 'Single',
        isAppearance: true,
        rating: 0,
      },
      {
        id: 'sng-other-day',
        artist: 'Ninajirachi',
        watchedArtist: 'Ninajirachi',
        date: '2026-11-20',
        comparableDate: '2026-11-20',
        type: 'Single',
        isAppearance: false,
        rating: 0,
      },
      {
        id: 'other-artist',
        artist: 'Blessthefall',
        watchedArtist: 'Blessthefall',
        date: '2026-11-25',
        comparableDate: '2026-11-25',
        type: 'Single',
        isAppearance: false,
        rating: 0,
      },
    ];
    expect(collapseSameDayAlbumSingles(items).map((x) => x.id)).toEqual([
      'alb-1',
      'sng-feat',
      'sng-other-day',
      'other-artist',
    ]);
  });
});

describe('Deezer deduplication', () => {
  it('matches deluxe and standard titles to the same dedupe key', () => {
    expect(dedupeKey('Sleep Token', 'Take Me Back To Eden (Deluxe Edition)')).toBe(
      dedupeKey('Sleep Token', 'Take Me Back To Eden'),
    );
    expect(dedupeKey('Black Sabbath', 'Back To The Beginning (Live)')).toBe(
      dedupeKey('Black Sabbath', 'Back to the Beginning'),
    );
  });

  it('strips featured-artist suffixes with and without nested parentheses', () => {
    expect(dedupeKey('Paledusk', 'SATISFIED?? feat. Awich & Aske (Age Factory)')).toBe(
      dedupeKey('Paledusk', 'SATISFIED??'),
    );
    expect(dedupeKey('Paledusk', 'SATISFIED?? (feat. Awich & Aske (Age Factory))')).toBe(
      dedupeKey('Paledusk', 'SATISFIED??'),
    );
    expect(dedupeKey('Artist', 'Song [ft. Guest]')).toBe(dedupeKey('Artist', 'Song'));
    expect(dedupeKey('Artist', 'Song (with Phoebe Bridgers)')).toBe(dedupeKey('Artist', 'Song'));
    expect(dedupeKey('Artist', 'Song - feat. Guest')).toBe(dedupeKey('Artist', 'Song'));
    expect(dedupeKey('Artist', 'Song featuring Guest')).toBe(dedupeKey('Artist', 'Song'));
    expect(dedupeKey('Artist', 'Song (Deluxe Edition) feat. Guest')).toBe(dedupeKey('Artist', 'Song'));
  });

  it('avoids false positives on non-feature titles', () => {
    expect(dedupeKey('Band', '6 ft Under')).not.toBe(dedupeKey('Band', '6'));
    expect(dedupeKey('Band', 'A Feat of Strength')).not.toBe(dedupeKey('Band', 'A'));
    expect(dedupeKey('Band', 'Dance With Somebody')).not.toBe(dedupeKey('Band', 'Dance'));
  });

  it('shares releaseDedupeKeys across Deezer and MusicBrainz collaboration credits while separating live releases', () => {
    const deezerKeys = releaseDedupeKeys({
      artist: 'Paledusk',
      watched_artist: 'Paledusk',
      title: 'SATISFIED?? feat. Awich & Aske (Age Factory)',
      is_live: 0,
    });
    const mbKeys = releaseDedupeKeys({
      artist: 'Paledusk & Awich & Aske (Age Factory)',
      watched_artist: 'Paledusk',
      title: 'SATISFIED??',
      is_live: 0,
    });
    const liveKeys = releaseDedupeKeys({
      artist: 'Paledusk',
      watched_artist: 'Paledusk',
      title: 'SATISFIED??',
      is_live: 1,
    });
    expect(deezerKeys).toContain('paledusk::satisfied');
    expect(mbKeys).toContain('paledusk::satisfied');
    expect(liveKeys).toContain('paledusk::satisfied:live');
    expect(liveKeys).not.toContain('paledusk::satisfied');
  });

  it('prefers non-Cover-Art-Archive URLs when merging covers', () => {
    const caa = 'https://coverartarchive.org/release-group/abc-123/front-250';
    const deezer = 'https://cdn-images.dzcdn.net/images/cover/xyz/500x500-000000-80-0-0.jpg';
    const itunes = 'https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg';
    expect(isCoverArtArchiveUrl(caa)).toBe(true);
    expect(isCoverArtArchiveUrl(deezer)).toBe(false);
    expect(pickPreferredCover(caa, deezer)).toBe(deezer);
    expect(pickPreferredCover(deezer, caa)).toBe(deezer);
    expect(pickPreferredCover(itunes, deezer)).toBe(itunes);
    expect(pickPreferredCover(null, caa)).toBe(caa);
    expect(pickPreferredCover(caa, null)).toBe(caa);
  });

  it('sanitizes empty-hash Deezer cover URLs', () => {
    expect(sanitizeDeezerCover(null)).toBeNull();
    expect(sanitizeDeezerCover(undefined)).toBeNull();
    expect(sanitizeDeezerCover('')).toBeNull();
    expect(sanitizeDeezerCover('https://cdn-images.dzcdn.net/images/cover//500x500-000000-80-0-0.jpg')).toBeNull();
    expect(
      sanitizeDeezerCover('https://cdn-images.dzcdn.net/images/cover/3b0d5632a7bcbf27e029d93ad821f48d/500x500-000000-80-0-0.jpg'),
    ).toBe('https://cdn-images.dzcdn.net/images/cover/3b0d5632a7bcbf27e029d93ad821f48d/500x500-000000-80-0-0.jpg');
  });

  it('matches cover lookup results accurately and rejects mismatches', () => {
    const losingMyself = {
      artist: 'Showtek & Darren Styles',
      watched_artist: 'Darren Styles',
      title: 'Losing Myself',
    };
    expect(matchesCoverLookupResult(losingMyself, 'Showtek', 'Losing Myself - Single')).toBe(true);
    expect(matchesCoverLookupResult(losingMyself, 'Showtek & Darren Styles', 'Losing Myself')).toBe(true);
    expect(matchesCoverLookupResult(losingMyself, 'Other Artist', 'Losing Myself')).toBe(false);
    expect(matchesCoverLookupResult(losingMyself, 'Showtek', 'Different Song')).toBe(false);

    const concreteCasket = {
      artist: 'Ingested',
      watched_artist: 'Ingested',
      title: 'Concrete Casket',
    };
    expect(matchesCoverLookupResult(concreteCasket, 'Ingested', 'Concrete Casket - Single')).toBe(true);
    expect(matchesCoverLookupResult(concreteCasket, 'Unrelated Band', 'Concrete Casket - Single')).toBe(false);

    const babymetal = {
      artist: 'BABYMETAL',
      watched_artist: 'Polyphia',
      title: 'LEGEND - METAL FORTH',
    };
    expect(matchesCoverLookupResult(babymetal, 'BABYMETAL', 'BABYMETAL LEGEND - METAL FORTH')).toBe(true);
    expect(matchesCoverLookupResult(babymetal, 'BABYMETAL', 'METAL FORTH')).toBe(false);
  });

  it('deduplicates anniversary editions and emits canonical Deezer/Spotify album keys', () => {
    expect(dedupeKey('The Dillinger Escape Plan', 'Dissociation (10th Anniversary)')).toBe(
      dedupeKey('The Dillinger Escape Plan', 'Dissociation'),
    );
    const mbKeys = releaseDedupeKeys({
      id: '18c29ff8-b6bc-497e-a362-683978c2cdd2',
      artist: 'The Dillinger Escape Plan',
      watched_artist: 'The Dillinger Escape Plan',
      title: 'Dissociation',
      is_live: 0,
      links_json: JSON.stringify({
        spotify: 'https://open.spotify.com/album/7gXN452zh7M506xYNbvhMH',
        deezer: 'https://www.deezer.com/album/1151168511',
      }),
    });
    const dzKeys = releaseDedupeKeys({
      id: 'deezer:1151168511',
      artist: 'The Dillinger Escape Plan',
      watched_artist: 'The Dillinger Escape Plan',
      title: 'Dissociation (10th Anniversary)',
      is_live: 0,
      links_json: JSON.stringify({
        deezer: 'https://www.deezer.com/album/1151168511',
      }),
    });
    expect(mbKeys).toContain('deezer-album:1151168511');
    expect(mbKeys).toContain('spotify-album:7gXN452zh7M506xYNbvhMH');
    expect(dzKeys).toContain('deezer-album:1151168511');
    expect(dzKeys).toContain('the dillinger escape plan::dissociation');
  });
});

describe('YouTube video classification & exclusions', () => {
  it('parses ISO-8601 YouTube durations', () => {
    expect(parseYoutubeDuration('PT3M42S')).toBe(222);
    expect(parseYoutubeDuration('PT59S')).toBe(59);
    expect(parseYoutubeDuration('PT1H2M3S')).toBe(3723);
  });

  it('rejects Shorts, <60s clips, visualizers, lyric videos, and official audio', () => {
    expect(isExcludedVideo('Band - Song (Official Audio)', 210)).toBe(true);
    expect(isExcludedVideo('Band - Song (Official Visualizer)', 210)).toBe(true);
    expect(isExcludedVideo('Band - Song (Lyric Video)', 210)).toBe(true);
    expect(isExcludedVideo('Band - Teaser #shorts', 120)).toBe(true);
    expect(isExcludedVideo('Band - Official Music Video', 45)).toBe(true);
    expect(isExcludedVideo('Band - Song (Official Music Video)', 215, ['metal'])).toBe(false);
    expect(isExcludedVideo('Face Yourself - Ungrateful', 210, ['tiktok', 'shorts'])).toBe(false);
    expect(isExcludedVideo('Short clip', 45, ['shorts'])).toBe(true);
    expect(isExcludedVideo('PEELINGFLESH - Find Around Fuck Out (Official Stream)', 200)).toBe(true);
    expect(isExcludedVideo('Electric Callboy - STILL WAITING (TANZNEID Track By Track)', 200)).toBe(true);
  });

  it('requires mapped artist name in title for label channels', () => {
    const labelSource = { kind: 'label', artistNames: [] };
    const tracked = ['Electric Callboy', 'Spiritbox', 'Knocked Loose', 'Face Yourself', 'Death', 'Ghost'];
    expect(
      classifyVideo('Spiritbox - Jaded (Official Music Video)', labelSource, tracked).status,
    ).toBe('auto');
    expect(
      classifyVideo('Knocked Loose "Blinding Faith" (Official Music Video)', labelSource, tracked),
    ).toMatchObject({ status: 'auto', matched: ['Knocked Loose'] });
    expect(
      classifyVideo('FACE YOURSELF - Ungrateful (Official Music Video)', labelSource, tracked),
    ).toMatchObject({ status: 'auto', matched: ['Face Yourself'] });
    expect(
      classifyVideo('Some Band - Death of Me (Official Music Video)', labelSource, tracked).status,
    ).toBe('ignore');
    expect(
      classifyVideo('Death - Spirit Crusher (Official Music Video)', labelSource, tracked),
    ).toMatchObject({ status: 'auto', matched: ['Death'] });
    expect(
      classifyVideo('Other Band - Track (feat. Ghost) (Official Music Video)', labelSource, tracked),
    ).toMatchObject({ status: 'auto', matched: ['Ghost'] });
    expect(
      classifyVideo('Unknown Band - Random (Official Music Video)', labelSource, tracked).status,
    ).toBe('ignore');
    expect(
      classifyVideo('Knocked Loose "Hive Mind" (ft. Denzel Curry) [Live]', labelSource, tracked),
    ).toMatchObject({ status: 'auto', matched: ['Knocked Loose'] });
    expect(
      classifyVideo('Commoner "Sparks"', labelSource, ['Commoner']).status,
    ).toBe('ignore');
    expect(
      classifyVideo('愛探眼影(Aisagasu Eye Shadow)「ex;curse velvet」(blackboard version)', labelSource, [
        '愛探眼影',
        'Aisagasu Eye Shadow',
      ]).status,
    ).toBe('auto');
  });

  it('matches clean Artist - Song titles on mapped artist channels without matching tour clips', () => {
    expect(
      classifyVideo('Face Yourself - Ungrateful', { kind: 'artist', artistNames: ['Face Yourself'] }, ['Face Yourself']),
    ).toMatchObject({ status: 'auto', matched: ['Face Yourself'] });
    expect(
      classifyVideo("Knocked Loose's Louisville.", { kind: 'artist', artistNames: ['Knocked Loose'] }, ['Knocked Loose']).status,
    ).toBe('ignore');
    expect(
      classifyVideo('Wherever We May Roam - Tour Diary Episode 4', { kind: 'artist', artistNames: ['Knocked Loose'] }, ['Knocked Loose']).status,
    ).toBe('ignore');
    expect(
      classifyVideo('花冷え。- 抹茶日和 Studio Live', { kind: 'artist', artistNames: ['HANABIE.', '花冷え。'] }, ['HANABIE.']).status,
    ).toBe('auto');
    expect(
      classifyVideo('花冷え。- 抹茶日和 (Music Video)', { kind: 'artist', artistNames: ['HANABIE.'] }, ['HANABIE.']).status,
    ).toBe('auto');
    expect(
      classifyVideo('花冷え。- 抹茶日和 (Music Video)', { kind: 'label', artistNames: [] }, ['HANABIE.', '花冷え。']).status,
    ).toBe('auto');
    expect(
      classifyVideo('花冷え。- 抹茶日和 Studio Live', { kind: 'label', artistNames: [] }, ['HANABIE.', '花冷え。']).status,
    ).toBe('auto');
  });

  it('handles dotted acronyms like A.D. -> AD', () => {
    expect(titleMentionsArtist('Suffocation - Dim Veil AD (Official Video)', 'A.D.')).toBe(true);
    expect(titleMentionsArtist('愛探眼影(Aisagasu Eye Shadow)「ex;curse velvet」', '愛探眼影')).toBe(true);
    expect(titleMentionsArtist('【花冷え。】お先に失礼します。(Official Music Video)', '花冷え。')).toBe(true);
    expect(titleMentionsArtist('Motorhead - Live at Wacken', 'Motörhead')).toBe(true);
  });

  it('matches all 16 real-world Jamie video examples automatically without review spam', () => {
    const cases: Array<{ title: string; artist: string; want: 'auto' | 'ignore' }> = [
      { title: "VARIALS - 'WHERE THE LIGHT LEAVES' LIVE IN BRISBANE AUSTRALIA 4.24.2026", artist: 'Varials', want: 'auto' },
      { title: 'Metallica: Fuel (Live at Sphere, Las Vegas, NV - October 24, 2026)', artist: 'Metallica', want: 'auto' },
      { title: 'NINE INCH NAILS WINTER 2026 COLLECTION AVAILABLE NOW • NIN.COM', artist: 'Nine Inch Nails', want: 'ignore' },
      { title: 'Electric Callboy - RATATATA live in BERLIN - TANZNEID WORLD TOUR', artist: 'Electric Callboy', want: 'auto' },
      { title: 'Revocation - 20 Years Of Torment (Tour Documentary)', artist: 'Revocation', want: 'ignore' },
      { title: 'Rammstein - Live In Mexico City (Christmas Teaser #2)', artist: 'Rammstein', want: 'ignore' },
      { title: 'track 7, S∈GA. new album out now. #northlane #anemoia #metalcore #newmusic', artist: 'Northlane', want: 'ignore' },
      { title: 'THE WORD ALIVE REQUIRES YOUR ATTENTION #thewordalive #newmusic #metalcore #screamo', artist: 'The Word Alive', want: 'ignore' },
      { title: 'ARCH ENEMY LIVE IN LATIN AMERICA 2027', artist: 'Arch Enemy', want: 'auto' },
      { title: 'FROZEN SOUL X MACHINE HEAD LIVE', artist: 'Machine Head', want: 'ignore' },
      { title: 'Dark Matter Video Compilation', artist: 'Pearl Jam', want: 'ignore' },
      { title: 'EXCESS IN AVARICE. VIDEO OUT WEDNESDAY.', artist: 'Body Prison', want: 'ignore' },
      { title: '#fyp princesa 👸👠 #corridos #mugshot #rapmexicano #regionalmx #musica', artist: 'Mugshot', want: 'ignore' },
      { title: 'WATCH US PLAY "STORMTROOPERS" AT WACKEN 2026! 🤘 Video available on our channel.', artist: 'Sabaton', want: 'ignore' },
      { title: 'track 9, start again. new album out now. #northlane #anemoia #newmusic #metalcore', artist: 'Northlane', want: 'ignore' },
      { title: 'Lost Lands 2026 Live Sets Vol. 2 Out Now On Apple Music | #lostlands #djsets #excision', artist: 'Excision', want: 'ignore' },
      { title: 'Parkway Drive - "Prey (Live at the Sydney Opera House)" (Full Album Stream)', artist: 'Parkway Drive', want: 'ignore' },
    ];

    for (const c of cases) {
      const res = classifyVideo(c.title, { kind: 'artist', artistNames: [c.artist] }, [c.artist]);
      expect(res.status, `Failed on: ${c.title}`).toBe(c.want);
    }
  });
});

describe('ListenBrainz artist filtering', () => {
  it('filters by listen threshold, MBID presence, and blacklist', () => {
    const stats = [
      { artist_name: 'Spiritbox', artist_mbid: 'mbid-1', listen_count: 120 },
      { artist_name: 'One-Off Band', artist_mbid: 'mbid-2', listen_count: 5 },
      { artist_name: 'Blocked Band', artist_mbid: 'mbid-3', listen_count: 80 },
      { artist_name: 'Unmapped Artist', artist_mbid: null, listen_count: 50 },
    ];
    const eligible = filterEligibleListenBrainzArtists(
      stats,
      20,
      new Set(['blocked band']),
      new Set(),
    );
    expect(eligible.map((a) => a.artist_name)).toEqual(['Spiritbox']);
  });
});

describe('Password hashing & verification', () => {
  it('verifies a hashed password and rejects wrong passwords', async () => {
    const hash = await hashPassword('MetalCore!2026');
    expect(await verifyPassword('MetalCore!2026', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });
});

describe('NZ Concerts parsing & artist matching', () => {
  it('extracts JSON-LD MusicEvent listings and matches headliners + support acts', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {
            "@type": "MusicEvent",
            "name": "Alpha Wolf NZ Tour",
            "startDate": "2027-02-14T19:30:00+13:00",
            "location": {
              "@type": "Place",
              "name": "Powerstation",
              "address": { "addressLocality": "Auckland" }
            },
            "performer": [{ "name": "Alpha Wolf" }, { "name": "Varials" }],
            "offers": { "url": "https://www.undertheradar.co.nz/ticket/12345" }
          }
        </script>
      </head></html>`;
    const events = extractJsonLdEvents(html, 'undertheradar', 'Auckland Venue', 'Auckland', 'https://www.undertheradar.co.nz');
    expect(events).toHaveLength(1);
    expect(events[0].venue).toBe('Powerstation');
    expect(events[0].region).toBe('North Island');
    expect(inferNzRegion('Christchurch')).toBe('South Island / Other');

    const matched = matchTrackedArtistsForConcert(
      events[0],
      [
        { name: 'Alpha Wolf', mbid: '1' },
        { name: 'Varials', mbid: '2' },
        { name: 'Metallica', mbid: '3' },
      ],
      new Set(),
    );
    expect(matched).toEqual(['Alpha Wolf', 'Varials']);
  });

  it('filters out sports fixtures, markets, and non-music stadium events', () => {
    expect(isNonConcertEvent('BNZ Breakers v Brisbane Bullets', 'sparkarena')).toBe(true);
    expect(isNonConcertEvent('Auckland FC vs Sydney FC 2026/27 Season', 'aucklandstadiums')).toBe(true);
    expect(isNonConcertEvent('Blues v Hurricanes', 'edenpark')).toBe(true);
    expect(isNonConcertEvent('WWE Live', 'sparkarena')).toBe(true);
    expect(isNonConcertEvent("Bluey's Big Play", 'sparkarena')).toBe(true);
    expect(isNonConcertEvent('Guns N’ Roses', 'edenpark')).toBe(false);
    expect(isNonConcertEvent('System Of A Down', 'skystadium')).toBe(false);
    expect(isNonConcertEvent('Disturbed The Sickness & The Greatest Hits', 'sparkarena')).toBe(false);
  });

  it('parses Meow Nui Muzeek payloads and matches Paleface Swiss in Wellington', () => {
    const payload = {
      success: 1,
      results: [
        {
          title: 'Paleface Swiss',
          date: '2027-02-12 00:00:00',
          location: 'Meow Nui',
          address_city: 'Wellington',
          link: 'paleface-swiss-ubqix9ls',
          flyer: 'https://muzeek-prod.nyc3.cdn.digitaloceanspaces.com/graphics/flyers/flyer_1388036.jpg',
          event_ticket_urls: [{ url: 'https://premier.ticketek.co.nz/shows/show.aspx?sh=PALEFACE27' }],
        },
      ],
    };
    const events = parseMuzeekEvents(payload, 'Meow Nui', 'Wellington', 'meownui', 'https://www.meownui.com/');
    expect(events).toHaveLength(1);
    expect(events[0].event_date).toBe('2027-02-12');
    expect(events[0].venue).toBe('Meow Nui');
    expect(events[0].city).toBe('Wellington');
    expect(events[0].region).toBe('North Island');
    expect(events[0].ticket_url).toBe('https://premier.ticketek.co.nz/shows/show.aspx?sh=PALEFACE27');
    expect(
      matchTrackedArtistsForConcert(events[0], [{ name: 'Paleface Swiss', mbid: '1' }], new Set()),
    ).toEqual(['Paleface Swiss']);
  });

  it('parses Totara Street cards using visible date text instead of broken datetime=2027-00-02', () => {
    const html = `
      <div class="inner">
        <a itemprop="url" href="https://totarastreet.co.nz/events/2027/january/daily-j" class="item-image-wrap">
          <figure class="item-image">
            <img src="/media/3968/daily-j.jpg" alt="Daily J" />
          </figure>
        </a>
        <div class="item-content">
          <time itemprop="datePublished" datetime="2027-00-02">
            <span class="date">02 Jan 2027</span>
          </time>
        </div>
      </div>`;
    const events = parseTotaraStreetHtml(html);
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Daily J');
    expect(events[0].event_date).toBe('2027-01-02');
    expect(events[0].venue).toBe('Totara Street');
    expect(events[0].city).toBe('Mount Maunganui');
    expect(events[0].image_url).toBe('https://totarastreet.co.nz/media/3968/daily-j.jpg');
  });

  it('parses Dunedin Venues escaped RSC payload and filters out sports categories', () => {
    const rsc =
      'prefix\\"events\\":[{\\"title\\":\\"Blackcaps v Sri Lanka\\",\\"category\\":\\"cricket\\",\\"location\\":\\"university-of-otago-oval\\",\\"eventDates\\":[{\\"date\\":\\"2027-01-22\\"}],\\"slug\\":\\"/events/blackcaps\\"},{\\"title\\":\\"Lorde Live\\",\\"category\\":\\"concert\\",\\"location\\":\\"forsyth-barr-stadium\\",\\"eventDates\\":[{\\"date\\":\\"2027-03-10\\"}],\\"slug\\":\\"/events/lorde-live\\",\\"ticketLink\\":{\\"href\\":\\"#\\"}}]suffix';
    const events = parseDunedinVenuesHtml(rsc);
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Lorde Live');
    expect(events[0].event_date).toBe('2027-03-10');
    expect(events[0].venue).toBe('Forsyth Barr Stadium');
    expect(events[0].city).toBe('Dunedin');
    expect(events[0].region).toBe('South Island / Other');
    expect(events[0].ticket_url).toBe('https://dunedinvenues.co.nz/events/lorde-live');
  });

  it('parses Live Nation NZ venue cards for The Tuning Fork', () => {
    const html = `
      <a href="/all-events/the-male-gayz-tickets-ae1711137">
        <img src="https://dynamicmedia.livenationinternational.com/n/v/m/sample.jpg" />
        <p class="MuiTypography-header5">The Male Gayz</p>
        <small class="MuiTypography-smallParagraph">Fri 15 Jan 2027</small>
      </a>`;
    const events = parseLiveNationVenueHtml(
      html,
      'tuningfork',
      'The Tuning Fork',
      'Auckland',
      'https://www.tuningfork.co.nz',
    );
    expect(events).toHaveLength(1);
    expect(events[0].source).toBe('tuningfork');
    expect(events[0].venue).toBe('The Tuning Fork');
    expect(events[0].event_date).toBe('2027-01-15');
    expect(events[0].ticket_url).toBe('https://www.tuningfork.co.nz/all-events/the-male-gayz-tickets-ae1711137');
  });

  it('parses Eventfinda Whammy Bar cards and shares dedupe ID with UTR', () => {
    const html = `
      <div class="card h-event vevent h-card">
        <div class="card-body">
          <h2 class="card-title"><a href="/2027/bloodbath-swe-nervochaos-bra-auckland/auckland/newton">BLOODBATH (SWE) + NERVOCHAOS (BRA) - Auckland</a></h2>
          <span class="value-title" title="2027-03-11T19:30:00+13:00"></span>
          <a class="location" href="/venue/auckland-whammy">Whammy Bar / Double Whammy / Public Bar</a>
          <span class="category">Metal &amp; Punk</span>
          <img data-src="https://cdn.eventfinda.co.nz/uploads/events/transformed/2254869-958274-34.jpg" />
        </div>
      </div>`;
    const events = parseEventfindaHtml(html, 'Auckland');
    expect(events).toHaveLength(1);
    expect(events[0].source).toBe('eventfinda');
    expect(events[0].title).toBe('BLOODBATH (SWE) + NERVOCHAOS (BRA) - Auckland');
    expect(events[0].venue).toBe('Whammy Bar / Double Whammy / Public Bar');
    expect(events[0].city).toBe('Auckland');
    expect(events[0].event_date).toBe('2027-03-11');
    expect(events[0].event_time).toBe('19:30');
    expect(events[0].ticket_url).toBe('https://www.eventfinda.co.nz/2027/bloodbath-swe-nervochaos-bra-auckland/auckland/newton');
    expect(events[0].id).toBe(
      concertDedupeId('2027-03-11', 'Whammy Bar', 'Bloodbath (SWE) And Nervo Chaos (BRA) - Auckland'),
    );
  });

  it('deduplicates multi-day/tier festivals into one canonical ID and keeps sideshows separate', () => {
    expect(getFestivalDedupeId('Rhythm and Vines 2027 - 3 Day Pass', '2026-12-29', 'Gisborne')).toBe(
      'festival:2027:gisborne:rhythm-and-vines',
    );
    expect(getFestivalDedupeId('Rhythm & Vines 2027 - VIP', '2026-12-30', 'Gisborne')).toBe(
      'festival:2027:gisborne:rhythm-and-vines',
    );
    expect(getFestivalDedupeId('Rhythm and Vines - Day 3', '2027-01-01', 'Gisborne')).toBe(
      'festival:2027:gisborne:rhythm-and-vines',
    );
    expect(getFestivalDedupeId('Laneway Festival Auckland 2027', '2027-02-08', 'Auckland')).toBe(
      getFestivalDedupeId('Laneway Festival 2027 - GA', '2027-02-08', 'Auckland'),
    );
    expect(getFestivalDedupeId('Laneway Festival Sideshow: Fontaines D.C.', '2027-02-09', 'Auckland')).toBeNull();
    expect(getFestivalDedupeId('Northern Bass Official Afterparty', '2027-01-01', 'Mangawhai')).toBeNull();
    expect(getFestivalDedupeId('BLOODBATH (SWE) + NERVOCHAOS (BRA) - Auckland', '2027-03-11', 'Auckland')).toBeNull();
    expect(isNonConcertEvent('Rhythm and Vines - Camping Pass', 'eventfinda')).toBe(true);
    expect(isNonConcertEvent('Northern Bass Shuttle Bus Pass', 'moshtix')).toBe(true);
  });

  it('merges same-date normal gigs sharing any matched artist regardless of alphabetical order', () => {
    const headlinerOnly = {
      id: concertDedupeId('2027-04-10', 'Powerstation', 'Headliner - Auckland'),
      title: 'Headliner - Auckland',
      lineup_text: 'Headliner - Auckland',
      venue: 'Powerstation',
      city: 'Auckland',
      region: 'North Island',
      event_date: '2027-04-10',
      event_time: '20:00',
      ticket_url: 'https://www.powerstation.net.nz/shows/headliner',
      source: 'powerstation' as const,
      image_url: null,
      matchedArtists: ['Headliner'],
    };
    const withOpener = {
      id: concertDedupeId('2027-04-10', 'The Powerstation', 'Alpha Opener + Headliner'),
      title: 'Alpha Opener + Headliner',
      lineup_text: 'Alpha Opener + Headliner',
      venue: 'The Powerstation',
      city: 'Auckland',
      region: 'North Island',
      event_date: '2027-04-10',
      event_time: '19:30',
      ticket_url: 'https://www.eventfinda.co.nz/2027/alpha-opener-headliner',
      source: 'eventfinda' as const,
      image_url: 'https://cdn.example.com/poster.jpg',
      matchedArtists: ['Alpha Opener', 'Headliner'],
    };
    const unrelated = {
      id: concertDedupeId('2027-04-10', 'Whammy Bar', 'Other Band'),
      title: 'Other Band',
      lineup_text: 'Other Band',
      venue: 'Whammy Bar',
      city: 'Auckland',
      region: 'North Island',
      event_date: '2027-04-10',
      event_time: '21:00',
      ticket_url: 'https://www.undertheradar.co.nz/gig/other',
      source: 'undertheradar' as const,
      image_url: null,
      matchedArtists: ['Other Band'],
    };

    const mergedForward = [...dedupeAndMergeConcerts([headlinerOnly, withOpener, unrelated]).values()];
    expect(mergedForward).toHaveLength(2);
    expect(mergedForward[0].matchedArtists).toEqual(['Alpha Opener', 'Headliner']);
    expect(mergedForward[0].image_url).toBe('https://cdn.example.com/poster.jpg');

    const mergedReverse = [...dedupeAndMergeConcerts([withOpener, headlinerOnly, unrelated]).values()];
    expect(mergedReverse).toHaveLength(2);
    expect(mergedReverse[0].matchedArtists).toEqual(['Alpha Opener', 'Headliner']);
    expect(mergedReverse[0].title).toBe('Alpha Opener + Headliner');
    expect(mergedForward[0].title).toBe('Alpha Opener + Headliner');
    expect(preferRicherConcertTitle('System Of A Down', 'System Of A Down With Faith No More')).toBe(
      'System Of A Down With Faith No More',
    );
    expect(preferRicherConcertTitle('System Of A Down With Faith No More', 'System Of A Down')).toBe(
      'System Of A Down With Faith No More',
    );
  });

  it('preserves locked manual edits while letting unlocked fields enrich on sync', () => {
    const existing = {
      id: '2027-02-20:whammy-bar:cancer',
      title: 'Cancer Bats (CAN)',
      matched_artists_json: JSON.stringify(['Cancer Bats', 'Drop Off Point']),
      lineup_text: 'Cancer Bats, Drop Off Point, Chasing South',
      venue: 'Whammy Bar',
      city: 'Auckland',
      region: 'North Island',
      event_date: '2027-02-20',
      event_time: '19:30',
      ticket_url: 'https://www.undertheradar.co.nz/gig/cancer-bats',
      source: 'undertheradar',
      image_url: null,
      genre: 'Other',
      locked_fields_json: JSON.stringify(['title', 'venue', 'lineup_text', 'matched_artists']),
    };
    const incoming = {
      title: 'Cancer Bats NZ Tour (Scraped)',
      venue: 'Wrong Venue',
      city: 'Auckland',
      region: 'North Island',
      event_date: '2027-02-20',
      event_time: '20:00',
      ticket_url: 'https://www.undertheradar.co.nz/gig/cancer-bats',
      lineup_text: 'Cancer Bats',
      matchedArtists: ['Cancer Bats'],
      genre: 'Hardcore',
      image_url: 'https://cdn.example.com/poster.jpg',
    };
    const resolved = applyConcertFieldLocks(existing, incoming);
    expect(resolved.title).toBe('Cancer Bats (CAN)');
    expect(resolved.venue).toBe('Whammy Bar');
    expect(resolved.lineup_text).toBe('Cancer Bats, Drop Off Point, Chasing South');
    expect(resolved.matchedArtists).toEqual(['Cancer Bats', 'Drop Off Point']);
    // Unlocked fields still accept scraper enrichment
    expect(resolved.image_url).toBe('https://cdn.example.com/poster.jpg');
    expect(resolved.genre).toBe('Hardcore');
    expect(resolved.event_time).toBe('20:00');

    // Manual source concerts lock all fields even without explicit locked_fields_json
    const manualResolved = applyConcertFieldLocks(
      { ...existing, source: 'manual', locked_fields_json: '[]' },
      incoming,
    );
    expect(manualResolved.event_time).toBe('19:30');
    expect(manualResolved.image_url).toBeNull();
    expect(manualResolved.genre).toBe('Other');
  });

  it('parses official NZ festival lineup pages and matches tracked artists', () => {
    const lanewayHtml = `
      <div class="lineup_card"><h3 class="lineup_card_name heading-style-h4">Fontaines D.C.</h3></div>
      <div class="lineup_card"><h3 class="lineup_card_name heading-style-h4">Ninajirachi</h3></div>
      <div class="lineup_card"><h3 class="lineup_card_name heading-style-h4">Ninajirachi</h3></div>
    `;
    const lanewayNames = parseLanewayLineupHtml(lanewayHtml);
    expect(lanewayNames).toEqual(['Fontaines D.C.', 'Ninajirachi']);
    expect(
      matchTrackedArtistsForConcert(
        { title: 'Laneway Festival 2027', lineup_text: lanewayNames.join(', ') },
        [{ name: 'Ninajirachi', mbid: '1' }],
        new Set(),
      ),
    ).toEqual(['Ninajirachi']);

    const rvHtml = `
      <h3>Artists</h3>
      <div class="r-v-library--artist-tile_overlay"><h3 id="w1">JOHN SUMMIT</h3></div>
      <div class="r-v-library--artist-tile_overlay"><h3 id="w2">VINCE STAPLES</h3></div>
    `;
    expect(parseRhythmAndVinesLineupHtml(rvHtml)).toEqual(['JOHN SUMMIT', 'VINCE STAPLES']);

    const nbHtml = `
      <h2>Line-Up</h2>
      <h3>ANDY C + TONN PIPER</h3>
      <h3>CULTURE SHOCK</h3>
      <h4>Newsletter</h4>
    `;
    expect(parseNorthernBassLineupHtml(nbHtml)).toEqual(['ANDY C + TONN PIPER', 'CULTURE SHOCK']);
  });

  it('parses Squarespace JSON (Valhalla / Neck of the Woods), Studio, and Big Fan listings', () => {
    const sqsp = parseSquarespaceEventsJson(
      {
        upcoming: [
          {
            title: 'Shuriken + Marmablade',
            startDate: Date.parse('2027-02-19T07:00:00Z'),
            fullUrl: '/events-1/shuriken',
            assetUrl: 'https://images.squarespace-cdn.com/shuriken.jpg',
          },
        ],
      },
      'valhalla',
      'Valhalla',
      'Wellington',
      'https://www.valhallatavern.com',
    );
    expect(sqsp).toHaveLength(1);
    expect(sqsp[0].source).toBe('valhalla');
    expect(sqsp[0].event_date).toBe('2027-02-19');
    expect(sqsp[0].ticket_url).toBe('https://www.valhallatavern.com/events-1/shuriken');

    const studio = parseStudioVenueHtml(`
      <div class="tour upcoming"><table>
        <tr>
          <td class="tour-item tour-date"><div class="tour-month">Jan</div><div class="tour-day">23,</div><div class="tour-year">2027</div></td>
          <td class="tour-item tour-venue">The World of Drum &amp; Bass (NZ Tour 2027)</td>
          <td class="tour-item tour-url"><a href="https://example.com/tix?fbclid=abc123" class="button tour-button">Buy Tickets</a></td>
        </tr>
      </table></div>
    `);
    expect(studio).toHaveLength(1);
    expect(studio[0].event_date).toBe('2027-01-23');
    expect(studio[0].title).toBe('The World of Drum & Bass (NZ Tour 2027)');
    expect(studio[0].ticket_url).toBe('https://example.com/tix');

    const bigFan = parseBigFanHtml(`
      <div class="events-item w-dyn-item">
        <a href="https://www.eventfinda.co.nz/2027/blood-buffalo/auckland">
          <img src="https://cdn.example.com/bf.png" />
        </a>
        <a href="https://www.eventfinda.co.nz/2027/blood-buffalo/auckland" class="event-title">
          <div class="event__date">30 Jan</div>
          <div>Blood Buffalo Vinyl Release Party</div>
        </a>
      </div>
    `);
    expect(bigFan).toHaveLength(1);
    expect(bigFan[0].event_date).toBe('2027-01-30');
    expect(bigFan[0].title).toBe('Blood Buffalo Vinyl Release Party');
  });

  it('collapses "<Artist> | TSB Festival of Lights" slots into one card and decodes Latin entities', () => {
    const html = `
      <div class="card h-event vevent">
        <h2 class="card-title"><a href="/2027/finn/np">Finn McColl | TSB Festival of Lights</a></h2>
        <span class="value-title" title="2027-01-02T19:30:00+13:00"></span>
        <a class="location">Hatchery Lawn, Pukekura Park</a>
      </div>
      <div class="card h-event vevent">
        <h2 class="card-title"><a href="/2027/guey/np">G&uuml;ey | TSB Festival of Lights</a></h2>
        <span class="value-title" title="2027-01-07T20:40:00+13:00"></span>
        <a class="location">Hatchery Lawn, Pukekura Park</a>
      </div>
      <div class="card h-event vevent">
        <h2 class="card-title"><a href="/2027/rever/np">R&egrave;ver | TSB Festival of Lights</a></h2>
        <span class="value-title" title="2027-01-08T20:00:00+13:00"></span>
        <a class="location">Hatchery Lawn, Pukekura Park</a>
      </div>
      <div class="card h-event vevent">
        <h2 class="card-title"><a href="/2027/finn-dup/np">Finn McColl | TSB Festival Of Lights</a></h2>
        <span class="value-title" title="2027-01-02T20:00:00+13:00"></span>
        <a class="location">Festival Of Lights</a>
      </div>
    `;
    const parsed = parseEventfindaHtml(html, 'New Plymouth');
    expect(parsed[1].title).toBe('Güey | TSB Festival of Lights');
    expect(parsed[2].title).toBe('Rèver | TSB Festival of Lights');
    expect(extractFestivalInfo(parsed[0].title, parsed[0].event_date, parsed[0].city)).toEqual({
      id: 'festival:2027:new-plymouth:tsb-festival-of-lights',
      festivalTitle: 'TSB Festival of Lights',
      performer: 'Finn McColl',
      seasonYear: 2027,
      slug: 'tsb-festival-of-lights',
    });

    const merged = [
      ...dedupeAndMergeConcerts(parsed.map((c) => ({ ...c, matchedArtists: [] }))).values(),
    ];
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe('festival:2027:new-plymouth:tsb-festival-of-lights');
    expect(merged[0].title).toBe('TSB Festival of Lights');
    expect(merged[0].event_date).toBe('2027-01-02');
    expect(merged[0].lineup_text).toBe('Finn McColl, Güey, Rèver');
    expect(
      extractFestivalInfo('Revitalize Festival – Featuring Todd Rundgren And More', '2027-01-01', 'Southland'),
    ).toMatchObject({
      festivalTitle: 'Revitalize Festival',
      performer: 'Todd Rundgren',
    });
  });

  it('infers real Eventfinda city from venue and merges same-date festivals without collapsing touring dates', () => {
    const efHtml = `
      <div class="card h-event vevent">
        <h2 class="card-title"><a href="/2027/8th-wonder/rotorua">8th Wonder Festival</a></h2>
        <span class="value-title" title="2027-01-23T12:00:00+13:00"></span>
        <a class="location">Village Green Rotorua</a>
      </div>
    `;
    const efParsed = parseEventfindaHtml(efHtml, 'Tauranga');
    expect(efParsed[0].city).toBe('Rotorua');

    const merged = [
      ...dedupeAndMergeConcerts([
        { ...efParsed[0], city: 'Tauranga', matchedArtists: [] },
        { ...efParsed[0], city: 'Rotorua', source: 'undertheradar' as const, matchedArtists: [] },
        {
          id: 'laneway-akl',
          title: 'Laneway Festival 2027',
          lineup_text: 'Laneway Festival 2027',
          venue: 'Western Springs',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2027-02-21',
          event_time: null,
          ticket_url: 'https://www.lanewayfestival.com/auckland',
          source: 'undertheradar' as const,
          image_url: null,
          matchedArtists: ['Ninajirachi'],
        },
        {
          id: 'laneway-syd',
          title: 'Laneway Festival 2027',
          lineup_text: 'Laneway Festival 2027',
          venue: 'Centennial Park',
          city: 'Sydney',
          region: 'NSW',
          event_date: '2027-02-07',
          event_time: null,
          ticket_url: 'https://www.lanewayfestival.com/sydney',
          source: 'ticketmaster' as const,
          image_url: null,
          matchedArtists: ['Ninajirachi'],
        },
      ]).values(),
    ];
    expect(merged).toHaveLength(3);
  });

  it('parses Flicket GraphQL events including Touch Bass Tauranga 2027 lineup and filters bus-only listings', () => {
    const parsed = parseFlicketEventsPayload(
      {
        data: {
          events: {
            edges: [
              {
                node: {
                  id: '10bf0450-37ef-425f-91d7-86a87a1c782f',
                  title: 'Touch Bass - Tauranga',
                  startDate: '2027-03-28T01:30:00.000Z',
                  hasEventEnded: false,
                  artists: [
                    { name: 'Eptic' },
                    { name: 'HerShe' },
                    { name: 'NGHTMRE' },
                    { name: 'Hoax' },
                    { name: 'Casey Club' },
                    { name: 'Cesco' },
                    { name: 'Bou' },
                    { name: 'Wilkinson' },
                    { name: 'Taiki Nulight' },
                  ],
                  thumbnail: {
                    directory: 'events/10bf0450-37ef-425f-91d7-86a87a1c782f',
                    fileName: '0dc3f8f6-7dde-493a-8390-2c464dd3d7f6.webp',
                  },
                  venue: { name: 'Wharepai Domain Tauranga' },
                },
              },
              {
                node: {
                  id: 'ended-1',
                  title: 'Old Show',
                  startDate: '2026-01-01T00:00:00.000Z',
                  hasEventEnded: true,
                  venue: { name: 'Auckland Domain' },
                },
              },
            ],
          },
        },
      },
      'collectiveminds',
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].source).toBe('flicket');
    expect(parsed[0].city).toBe('Tauranga');
    expect(parsed[0].event_date).toBe('2027-03-28');
    expect(parsed[0].lineup_text).toBe(
      'Eptic, HerShe, NGHTMRE, Hoax, Casey Club, Cesco, Bou, Wilkinson, Taiki Nulight',
    );
    expect(parsed[0].ticket_url).toBe(
      'https://collectiveminds.flicket.co.nz/events/10bf0450-37ef-425f-91d7-86a87a1c782f',
    );
    expect(extractFestivalInfo(parsed[0].title, parsed[0].event_date, parsed[0].city)?.slug).toBe(
      'touch-bass',
    );
    expect(isNonConcertEvent('BUSES - NORTHERN BASS 15th ANNIVERSARY', 'flicket')).toBe(true);
  });

  it('does not concatenate title-only normal gig scrapes into lineup_text', () => {
    const base = {
      venue: 'Studio The Venue',
      city: 'Auckland',
      region: 'North Island',
      event_date: '2027-01-31',
      event_time: '20:00',
      ticket_url: 'https://example.com/thrown',
      image_url: null,
      matchedArtists: ['Thrown'],
    };
    const merged = [
      ...dedupeAndMergeConcerts([
        {
          ...base,
          id: 'thrown-1',
          source: 'undertheradar' as const,
          title: 'Thrown (USA) + 156/Silence (USA)',
          lineup_text: 'Thrown (USA) + 156/Silence (USA)',
        },
        {
          ...base,
          id: 'thrown-2',
          source: 'eventfinda' as const,
          title: 'Thrown New Zealand Tour With 156/silence',
          lineup_text: 'Thrown New Zealand Tour With 156/silence',
        },
        {
          ...base,
          id: 'thrown-3',
          source: 'studio' as const,
          title: 'THROWN & 156/SILENCE | NEW ZEALAND',
          lineup_text: 'THROWN & 156/SILENCE | NEW ZEALAND',
        },
      ]).values(),
    ];
    expect(merged).toHaveLength(1);
    expect(merged[0].lineup_text).toBe(merged[0].title);

    // Structured lineup still wins over title-only scrapes
    const withStructured = [
      ...dedupeAndMergeConcerts([
        {
          ...base,
          id: 'thrown-1',
          source: 'undertheradar' as const,
          title: 'Thrown (USA) + 156/Silence (USA)',
          lineup_text: 'Thrown (USA) + 156/Silence (USA)',
        },
        {
          ...base,
          id: 'thrown-4',
          source: 'flicket' as const,
          title: 'Thrown NZ',
          lineup_text: 'Thrown, 156/Silence',
        },
      ]).values(),
    ];
    expect(withStructured[0].lineup_text).toBe('Thrown, 156/Silence');
  });

  it('keeps structured Flicket Touch Bass lineup and dedupes same-date discovery gigs across venue variants', () => {
    const touchBass = [
      ...dedupeAndMergeConcerts([
        {
          id: 'tb-1',
          title: 'Touch Bass - Tauranga',
          lineup_text: 'Eptic, HerShe, NGHTMRE, Hoax, Casey Club, Cesco, Bou, Wilkinson, Taiki Nulight',
          venue: 'Wharepai Domain Tauranga',
          city: 'Tauranga',
          region: 'North Island',
          event_date: '2027-03-28',
          event_time: '14:30',
          ticket_url: 'https://collectiveminds.flicket.co.nz/events/1',
          source: 'flicket' as const,
          image_url: null,
          matchedArtists: [],
        },
      ]).values(),
    ];
    expect(touchBass).toHaveLength(1);
    expect(touchBass[0].lineup_text).toBe(
      'Eptic, HerShe, NGHTMRE, Hoax, Casey Club, Cesco, Bou, Wilkinson, Taiki Nulight',
    );
    expect(extractFestivalInfo('Touch Bass - Tauranga', '2027-03-28', 'Tauranga')?.performer).toBeNull();

    const discoveryMerged = [
      ...dedupeAndMergeConcerts([
        {
          id: 'hrd-1',
          title: 'HARDPHORIA: HRDNYE',
          lineup_text: 'HARDPHORIA: HRDNYE',
          venue: 'Whammy Bar / Double Whammy / Public Bar',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2026-12-31',
          event_time: '21:00',
          ticket_url: 'https://www.eventfinda.co.nz/hrd',
          source: 'eventfinda' as const,
          image_url: null,
          matchedArtists: [],
        },
        {
          id: 'hrd-2',
          title: 'Hardphoria: HRDNYE',
          lineup_text: 'Hardphoria: HRDNYE',
          venue: 'Double Whammy',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2026-12-31',
          event_time: '20:00',
          ticket_url: 'https://www.undertheradar.co.nz/hrd',
          source: 'undertheradar' as const,
          image_url: null,
          matchedArtists: [],
        },
        {
          id: 'gw-1',
          title: 'An Evening With Gillian Welch And David Rawlings | Auckland',
          lineup_text: 'An Evening With Gillian Welch And David Rawlings | Auckland',
          venue: 'The Civic Theatre',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2027-02-17',
          event_time: '20:00',
          ticket_url: 'https://www.undertheradar.co.nz/gw',
          source: 'undertheradar' as const,
          image_url: null,
          matchedArtists: [],
        },
        {
          id: 'gw-2',
          title: 'An Evening With Gillian Welch & David Rawlings',
          lineup_text: 'An Evening With Gillian Welch & David Rawlings',
          venue: 'The Civic',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2027-02-17',
          event_time: '20:00',
          ticket_url: 'https://www.eventfinda.co.nz/gw',
          source: 'eventfinda' as const,
          image_url: null,
          matchedArtists: [],
        },
      ]).values(),
    ];
    expect(discoveryMerged).toHaveLength(2);
  });

  it('falls back to Flicket Slate description JSON for ULTRA NEW ZEALAND 2027 lineup', () => {
    const desc = JSON.stringify([
      { type: 'heading-three', children: [{ text: 'ULTRA NEW ZEALAND 2027 - PHASE ONE LINEUP' }] },
      { type: 'paragraph', children: [{ text: 'A-Z', bold: true }] },
      { type: 'paragraph', children: [{ text: '999999999', bold: true }] },
      { type: 'paragraph', children: [{ text: 'AFROJACK B2B R3HAB: R3JACK', bold: true }] },
      { type: 'paragraph', children: [{ text: 'ALESSO', bold: true }] },
      { type: 'paragraph', children: [{ text: 'BRENNAN HEART B2B DARREN STYLES', bold: true }] },
      { type: 'paragraph', children: [{ text: 'DEADMAU5: RETRO5PECTIVE', bold: true }] },
      { type: 'paragraph', children: [{ text: 'DEBORAH DE LUCA', bold: true }] },
      { type: 'paragraph', children: [{ text: 'I HATE MODELS', bold: true }] },
      { type: 'paragraph', children: [{ text: 'SUB FOCUS', bold: true }] },
      { type: 'paragraph', children: [{ text: 'SUBTRONICS', bold: true }] },
      { type: 'paragraph', children: [{ text: '' }] },
      { type: 'paragraph', children: [{ text: 'PLUS PHASE TWO LINEUP DUE EARLY 2027' }] },
    ]);
    const parsed = parseFlicketEventsPayload(
      {
        data: {
          events: {
            edges: [
              {
                node: {
                  id: '101c4d32-c249-4b51-806f-9d257cdc573e',
                  title: 'ULTRA NEW ZEALAND 2027',
                  startDate: '2027-04-16T03:00:00.000Z',
                  hasEventEnded: false,
                  description: desc,
                  artists: [],
                  venue: { name: 'Wellington Waterfront Walk' },
                },
              },
            ],
          },
        },
      },
      'audiologytouring',
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].lineup_text).toBe(
      '999999999, AFROJACK B2B R3HAB: R3JACK, ALESSO, BRENNAN HEART B2B DARREN STYLES, DEADMAU5: RETRO5PECTIVE, DEBORAH DE LUCA, I HATE MODELS, SUB FOCUS, SUBTRONICS',
    );
  });

  it('strips parenthetical country tags so Cancer Bats (Canada) and (CAN) share one key', () => {
    expect(concertTitleKey('Cancer Bats (Canada)')).toBe('cancer-bats');
    expect(concertTitleKey('Cancer Bats (CAN)')).toBe('cancer-bats');
    const merged = [
      ...dedupeAndMergeConcerts([
        {
          id: 'cb-ef',
          title: 'Cancer Bats (Canada)',
          lineup_text: 'Cancer Bats (Canada)',
          venue: 'Whammy Public Bar',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2027-01-23',
          event_time: '20:00',
          ticket_url: 'https://www.eventfinda.co.nz/cb',
          source: 'eventfinda' as const,
          image_url: null,
          matchedArtists: [],
        },
        {
          id: 'cb-utr',
          title: 'Cancer Bats (CAN)',
          lineup_text: 'Cancer Bats (CAN)',
          venue: 'Whammy Bar',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2027-01-23',
          event_time: '20:00',
          ticket_url: 'https://www.undertheradar.co.nz/cb',
          source: 'undertheradar' as const,
          image_url: null,
          matchedArtists: [],
        },
      ]).values(),
    ];
    expect(merged).toHaveLength(1);
  });

  it('normalizes NZ suburbs, resolves multi-city Valhalla Squarespace posts, and dedupes Igorrr', () => {
    expect(normalizeNzCity('Avondale')).toBe('Auckland');
    expect(inferNzRegion('Avondale')).toBe('North Island');
    expect(normalizeNzCity('Newtown')).toBe('Wellington');
    expect(normalizeNzCity('Lyttelton')).toBe('Christchurch');
    expect(normalizeNzCity('Dunedin')).toBe('Dunedin');

    const sqsp = parseSquarespaceEventsJson(
      {
        upcoming: [
          {
            title: 'Igorrr - Auckland',
            startDate: Date.parse('2027-02-09T07:00:00Z'),
            fullUrl: '/events-1/igorrr-auckland',
            location: { addressTitle: 'The Hollywood Avondale', addressLine2: 'Auckland' },
          },
        ],
      },
      'valhalla',
      'Valhalla',
      'Wellington',
      'https://www.valhallatavern.com',
    );
    expect(sqsp).toHaveLength(1);
    expect(sqsp[0].city).toBe('Auckland');
    expect(sqsp[0].region).toBe('North Island');
    expect(sqsp[0].venue).toBe('The Hollywood Avondale');

    const sqspDefaultLoc = parseSquarespaceEventsJson(
      {
        upcoming: [
          {
            title: 'Igorrr - Auckland',
            startDate: Date.parse('2027-02-09T07:00:00Z'),
            fullUrl: '/events-1/igorrr-auckland',
            location: { addressTitle: 'Valhalla', addressLine2: 'Wellington' },
          },
        ],
      },
      'valhalla',
      'Valhalla',
      'Wellington',
      'https://www.valhallatavern.com',
    );
    expect(sqspDefaultLoc).toHaveLength(1);
    expect(sqspDefaultLoc[0].city).toBe('Auckland');
    expect(sqspDefaultLoc[0].region).toBe('North Island');
    expect(sqspDefaultLoc[0].venue).toBe('Auckland Venue');

    const sqspBodyImg = parseSquarespaceEventsJson(
      {
        upcoming: [
          {
            title: 'Broad Spectrum Music Presents: Wraz And Hypho',
            startDate: Date.parse('2027-01-16T07:00:00Z'),
            fullUrl: '/events/broad-spectrum-music-presents-wraz-and-hypho',
            assetUrl:
              'https://static1.squarespace.com/static/54a9ee73e4b0631d0c5588e5/54ab5fb8e4b005bf100bdafb/6ad559929960e944d61133b0/1792367053759/',
            body: '<img data-src="https://images.squarespace-cdn.com/content/v1/54a9ee73e4b0631d0c5588e5/81a5abb4-ec60-4783-905a-bf89bb1c9634/104956-261902.jpg" />',
          },
        ],
      },
      'neckofthewoods',
      'Neck of the Woods',
      'Auckland',
      'https://www.neckofthewoods.co.nz',
    );
    expect(sqspBodyImg).toHaveLength(1);
    expect(sqspBodyImg[0].image_url).toBe(
      'https://images.squarespace-cdn.com/content/v1/54a9ee73e4b0631d0c5588e5/81a5abb4-ec60-4783-905a-bf89bb1c9634/104956-261902.jpg',
    );

    expect(concertTitleKey('Igorrr Aotearoa 2027 | NEW VENUE')).toBe('igorrr');
    expect(concertTitleKey('VENUE CHANGE | Igorrr Aotearoa 2027')).toBe('igorrr');
    expect(concertTitleKey('Igorrr Aotearoa 2027')).toBe('igorrr');
    expect(concertTitleKey('Igorrr - Auckland')).toBe('igorrr');

    const merged = [
      ...dedupeAndMergeConcerts([
        {
          id: 'ig-moshtix',
          title: 'Igorrr Aotearoa 2027 | NEW VENUE',
          lineup_text: 'Igorrr Aotearoa 2027 | NEW VENUE',
          venue: 'The Hollywood Avondale',
          city: normalizeNzCity('Avondale'),
          region: inferNzRegion('Avondale'),
          event_date: '2027-02-09',
          event_time: '19:30',
          ticket_url: 'https://www.moshtix.co.nz/ig',
          source: 'moshtix' as const,
          image_url: null,
          matchedArtists: [],
        },
        {
          id: 'ig-utr',
          title: 'Igorrr Aotearoa 2027',
          lineup_text: 'Igorrr Aotearoa 2027',
          venue: 'The Tuning Fork',
          city: 'Auckland',
          region: 'North Island',
          event_date: '2027-02-09',
          event_time: '20:00',
          ticket_url: 'https://www.undertheradar.co.nz/ig',
          source: 'undertheradar' as const,
          image_url: null,
          matchedArtists: [],
        },
        {
          ...sqsp[0],
          matchedArtists: [],
        },
      ]).values(),
    ];
    expect(merged).toHaveLength(1);
    expect(merged[0].city).toBe('Auckland');
    expect(merged[0].region).toBe('North Island');
  });

  it('extracts Live Nation networksites images and Flicket og:image fallbacks', () => {
    const spark = parseLiveNationVenueHtml(
      `<a href="/all-events/-live--tickets-ae1245609">
        <img src="https://networksites.livenationinternational.com/networksites/fgtcnfr3/livestp-spark-1920x1080.jpg?format=webp&amp;width=16&amp;quality=75" />
        <p class="MuiTypography-header5">LIVE &amp; Stone Temple Pilots</p>
        <small class="MuiTypography-smallParagraph">27 Mar 2027</small>
      </a>`,
      'sparkarena',
      'Spark Arena',
      'Auckland',
      'https://www.sparkarena.co.nz',
    );
    expect(spark).toHaveLength(1);
    expect(spark[0].image_url).toBe(
      'https://networksites.livenationinternational.com/networksites/fgtcnfr3/livestp-spark-1920x1080.jpg?format=webp&width=480&quality=80',
    );

    expect(
      extractOgImage(
        `<meta property="og:image" content="https://storage.googleapis.com/flicket-uploads/events/e7b553c1-7c6c-433f-83e4-92716a007e01/5c2dd590-0d4d-469b-a8d7-997970f0e56c.webp"/>`,
      ),
    ).toBe(
      'https://storage.googleapis.com/flicket-uploads/events/e7b553c1-7c6c-433f-83e4-92716a007e01/5c2dd590-0d4d-469b-a8d7-997970f0e56c.webp',
    );
    expect(
      extractOgImage(
        `<meta content="https://storage.googleapis.com/flicket-uploads/events/abc/poster.webp?a=1&amp;b=2" property="og:image">`,
      ),
    ).toBe('https://storage.googleapis.com/flicket-uploads/events/abc/poster.webp?a=1&b=2');
    expect(extractOgImage('<html></html>')).toBeNull();
  });
});

describe('AU Concerts parsing, normalization & festival dedupe', () => {
  it('normalizes AU suburbs, state/postcode suffixes, and infers states across all 10 AU cities', () => {
    expect(normalizeAuCity('Fitzroy')).toBe('Melbourne');
    expect(normalizeAuCity('Fitzroy, VIC 3065')).toBe('Melbourne');
    expect(normalizeAuCity('St. Kilda')).toBe('Melbourne');
    expect(normalizeAuCity('Northcote')).toBe('Melbourne');
    expect(normalizeAuCity('Newtown')).toBe('Sydney');
    expect(normalizeAuCity('Enmore, NSW 2042')).toBe('Sydney');
    expect(normalizeAuCity('Marrickville, Australia')).toBe('Sydney');
    expect(normalizeAuCity('Fortitude Valley, QLD')).toBe('Brisbane');
    expect(normalizeAuCity('Fremantle')).toBe('Perth');
    expect(normalizeAuCity('Northbridge')).toBe('Perth');
    expect(normalizeAuCity('Hindmarsh')).toBe('Adelaide');
    expect(normalizeAuCity('Thebarton')).toBe('Adelaide');
    expect(normalizeAuCity('North Hobart')).toBe('Hobart');
    expect(normalizeAuCity('Braddon')).toBe('Canberra');
    expect(normalizeAuCity('Broadbeach')).toBe('Gold Coast');
    expect(normalizeAuCity('Wickham')).toBe('Newcastle');
    expect(normalizeAuCity('Parap')).toBe('Darwin');

    expect(inferAuState('Melbourne')).toBe('VIC');
    expect(inferAuState('Fitzroy')).toBe('VIC');
    expect(inferAuState('Sydney')).toBe('NSW');
    expect(inferAuState('Brisbane')).toBe('QLD');
    expect(inferAuState('Gold Coast')).toBe('QLD');
    expect(inferAuState('Perth')).toBe('WA');
    expect(inferAuState('Adelaide')).toBe('SA');
    expect(inferAuState('Hobart')).toBe('TAS');
    expect(inferAuState('Canberra')).toBe('ACT');
    expect(inferAuState('Newcastle')).toBe('NSW');
    expect(inferAuState('Darwin')).toBe('NT');
  });

  it('strips AU country and city tags in concertTitleKey', () => {
    expect(concertTitleKey('Knocked Loose (AUS) - Sydney')).toBe(
      concertTitleKey('Knocked Loose (Australia) - Melbourne'),
    );
    expect(concertTitleKey('Amyl and the Sniffers Australia Tour 2027')).toBe(
      concertTitleKey('Amyl and the Sniffers'),
    );
  });

  it('parses Moshtix AU, Eventfinda AU, Live Nation AU, and Oztix JSON-LD fixtures', () => {
    const moshtixHtml = `
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "MusicEvent",
        "name": "Speed - Only One Mode Tour",
        "startDate": "2027-03-14T19:30:00+11:00",
        "location": {
          "@type": "MusicVenue",
          "name": "The Tote",
          "address": {
            "addressLocality": "Collingwood, VIC 3066",
            "addressRegion": "VIC"
          }
        },
        "offers": { "url": "/v2/event/speed-melbourne/12345" }
      }
      </script>
    `;
    const moshtix = extractJsonLdEvents(
      moshtixHtml,
      'moshtix',
      'AU Venue',
      'Sydney',
      'https://www.moshtix.com.au',
      'AU',
    );
    expect(moshtix).toHaveLength(1);
    expect(moshtix[0]).toMatchObject({
      city: 'Melbourne',
      region: 'VIC',
      country: 'AU',
      ticket_url: 'https://www.moshtix.com.au/v2/event/speed-melbourne/12345',
    });

    const efHtml = `
      <div class="card h-event">
        <h2 class="card-title summary"><a href="/2027/turnstile/fortitude-valley">Turnstile Live</a></h2>
        <span class="value-title" title="2027-04-02T20:00:00"></span>
        <a class="location" href="/venue/the-tivoli">The Tivoli, Fortitude Valley</a>
        <img data-src="https://cdn.eventfinda.com.au/uploads/turnstile.jpg" />
      </div>
    `;
    const ef = parseEventfindaHtml(efHtml, 'Brisbane', 'AU');
    expect(ef).toHaveLength(1);
    expect(ef[0]).toMatchObject({
      city: 'Brisbane',
      region: 'QLD',
      country: 'AU',
      ticket_url: 'https://www.eventfinda.com.au/2027/turnstile/fortitude-valley',
    });

    const lnHtml = `
      <a href="/all-events/palais-test-show">
        <p class="MuiTypography-header5">Fontaines D.C.</p>
        <small class="MuiTypography-smallParagraph">Sat 20 Feb 2027</small>
        <img src="https://dynamicmedia.livenationinternational.com/abc/fontaines.jpg?width=200" />
      </a>
    `;
    const palais = parseLiveNationVenueHtml(
      lnHtml,
      'palaistheatre',
      'Palais Theatre',
      'Melbourne',
      'https://www.palaistheatre.com.au',
      'AU',
    );
    expect(palais).toHaveLength(1);
    expect(palais[0]).toMatchObject({
      venue: 'Palais Theatre',
      city: 'Melbourne',
      region: 'VIC',
      country: 'AU',
      image_url: 'https://dynamicmedia.livenationinternational.com/abc/fontaines.jpg?format=webp&width=480&quality=80',
    });

    const oztixHtml = `
      <script type="application/ld+json">
      {
        "@type": "MusicEvent",
        "name": "Chat Pile",
        "startDate": "2027-05-10T20:00:00+10:00",
        "location": {
          "@type": "MusicVenue",
          "name": "Crowbar Sydney",
          "address": { "addressLocality": "Leichhardt", "addressRegion": "NSW" }
        },
        "offers": { "url": "https://tickets.oztix.com.au/outlet/event/chat-pile" }
      }
      </script>
    `;
    const oztix = parseOztixHtml(oztixHtml, 'Sydney');
    expect(oztix).toHaveLength(1);
    expect(oztix[0]).toMatchObject({
      source: 'oztix',
      city: 'Sydney',
      region: 'NSW',
      country: 'AU',
    });
  });

  it('keeps multi-city AU touring festivals separate across dates while merging same-day duplicates', () => {
    const deduped = dedupeAndMergeConcerts([
      {
        id: 'fest-1',
        title: 'Laneway Festival Sydney 2027',
        lineup_text: 'Chappell Roan, Charli XCX',
        venue: 'Sydney Showground',
        city: 'Sydney',
        region: 'NSW',
        event_date: '2027-02-07',
        event_time: '12:00',
        ticket_url: 'https://lanewayfestival.com/sydney',
        source: 'moshtix',
        image_url: null,
        country: 'AU',
        matchedArtists: ['Chappell Roan'],
      },
      {
        id: 'fest-2',
        title: 'Laneway Festival 2027 - Sydney',
        lineup_text: 'Chappell Roan, Charli XCX, Clairo',
        venue: 'Olympic Park',
        city: 'Homebush',
        region: 'NSW',
        event_date: '2027-02-07',
        event_time: '12:00',
        ticket_url: 'https://www.eventfinda.com.au/laneway-sydney',
        source: 'eventfinda',
        image_url: 'https://example.com/laneway-syd.jpg',
        country: 'AU',
        matchedArtists: ['Clairo'],
      },
      {
        id: 'fest-3',
        title: 'Laneway Festival Melbourne 2027',
        lineup_text: 'Chappell Roan, Charli XCX',
        venue: 'Flemington Park',
        city: 'Melbourne',
        region: 'VIC',
        event_date: '2027-02-08',
        event_time: '12:00',
        ticket_url: 'https://lanewayfestival.com/melbourne',
        source: 'moshtix',
        image_url: null,
        country: 'AU',
        matchedArtists: ['Chappell Roan'],
      },
    ]);

    const items = [...deduped.values()];
    expect(items).toHaveLength(2);
    const sydney = items.find((i) => i.event_date === '2027-02-07');
    const melbourne = items.find((i) => i.event_date === '2027-02-08');
    expect(sydney).toBeDefined();
    expect(melbourne).toBeDefined();
    expect(sydney?.matchedArtists).toEqual(['Chappell Roan', 'Clairo']);
    expect(sydney?.image_url).toBe('https://example.com/laneway-syd.jpg');
    expect(melbourne?.city).toBe('Melbourne');
  });

  it('parses Destroy All Lines tour index and detail pages with AU suburb/state normalization', () => {
    const indexHtml = `
      <div role="listitem" class="w-dyn-item">
        <a href="/tours/thrown-2027" class="fullwidth-linkblock">
          <img src="https://cdn.prod.website-files.com/abc/thrown.jpg" class="tour-thumb"/>
          <h5 class="tour-header">Thrown</h5>
          <h5 fs-list-field="date" fs-list-fieldtype="date">27 January 2027</h5>
        </a>
      </div>
    `;
    const tours = parseDestroyAllLinesIndexHtml(indexHtml);
    expect(tours).toHaveLength(1);
    expect(tours[0]).toEqual({
      slug: '/tours/thrown-2027',
      url: 'https://www.destroyalllines.com/tours/thrown-2027',
      title: 'Thrown',
      startDate: '2027-01-27',
      imageUrl: 'https://cdn.prod.website-files.com/abc/thrown.jpg',
    });

    const tourHtml = `
      <div role="listitem" class="date-item w-dyn-item">
        <div class="date-header">Wednesday</div>
        <div class="date-header">3 February 2027</div>
        <div class="showname-block"><div class="show-name">Fremantle</div><div class="venue-block"><div class="show-name">Freo Social</div><div class="age">18+</div></div></div>
        <div class="support w-dyn-bind-empty w-richtext"></div>
        <div class="desktop-buttons"><a href="https://www.facebook.com/events/1">RSVP</a><a href="https://moshtix.com.au/v2/event/thrown-freo/123">TICKETS</a></div>
      </div>
      <div role="listitem" class="date-item w-dyn-item">
        <div class="date-header">Friday</div>
        <div class="date-header">5 February 2027</div>
        <div class="showname-block"><div class="show-name">Adelaide</div><div class="venue-block"><div class="show-name">Hindley Street Music Hall</div><div class="age">LIC AA</div></div></div>
        <div class="support w-richtext"><p>with VOLATILE WAYS<br/>VENUE UPGRADE - ALL TICKETS REMAIN VALID WITH NO ACTION REQUIRED</p></div>
        <div class="desktop-buttons"><a href="https://moshtix.com.au/v2/event/thrown-adelaide/456">TICKETS</a></div>
      </div>
      <div role="listitem" class="date-item w-dyn-item">
        <div class="date-header">Sunday</div>
        <div class="date-header">7 February 2027</div>
        <div class="showname-block"><div class="show-name">Auckland</div><div class="venue-block"><div class="show-name">The Tuning Fork</div><div class="age">18+</div></div></div>
        <div class="desktop-buttons"><a href="https://www.moshtix.co.nz/v2/event/thrown-akl/789">TICKETS</a></div>
      </div>
    `;

    const auShows = parseDestroyAllLinesTourHtml(tourHtml, tours[0], 'AU');
    expect(auShows).toHaveLength(2);
    expect(auShows[0]).toMatchObject({
      title: 'Thrown',
      venue: 'Freo Social',
      city: 'Perth',
      region: 'WA',
      event_date: '2027-02-03',
      ticket_url: 'https://moshtix.com.au/v2/event/thrown-freo/123',
      source: 'destroyalllines',
      country: 'AU',
    });
    expect(auShows[1]).toMatchObject({
      title: 'Thrown',
      venue: 'Hindley Street Music Hall',
      city: 'Adelaide',
      region: 'SA',
      event_date: '2027-02-05',
      ticket_url: 'https://moshtix.com.au/v2/event/thrown-adelaide/456',
      source: 'destroyalllines',
      country: 'AU',
    });
    expect(auShows[1].lineup_text).toContain('VOLATILE WAYS');
    expect(auShows[1].lineup_text).not.toMatch(/VENUE UPGRADE/i);
  });

  it('rejects holiday-event false positives for New Years Day and substring matches for Sworn In', () => {
    const tracked = [
      { name: 'New Years Day', mbid: 'nyd' },
      { name: 'Sworn In', mbid: 'sworn' },
    ];
    const blocked = new Set<string>();

    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'DUSKY (UK) – NEW YEARS DAY 2027 | GOLD COAST',
          lineup_text: 'DUSKY (UK) – NEW YEARS DAY 2027 | GOLD COAST',
        },
        tracked,
        blocked,
      ),
    ).toEqual([]);
    expect(
      matchTrackedArtistsForConcert(
        { title: 'New Years Day Races 2027', lineup_text: 'New Years Day Races 2027' },
        tracked,
        blocked,
      ),
    ).toEqual([]);
    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'New Years Day - Australian Tour 2027',
          lineup_text: 'New Years Day - Australian Tour 2027',
        },
        tracked,
        blocked,
      ),
    ).toEqual(['New Years Day']);
    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'In This Moment with New Years Day & Halestorm',
          lineup_text: 'In This Moment with New Years Day & Halestorm',
        },
        tracked,
        blocked,
      ),
    ).toEqual(['New Years Day']);

    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'ALL AGES GRINDHOUSE7000—with IN LIEU, NOISE MASSIVE & SWORN IN BLOOD',
          lineup_text: 'ALL AGES GRINDHOUSE7000—with IN LIEU, NOISE MASSIVE & SWORN IN BLOOD',
        },
        tracked,
        blocked,
      ),
    ).toEqual([]);
    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'ALL AGES GRINDHOUSE7000—with IN LIEU, SWORN IN & NOISE MASSIVE',
          lineup_text: 'ALL AGES GRINDHOUSE7000—with IN LIEU, SWORN IN & NOISE MASSIVE',
        },
        tracked,
        blocked,
      ),
    ).toEqual(['Sworn In']);
    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'Sworn In (USA) - Melbourne Tour 2027',
          lineup_text: 'Sworn In (USA) - Melbourne Tour 2027',
        },
        tracked,
        blocked,
      ),
    ).toEqual(['Sworn In']);

    const testamentTracked = [{ name: 'Testament', mbid: 'testament' }];
    expect(
      matchTrackedArtistsForConcert(
        { title: 'MOS Testament', lineup_text: 'MOS Testament' },
        testamentTracked,
        blocked,
      ),
    ).toEqual([]);
    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'Ministry of Sound: Testament 2027',
          lineup_text: 'Ministry of Sound: Testament 2027',
        },
        testamentTracked,
        blocked,
      ),
    ).toEqual([]);
    expect(
      matchTrackedArtistsForConcert(
        {
          title: 'Testament - Australian Tour 2027',
          lineup_text: 'Testament - Australian Tour 2027',
        },
        testamentTracked,
        blocked,
      ),
    ).toEqual(['Testament']);
    expect(
      matchTrackedArtistsForConcert(
        { title: 'Kreator & Testament', lineup_text: 'Kreator & Testament' },
        testamentTracked,
        blocked,
      ),
    ).toEqual(['Testament']);
  });

  it('does not classify Festival Hall or Festival Theatre venue names as music festivals', () => {
    expect(
      extractFestivalInfo(
        'Sleep Theory Australian Tour | Melbourne | VENUE UPGRADE - NOW AT FESTIVAL HALL',
        '2027-02-12',
        'Melbourne',
      ),
    ).toBeNull();
    expect(
      extractFestivalInfo(
        'Artist Live at Adelaide Festival Theatre',
        '2027-03-01',
        'Adelaide',
      ),
    ).toBeNull();
    expect(
      extractFestivalInfo('Laneway Festival Melbourne 2027', '2027-02-08', 'Melbourne'),
    ).not.toBeNull();
  });

  it('parses official Laneway AU page metadata and full lineup into a festival card', () => {
    const html = `
      <title>Melbourne Lineup | Laneway Festival 2027</title>
      <link rel="shortcut icon" href="https://cdn.prod.website-files.com/x/123_Favicon.png"/>
      <meta content="Every artist playing Laneway Festival Melbourne at Flemington Park on Fri 19 Feb 2027. Explore the full lineup and plan your day." name="description"/>
      <img src="https://cdn.prod.website-files.com/x/bg.avif" srcset="https://cdn.prod.website-files.com/x/bg-p-500.avif 500w, https://cdn.prod.website-files.com/x/bg-p-800.avif 800w"/>
      <h3 class="lineup_card_name">Fontaines D.C.</h3>
      <h3 class="lineup_card_name">The Hayley Williams Show</h3>
      <h3 class="lineup_card_name">Balu Brigada</h3>
    `;
    const card = parseLanewayOfficialPageHtml(
      html,
      'Melbourne',
      'https://www.lanewayfestival.com/melbourne/lineup',
      'AU',
    );
    expect(card).not.toBeNull();
    expect(card).toMatchObject({
      title: 'Laneway Festival Melbourne 2027',
      venue: 'Flemington Park',
      city: 'Melbourne',
      region: 'VIC',
      event_date: '2027-02-19',
      source: 'laneway',
      country: 'AU',
      image_url: 'https://cdn.prod.website-files.com/x/bg-p-500.avif',
      ticket_url: 'https://www.lanewayfestival.com/melbourne/lineup',
    });
    expect(card?.id).toContain('festival:');
    expect(card?.lineup_text).toBe('Fontaines D.C., The Hayley Williams Show, Balu Brigada');
    expect(
      matchTrackedArtistsForConcert(card!, [{ name: 'Fontaines D.C.', mbid: 'fd' }], new Set()),
    ).toEqual(['Fontaines D.C.']);
  });

  it('filters out non-music beer, gin, fashion, and film festivals', () => {
    expect(isNonConcertEvent('Newcastle Beer Fest 2027', 'moshtix')).toBe(true);
    expect(isNonConcertEvent('Canberra Beer & Cider Festival 2027', 'moshtix')).toBe(true);
    expect(isNonConcertEvent('PayPal Australian Fashion Festival', 'moshtix')).toBe(true);
    expect(isNonConcertEvent('Film Festival', 'moshtix')).toBe(true);
    expect(isNonConcertEvent('Top End Gin Festival 2027', 'moshtix')).toBe(true);
    expect(isNonConcertEvent('GABS Melbourne 2027 (Craft Beer Festival)', 'moshtix')).toBe(true);
    expect(isNonConcertEvent('Laneway Festival Melbourne 2027', 'laneway')).toBe(false);
  });

  it('parses Music Festivals Australia monthly JSON calendar items into AU festival cards', () => {
    const payload = [
      {
        title: 'Froth & Fury',
        fullUrl: '/events-calendar/froth-fury-3',
        assetUrl:
          'https://images.squarespace-cdn.com/content/v1/5d343ef249d3ee0001d14d15/1784588526551-L3CBLV9Y7O3X9AKU2JVI/IMG_5913.png',
        structuredContent: { startDate: 1801278000928 },
        location: { addressTitle: '', addressLine1: '', addressLine2: 'Adelaide, SA ' },
      },
      {
        title: 'Touch Bass',
        fullUrl: '/events-calendar/touch-bass-bne',
        assetUrl: 'https://images.squarespace-cdn.com/content/v1/abc/tb.jpg',
        structuredContent: { startDate: 1805414400000 },
        location: { addressTitle: '', addressLine1: '', addressLine2: 'Brisbane, QLD ' },
      },
    ];
    const items = parseMusicFestivalsAustraliaJson(payload);
    expect(items).toHaveLength(2);
    expect(items[0].id).toMatch(/^festival:/);
    expect(items[0]).toMatchObject({
      title: 'Froth & Fury',
      city: 'Adelaide',
      region: 'SA',
      source: 'musicfestivalsaustralia',
      country: 'AU',
      ticket_url: 'https://musicfestivalsaustralia.com/events-calendar/froth-fury-3',
      image_url:
        'https://images.squarespace-cdn.com/content/v1/5d343ef249d3ee0001d14d15/1784588526551-L3CBLV9Y7O3X9AKU2JVI/IMG_5913.png',
    });
    expect(items[1].id).toMatch(/^festival:/);
    expect(items[1]).toMatchObject({
      title: 'Touch Bass',
      city: 'Brisbane',
      region: 'QLD',
      source: 'musicfestivalsaustralia',
      country: 'AU',
    });
  });

  it('parses Untitled Group, The Tivoli, Forum Melbourne, and Century Venues (Enmore/Metro) HTML fixtures', () => {
    const refNow = new Date('2026-12-31T00:00:00Z');

    const untitledHtml = `
      <div role="listitem" class="upcoming_event reveal w-dyn-item">
        <a href="/events-tours/beyondthevalley2026" class="event_link">
          <img src="https://cdn.prod.website-files.com/abc/btv.webp" class="poster"/>
          <h4 class="event_title">Beyond The Valley 2026</h4>
          <h6 class="event_date">01 January 2027</h6>
          <div fs-list-field="genre" class="music_genre_text">Electronic</div>
        </a>
        <div fs-list-field="state" class="event_state">VIC</div>
      </div>
    `;
    const untitled = parseUntitledGroupHtml(untitledHtml);
    expect(untitled).toHaveLength(1);
    expect(untitled[0]).toMatchObject({
      title: 'Beyond The Valley 2026',
      city: 'Melbourne',
      region: 'VIC',
      event_date: '2027-01-01',
      source: 'untitledgroup',
      country: 'AU',
      ticket_url: 'https://www.untitledgroup.com.au/events-tours/beyondthevalley2026',
      image_url: 'https://cdn.prod.website-files.com/abc/btv.webp',
    });

    const tivoliHtml = `
      <div class="image-container image-medium">
        <a href="/events/vince-staples"><img data-src="https://d3dc11e73h50or.cloudfront.net/vs.jpg"/></a>
        <a href="/events/vince-staples" class="image-body">
          <span class="image-title">Vince</span>
          <span class="image-title">Staples</span>
          <span class="image-nationality">(USA)</span>
          <div class="image-byline">With And Beyond</div>
          <div class="image-subtitle">Tue 5 Jan 2027</div>
        </a>
      </div>
      <div class="image-container image-medium">
        <a href="/events/alestorm-27"><img data-src="https://d3dc11e73h50or.cloudfront.net/alestorm.jpg"/></a>
        <a href="/events/alestorm-27" class="image-body">
          <span class="image-title-wrapper align-items-start">
            <span class="image-title">Alestorm</span>
            <span class="image-nationality">(SCOTLAND)</span>
          </span>
          <div class="image-byline">With Gloryhammer</div>
          <div class="image-subtitle">Tue 25 May 2027</div>
        </a>
      </div>
    `;
    const tivoli = parseTivoliHtml(tivoliHtml);
    expect(tivoli).toHaveLength(2);
    expect(tivoli[0]).toMatchObject({
      title: 'Vince Staples (USA)',
      venue: 'The Tivoli',
      city: 'Brisbane',
      region: 'QLD',
      event_date: '2027-01-05',
      source: 'thetivoli',
      country: 'AU',
      ticket_url: 'https://thetivoli.com.au/events/vince-staples',
    });
    expect(tivoli[0].lineup_text).toContain('And Beyond');
    expect(tivoli[1]).toMatchObject({
      title: 'Alestorm (SCOTLAND)',
      venue: 'The Tivoli',
      city: 'Brisbane',
      region: 'QLD',
      event_date: '2027-05-25',
      source: 'thetivoli',
      country: 'AU',
    });
    expect(tivoli[1].lineup_text).toContain('Gloryhammer');

    const forumHtml = `
      <a href="https://forummelbourne.com.au/shows/oskar-med-k" title="oskar med k" class="show-item">
        <div class="image" style="background-image: url('https://admin.marrinergroup.com.au/uploads/om.jpg');"></div>
        <span class="month">Jan</span>
        <span class="date">2</span>
        <span class="title">oskar med k</span>
      </a>
    `;
    const forum = parseForumMelbourneHtml(forumHtml, refNow);
    expect(forum).toHaveLength(1);
    expect(forum[0]).toMatchObject({
      title: 'oskar med k',
      venue: 'Forum Melbourne',
      city: 'Melbourne',
      region: 'VIC',
      event_date: '2027-01-02',
      source: 'forummelbourne',
      country: 'AU',
    });

    const enmoreHtml = `
      <div class="evt-card child">
        <div class='span-a'>WED 6 JAN</div>
        <span class="image" style="background-image:url(https://centurywp.s3.amazonaws.com/vince.png);">
          <div class='span-b'>VINCE STAPLES (US)</div>
        </span>
        <span class="h1 uppercase text2">VINCE STAPLES (US)</span>
        <span class="description text2">Supported by And Beyond</span>
        <a class="button" href="https://premier.ticketek.com.au/shows/show.aspx?sh=VS27">Get Tickets</a>
      </div>
    `;
    const enmore = parseCenturyVenueHtml(
      enmoreHtml,
      'enmoretheatre',
      'Enmore Theatre',
      'Sydney',
      'https://www.enmoretheatre.com.au',
      refNow,
    );
    expect(enmore).toHaveLength(1);
    expect(enmore[0]).toMatchObject({
      title: 'VINCE STAPLES (US)',
      venue: 'Enmore Theatre',
      city: 'Sydney',
      region: 'NSW',
      event_date: '2027-01-06',
      source: 'enmoretheatre',
      country: 'AU',
      ticket_url: 'https://premier.ticketek.com.au/shows/show.aspx?sh=VS27',
    });
  });

  it('parses TMRW Music events and merges Ministry of Sound Testament with MFA MOS Testament', () => {
    const refNow = new Date('2026-12-31T00:00:00Z');
    const html = `
      <div class="card-box-b card-shadow">
        <a href="https://moshtix.com.au/v2/event/ministry-of-sound-testament-sydney/202103" target="_blank">
          <img data-src="https://tmrw.com.au/wp-content/uploads/2026/11/600x600-SYD-1.jpg" alt="Ministry of Sound Testament Sydney" class="img-b img-fluid lazyload">
        </a>
        <div class="card-header-b">
          <div class="card-title-b"><p class="title-2">Ministry of Sound Testament Sydney<br></p></div>
          <div class="pb-2"><span class="title-b">White Bay Power Station • Apr 2</span></div>
        </div>
      </div>
    `;
    const tmrw = parseTmrwEventsHtml(html, refNow);
    expect(tmrw).toHaveLength(1);
    expect(tmrw[0]).toMatchObject({
      title: 'Ministry of Sound Testament Sydney',
      venue: 'White Bay Power Station',
      city: 'Sydney',
      region: 'NSW',
      event_date: '2027-04-02',
      source: 'tmrw',
      country: 'AU',
      image_url: 'https://tmrw.com.au/wp-content/uploads/2026/11/600x600-SYD-1.jpg',
      ticket_url: 'https://moshtix.com.au/v2/event/ministry-of-sound-testament-sydney/202103',
    });

    const merged = dedupeAndMergeConcerts([
      {
        id: 'festival:2027:sydney:mos-testament',
        title: 'MOS Testament',
        lineup_text: 'MOS Testament',
        venue: 'Sydney Festival',
        city: 'Sydney',
        region: 'NSW',
        event_date: '2027-04-02',
        event_time: null,
        ticket_url: 'https://musicfestivalsaustralia.com/events-calendar/mos-testament',
        source: 'musicfestivalsaustralia',
        image_url: null,
        country: 'AU',
        matchedArtists: [],
      },
      { ...tmrw[0], matchedArtists: [] },
    ]);
    expect(merged.size).toBe(1);
    const [only] = [...merged.values()];
    expect(only.image_url).toBe('https://tmrw.com.au/wp-content/uploads/2026/11/600x600-SYD-1.jpg');
    expect(only.id).toBe('festival:2027:sydney:mos-testament');
  });

  it('parses Metro City Perth, Metropolis Touring, and Astor Theatre Perth HTML fixtures', () => {
    const refNow = new Date('2026-12-31T00:00:00Z');

    const metroHtml = `
      <div class="group/card flex flex-col">
        <a href="/events/alestorm-australia-new-zealand-tour-2027-05-18">
          <img src="/manus-storage/public/alestorm_aa47.webp" alt="Alestorm Australia &amp; New Zealand Tour" />
        </a>
      </div>
    `;
    const metro = parseMetroCityPerthHtml(metroHtml);
    expect(metro).toHaveLength(1);
    expect(metro[0]).toMatchObject({
      title: 'Alestorm Australia & New Zealand Tour',
      venue: 'Metro City',
      city: 'Perth',
      region: 'WA',
      event_date: '2027-05-18',
      source: 'metrocity',
      country: 'AU',
      ticket_url: 'https://metroconcertclub.com/events/alestorm-australia-new-zealand-tour-2027-05-18',
      image_url: 'https://metroconcertclub.com/manus-storage/public/alestorm_aa47.webp',
    });

    const metropolisHtml = `
      <div class="tour_card">
        <a href="https://metropolistouring.com/l7/" class="tour_card_inner">
          <div class="tour_title"><h3 class="h4">L7</h3></div>
        </a>
        <div class="shows">
          <div class="show" data-show>
            <div class="show__date"><span class="show__date__month">Mar</span><span class="show__date__day">19</span></div>
            <div class="show__info"><div class="show__city">Fremantle</div><div class="show__venue">Freo.Social</div></div>
            <div class="show__tickets_btn"><a href="https://moshtix.com.au/v2/event/l7/202663">Book Now</a></div>
          </div>
          <div class="show" data-show>
            <div class="show__date"><span class="show__date__month">Mar</span><span class="show__date__day">22</span></div>
            <div class="show__info"><div class="show__city">Auckland</div><div class="show__venue">Powerstation</div></div>
            <div class="show__tickets_btn"><a href="https://www.moshtix.co.nz/v2/event/l7/999">Book Now</a></div>
          </div>
        </div>
      </div>
    `;
    const mt = parseMetropolisTouringHtml(metropolisHtml, 'AU', refNow);
    expect(mt).toHaveLength(1);
    expect(mt[0]).toMatchObject({
      title: 'L7',
      venue: 'Freo.Social',
      city: 'Perth',
      region: 'WA',
      event_date: '2027-03-19',
      source: 'metropolistouring',
      country: 'AU',
      ticket_url: 'https://moshtix.com.au/v2/event/l7/202663',
    });

    const astorHtml = `
      <li>
        <a href="https://astortheatreperth.com/events/sample-rock-show/" class="thumb">
          <img src="https://astortheatreperth.com/wp-content/uploads/sample.jpg" alt="" />
        </a>
        <div class="desc">
          <h5><a href="https://astortheatreperth.com/events/sample-rock-show/">Sample Rock Show...</a></h5>
          <span>30 January 2027</span>
        </div>
      </li>
    `;
    const astor = parseAstorTheatreHtml(astorHtml);
    expect(astor).toHaveLength(1);
    expect(astor[0]).toMatchObject({
      title: 'Sample Rock Show',
      venue: 'Astor Theatre',
      city: 'Perth',
      region: 'WA',
      event_date: '2027-01-30',
      source: 'astortheatre',
      country: 'AU',
    });
  });

  it('validates central concerts JSON feed freshness and country matching', () => {
    const freshIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 72 * 3600000).toISOString();
    const valid = parseCentralConcertsFeed(
      {
        generatedAt: freshIso,
        country: 'AU',
        concerts: [
          {
            id: '2027-05-18:metro-city:alestorm',
            title: 'Alestorm',
            lineup_text: 'Alestorm · Gloryhammer',
            venue: 'Metro City',
            city: 'Perth',
            region: 'WA',
            event_date: '2027-05-18',
            event_time: null,
            ticket_url: 'https://metroconcertclub.com/events/alestorm-2027-05-18',
            source: 'metrocity',
            image_url: 'https://example.com/alestorm.webp',
          },
        ],
      },
      'AU',
    );
    expect(valid).toHaveLength(1);
    expect(valid?.[0]).toMatchObject({ title: 'Alestorm', country: 'AU', city: 'Perth' });

    expect(
      parseCentralConcertsFeed(
        { generatedAt: staleIso, country: 'AU', concerts: valid },
        'AU',
      ),
    ).toBeNull();
    expect(
      parseCentralConcertsFeed(
        { generatedAt: freshIso, country: 'NZ', concerts: valid },
        'AU',
      ),
    ).toBeNull();
    expect(
      parseCentralConcertsFeed({ generatedAt: freshIso, country: 'AU', concerts: [] }, 'AU'),
    ).toBeNull();
  });

  it('parses Soundworks Direct Atom feed and homepage posters for AU and NZ', () => {
    const homeHtml = `
      <a href="/blogs/news/alestorm-tour">
        <img src="//swdpresents.com/cdn/shop/files/Alestorm.png?v=123&amp;width=3200" alt="Alestorm" />
      </a>
      <a href="/blogs/news/freedom-of-fear-tour">
        <img src="//swdpresents.com/cdn/shop/files/FoF.jpg?v=456&amp;width=3200" alt="FoF" />
      </a>
    `;
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>ALESTORM with guests GLORYHAMMER, Australian &amp; New Zealand Tour May 18 - 29, 2027</title>
          <link rel="alternate" type="text/html" href="https://swdpresents.com/blogs/news/alestorm-tour"/>
          <content type="html"><![CDATA[
            <ul>
              <li>
                <h4><strong>21/05/2027 - Melbourne, The Forum</strong></h4>
                <p><strong>ALESTORM (UK)</strong> with Gloryhammer</p>
                <a href="https://premier.ticketek.com.au/shows/show.aspx?sh=ALESTO27">Buy Tickets</a>
              </li>
              <li>
                <h4><strong>29/05/2027 - Auckland, Powerstation</strong></h4>
                <p><strong>ALESTORM (UK)</strong> - *Gloryhammer not performing</p>
                <a href="https://aaaticketing.co.nz/event/alestorm">Buy Tickets</a>
              </li>
              <li>
                <h4><strong>07/09/2027 - perth, mAGNET HOUSE</strong></h4>
                <p><strong>ALESTORM (UK)</strong></p>
                <a href="https://tickets.393murray.com.au/event/123">Buy Tickets</a>
              </li>
            </ul>
          ]]></content>
        </entry>
        <entry>
          <title>FREEDOM OF FEAR 'Duskhymne' Australian Tour Feb - Apr, 2027</title>
          <link rel="alternate" type="text/html" href="https://swdpresents.com/blogs/news/freedom-of-fear-tour"/>
          <content type="html"><![CDATA[
            <p>27/2/27- Adelaide @ Lions Arts Factory (Lic/AA)</p>
          ]]></content>
        </entry>
      </feed>`;

    const au = parseSwdPresentsAtom(atomXml, homeHtml, 'AU');
    expect(au).toHaveLength(3);
    expect(au[0]).toMatchObject({
      event_date: '2027-05-21',
      city: 'Melbourne',
      region: 'VIC',
      venue: 'The Forum',
      source: 'swdpresents',
      country: 'AU',
      image_url: 'https://swdpresents.com/cdn/shop/files/Alestorm.png?v=123&width=800',
    });
    expect(au[0].lineup_text).toContain('GLORYHAMMER');
    expect(au[1]).toMatchObject({
      event_date: '2027-09-07',
      city: 'Perth',
      region: 'WA',
      venue: 'Magnet House',
      country: 'AU',
    });
    expect(au[2]).toMatchObject({
      event_date: '2027-02-27',
      city: 'Adelaide',
      region: 'SA',
      venue: 'Lions Arts Factory',
      source: 'swdpresents',
      country: 'AU',
      image_url: 'https://swdpresents.com/cdn/shop/files/FoF.jpg?v=456&width=800',
    });

    const nz = parseSwdPresentsAtom(atomXml, homeHtml, 'NZ');
    expect(nz).toHaveLength(1);
    expect(nz[0]).toMatchObject({
      title: 'ALESTORM',
      event_date: '2027-05-29',
      city: 'Auckland',
      venue: 'Powerstation',
      source: 'swdpresents',
      country: 'NZ',
    });
    expect(nz[0].lineup_text).not.toMatch(/gloryhammer/i);
  });

  it('parses Frontier Touring JSON-LD separating NZ from AU despite hardcoded addressCountry', () => {
    const html = `<script type="application/ld+json">${JSON.stringify([
      {
        '@type': 'MusicEvent',
        name: 'Bella Kay 2027',
        startDate: '2027-05-05',
        url: 'https://frontiertouringcom.coredna.site/bellakay',
        image: 'https://frontiertouringcom.coredna.site/poster.jpg',
        location: { name: 'Powerstation, Auckland', address: { addressCountry: 'Australia' } },
      },
      {
        '@type': 'MusicEvent',
        name: 'Bella Kay 2027',
        startDate: '2027-05-03',
        url: 'https://frontiertouringcom.coredna.site/bellakay',
        location: { name: 'Forum, Melbourne', address: { addressCountry: 'Australia' } },
      },
    ])}</script>`;

    const nz = parseFrontierTouringHtml(html, 'NZ');
    expect(nz).toHaveLength(1);
    expect(nz[0]).toMatchObject({
      title: 'Bella Kay',
      event_date: '2027-05-05',
      venue: 'Powerstation',
      city: 'Auckland',
      source: 'frontiertouring',
      country: 'NZ',
      ticket_url: 'https://www.frontiertouring.com/bellakay',
    });

    const au = parseFrontierTouringHtml(html, 'AU');
    expect(au).toHaveLength(1);
    expect(au[0]).toMatchObject({
      title: 'Bella Kay',
      event_date: '2027-05-03',
      venue: 'Forum',
      city: 'Melbourne',
      region: 'VIC',
      source: 'frontiertouring',
      country: 'AU',
    });
  });

  it('parses ThePhoenix.au index and microdata tour pages', () => {
    const idxHtml = `
      <a href="https://thephoenix.au/archive/">Archive</a>
      <a href="https://thephoenix.au/paleface-swiss-2027/">Paleface Swiss</a>
      <a href="https://thephoenix.au/the-damned-2026/">The Damned</a>
    `;
    expect(parsePhoenixIndexHtml(idxHtml)).toEqual([
      'https://thephoenix.au/paleface-swiss-2027/',
      'https://thephoenix.au/the-damned-2026/',
    ]);

    const tourHtml = `
      <title>Paleface Swiss 2027 - ThePhoenix.au</title>
      <meta itemprop="image" content="https://thephoenix.au/wp-content/uploads/2026/07/Bandpic.jpg">
      <span class="start-date" itemprop="startDate" content="2027-01-31T00:00:00-0700"></span>
      <span class="location">MELBOURNE</span>
      <span class="venue" itemprop="name">THE FORUM</span>
      <span itemprop="offers"><meta itemprop="url" content="https://premier.ticketek.com.au/shows/1"></span>
      <meta itemprop="image" content="https://thephoenix.au/wp-content/uploads/2026/07/Bandpic.jpg">
      <span class="start-date" itemprop="startDate" content="2027-02-05T00:00:00-0700"></span>
      <span class="location">AUCKLAND</span>
      <span class="venue" itemprop="name">POWERSTATION</span>
      <span itemprop="offers"><meta itemprop="url" content="https://ticketmaster.co.nz/event/2"></span>
    `;
    expect(parsePhoenixTourHtml(tourHtml, 'https://thephoenix.au/paleface-swiss-2027/', 'AU')).toEqual([
      expect.objectContaining({
        title: 'Paleface Swiss',
        event_date: '2027-01-31',
        city: 'Melbourne',
        region: 'VIC',
        venue: 'The Forum',
        source: 'thephoenix',
        country: 'AU',
        ticket_url: 'https://premier.ticketek.com.au/shows/1',
      }),
    ]);
    expect(parsePhoenixTourHtml(tourHtml, 'https://thephoenix.au/paleface-swiss-2027/', 'NZ')).toEqual([
      expect.objectContaining({
        title: 'Paleface Swiss',
        event_date: '2027-02-05',
        city: 'Auckland',
        venue: 'Powerstation',
        source: 'thephoenix',
        country: 'NZ',
        ticket_url: 'https://ticketmaster.co.nz/event/2',
      }),
    ]);
  });

  it('parses Your Mate Bookings index and tour pages skipping Facebook RSVP links', () => {
    const idxHtml = `
      <a href="https://yourmatebookings.com/tours/">All</a>
      <a href="https://yourmatebookings.com/tours/deicide/">Deicide</a>
    `;
    expect(parseYourMateIndexHtml(idxHtml)).toEqual(['https://yourmatebookings.com/tours/deicide/']);

    const tourHtml = `
      <title>DEICIDE (USA) Return to Australia in 2027 &#8211; YOURMATEBOOKINGS</title>
      <img src="https://yourmatebookings.com/wp-content/uploads/2026/10/deicide-poster.png" />
      <ul>
        <li>
          <h4><strong>30/01/2027 - Froth and Fury</strong></h4>
          <a href="https://www.facebook.com/events/123">RSVP</a>
          <a href="https://www.frothandfuryfest.com/">Buy Tickets</a>
        </li>
        <li>
          <h4><strong>31/01/2027 - Northcote Theatre, Northcote VIC</strong></h4>
          <a href="https://www.facebook.com/events/456">RSVP</a>
          <a href="https://moshtix.com.au/v2/event/deicide/200793">Buy Tickets</a>
        </li>
      </ul>
    `;
    const au = parseYourMateTourHtml(tourHtml, 'https://yourmatebookings.com/tours/deicide/', 'AU');
    expect(au).toHaveLength(2);
    expect(au[0]).toMatchObject({
      title: 'DEICIDE',
      event_date: '2027-01-30',
      city: 'Adelaide',
      region: 'SA',
      ticket_url: 'https://www.frothandfuryfest.com/',
      source: 'yourmate',
      image_url: 'https://yourmatebookings.com/wp-content/uploads/2026/10/deicide-poster.png',
    });
    expect(au[1]).toMatchObject({
      event_date: '2027-01-31',
      venue: 'Northcote Theatre',
      city: 'Melbourne',
      region: 'VIC',
      ticket_url: 'https://moshtix.com.au/v2/event/deicide/200793',
    });
  });

  it('collapses performer-prefixed legacy festival titles onto canonical festival IDs', () => {
    expect(
      extractFestivalInfo('The Blistered Fingers | TSB Festival of Lights', '2026-12-31', 'New Plymouth')?.id,
    ).toBe('festival:2027:new-plymouth:tsb-festival-of-lights');
    expect(
      extractFestivalInfo('Finn McColl | TSB Festival of Lights', '2027-01-02', 'New Plymouth')?.id,
    ).toBe('festival:2027:new-plymouth:tsb-festival-of-lights');
    expect(extractFestivalInfo('Laneway Festival 2027', '2027-02-21', 'Auckland')?.id).toBe(
      'festival:2027:auckland:laneway-festival',
    );
  });

  it('extracts clean MusicBrainz aliases while dropping search hints, short tags, and duplicates', () => {
    expect(
      extractCleanMbAliases('Sub Focus', [
        { name: 'Nicolaas Douwma', type: null, locale: null },
        { name: 'Nick Douwma', type: null, locale: null },
        { name: 'Nicolaas Douwe Douwma', type: 'Legal name', locale: 'en' },
        { name: 'Subfocus', type: 'Search hint', locale: null },
      ]),
    ).toEqual(['Nicolaas Douwma', 'Nick Douwma', 'Nicolaas Douwe Douwma']);

    expect(
      extractCleanMbAliases('Electric Callboy', [
        { name: 'Electric Callboy', type: 'Artist name', locale: null },
        { name: 'Eskimo Callboy', type: 'Artist name', locale: null },
        { name: 'EC', type: null, locale: null },
        { name: 'Электрик Коллбой', type: 'Artist name', locale: 'ru' },
      ]),
    ).toEqual(['Eskimo Callboy']);
  });

  it('recognizes Highlife/Matakanarama and creates official NZ NYE festival cards with multi-day end dates', () => {
    expect(extractFestivalInfo('Highlife NYE 2027', '2027-12-31', 'Auckland')?.id).toBe(
      'festival:2028:auckland:highlife-nye',
    );
    expect(extractFestivalInfo('Matakanarama 2027', '2027-12-30', 'Matakana')?.id).toBe(
      'festival:2028:matakana:matakanarama',
    );

    const aumSpec = OFFICIAL_NZ_FESTIVAL_SOURCES.find((s) => s.slugMatch === 'aum')!;
    const aumHtml = `
      <title>AUM Festival - NZ Music Festival</title>
      <meta property="og:image" content="https://www.aum.co.nz/wp-content/uploads/2026/05/Mobile-header.webp" />
    `;
    const aumOnDec31 = parseOfficialNzFestivalPageHtml(aumHtml, aumSpec, '2026-12-31');
    expect(aumOnDec31).toMatchObject({
      title: "Aum New Year's Eve Festival 2026",
      event_date: '2026-12-30',
      end_date: '2027-01-02',
      city: 'Auckland',
      source: 'officialfestival',
      country: 'NZ',
    });
    expect(parseOfficialNzFestivalPageHtml(aumHtml, aumSpec, '2027-01-05')).toBeNull();

    const rvSpec = OFFICIAL_NZ_FESTIVAL_SOURCES.find((s) => s.slugMatch === 'rhythm-and-vines')!;
    const rvHtml = `
      <title>Rhythm &amp; Vines 2026</title>
      <a href="/artists/john-summit-2026"><h3>JOHN SUMMIT</h3></a>
      <a href="/artists/1991-2026"><h3>1991</h3></a>
    `;
    const rvOnDec31 = parseOfficialNzFestivalPageHtml(rvHtml, rvSpec, '2026-12-31');
    expect(rvOnDec31).toMatchObject({
      id: 'festival:2027:gisborne:rhythm-and-vines',
      title: 'Rhythm & Vines 2026',
      event_date: '2026-12-29',
      end_date: '2026-12-31',
      city: 'Gisborne',
      source: 'officialfestival',
    });
    expect(rvOnDec31?.lineup_text).toContain('JOHN SUMMIT');
    expect(parseOfficialNzFestivalPageHtml(rvHtml, rvSpec, '2027-01-05')).toBeNull();

    const rv2027Html = `<title>Rhythm &amp; Vines 2027</title>`;
    expect(parseOfficialNzFestivalPageHtml(rv2027Html, rvSpec, '2027-06-01')).toMatchObject({
      title: 'Rhythm & Vines 2027',
      event_date: '2027-12-29',
    });
  });
});

describe('Partial release dates & streaming service links', () => {
  it('identifies year-only and month-only release dates', () => {
    expect(isYearOnlyDate('2027')).toBe(true);
    expect(isYearOnlyDate(' 2027 ')).toBe(true);
    expect(isYearOnlyDate('2027-01')).toBe(false);
    expect(isYearOnlyDate('2027-01-01')).toBe(false);

    expect(isMonthOnlyDate('2027-01')).toBe(true);
    expect(isMonthOnlyDate(' 2027-01 ')).toBe(true);
    expect(isMonthOnlyDate('2027')).toBe(false);
    expect(isMonthOnlyDate('2027-01-01')).toBe(false);
  });

  it('resolves primary release link according to preferred streaming service', () => {
    const baseRelease: FeedRelease = {
      id: 'rel-1',
      itemId: 'release:rel-1',
      title: 'Test Album',
      artist: 'Test Band',
      watchedArtist: 'Test Band',
      date: '2027-01-01',
      comparableDate: '2027-01-01',
      type: 'Album',
      isLive: false,
      isAppearance: false,
      isUpcoming: false,
      coverUrl: null,
      musicbrainzUrl: 'https://musicbrainz.org/release-group/rel-1',
      links: {
        spotify: 'https://open.spotify.com/album/abc',
        youtube_music: 'https://music.youtube.com/playlist?list=xyz',
        youtube: 'https://www.youtube.com/watch?v=123',
        deezer: 'https://www.deezer.com/album/999',
      },
      source: 'musicbrainz',
      rating: 0,
    };

    expect(resolvePrimaryReleaseLink(baseRelease, 'spotify')).toEqual({
      url: 'https://open.spotify.com/album/abc',
      label: 'Spotify',
      isYoutube: false,
    });
    expect(resolvePrimaryReleaseLink(baseRelease, 'youtube_music')).toEqual({
      url: 'https://music.youtube.com/playlist?list=xyz',
      label: 'YouTube Music',
      isYoutube: false,
    });
    expect(resolvePrimaryReleaseLink(baseRelease, 'youtube')).toEqual({
      url: 'https://www.youtube.com/watch?v=123',
      label: 'YouTube',
      isYoutube: true,
    });
    expect(resolvePrimaryReleaseLink(baseRelease, 'deezer')).toEqual({
      url: 'https://www.deezer.com/album/999',
      label: 'Deezer',
      isYoutube: false,
    });

    const missingLinks: FeedRelease = {
      ...baseRelease,
      links: {},
    };
    expect(resolvePrimaryReleaseLink(missingLinks, 'deezer')).toEqual({
      url: 'https://www.deezer.com/search/Test%20Band%20Test%20Album',
      label: 'Deezer',
      isYoutube: false,
    });
    expect(resolvePrimaryReleaseLink(missingLinks, 'spotify')).toEqual({
      url: 'https://musicbrainz.org/release-group/rel-1',
      label: 'MusicBrainz',
      isYoutube: false,
    });
  });

  it('builds Monday-first calendar month grids accurately', () => {
    // January 2027 starts on Friday (4 leading days: Mon 28 .. Thu 31 Dec 2026) -> 35 cells
    const jan2027 = buildCalendarMonthGrid(2027, 0);
    expect(jan2027).toHaveLength(35);
    expect(jan2027[0]).toEqual({ dateIso: '2026-12-28', day: 28, inCurrentMonth: false });
    expect(jan2027[4]).toEqual({ dateIso: '2027-01-01', day: 1, inCurrentMonth: true });
    expect(jan2027[34]).toEqual({ dateIso: '2027-01-31', day: 31, inCurrentMonth: true });
    expect(jan2027.filter((c) => c.inCurrentMonth)).toHaveLength(31);

    // February 2028 is a leap year starting on Tuesday -> 35 cells, 29 days in current month
    const feb2028 = buildCalendarMonthGrid(2028, 1);
    expect(feb2028).toHaveLength(35);
    expect(feb2028[0]).toEqual({ dateIso: '2028-01-31', day: 31, inCurrentMonth: false });
    expect(feb2028[1]).toEqual({ dateIso: '2028-02-01', day: 1, inCurrentMonth: true });
    expect(feb2028[29]).toEqual({ dateIso: '2028-02-29', day: 29, inCurrentMonth: true });
    expect(feb2028.filter((c) => c.inCurrentMonth)).toHaveLength(29);
  });

  it('normalizes and formats multi-day concert date ranges', () => {
    expect(normalizeConcertEndDate('2026-12-30', '2027-01-02')).toBe('2027-01-02');
    expect(normalizeConcertEndDate('2026-12-30', '2026-12-30')).toBeNull();
    expect(normalizeConcertEndDate('2026-12-30', '2026-12-29')).toBeNull();
    expect(normalizeConcertEndDate('2026-12-30', '2027-02-15')).toBeNull();

    expect(formatDisplayDateRange('2026-12-30', '2027-01-02', 'DD/MM/YYYY')).toBe(
      '30/12/2026 – 02/01/2027',
    );
    expect(formatDisplayDateRange('2026-12-30', null, 'DD/MM/YYYY')).toBe('30/12/2026');
    expect(formatDisplayDateRange('2026-12-30', '2026-12-30', 'DD/MM/YYYY')).toBe('30/12/2026');

    const jsonLd = extractJsonLdEvents(
      `<script type="application/ld+json">${JSON.stringify({
        '@type': 'MusicEvent',
        name: 'Test Fest',
        startDate: '2027-01-20T12:00:00+13:00',
        endDate: '2027-01-22T23:00:00+13:00',
        location: { name: 'Park', address: { addressLocality: 'Auckland' } },
      })}</script>`,
      'eventfinda',
      'Venue',
      'Auckland',
      'https://example.com',
      'NZ',
    );
    expect(jsonLd[0]).toMatchObject({ event_date: '2027-01-20', end_date: '2027-01-22' });

    const mfa = parseMusicFestivalsAustraliaJson([
      {
        title: 'Multi Day AU Fest',
        fullUrl: '/events/multi-day',
        structuredContent: {
          startDate: Date.parse('2027-03-05T02:00:00Z'),
          endDate: Date.parse('2027-03-07T10:00:00Z'),
        },
        location: { addressTitle: 'Showground', addressLine2: 'Sydney NSW' },
      },
    ]);
    expect(mfa[0]).toMatchObject({ event_date: '2027-03-05', end_date: '2027-03-07' });
  });
});
