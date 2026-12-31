import { describe, expect, it } from 'vitest';
import {
  extractDjGenresFromText,
  hasMusicOrDjContext,
  isDjFullSetCandidate,
  isFanCompilationOrReupload,
  matchesChannelFilter,
  parseDjSetMetadata,
  resolveDjSetGenres,
  stripTracklistFromDescription,
} from '../worker/dj-genres';
import { extractYoutubeIdFromUrl, inferChannelKind, isPlausibleDjName } from '../worker/sync/dj-sets';
import { matchTrackedArtistsForConcert } from '../worker/sync/concerts';

describe('DJ set genre resolution & overrides', () => {
  it('overrides Deadmau5 default genres when title specifies Trance', () => {
    const res = resolveDjSetGenres({
      title: 'Deadmau5 - Special Trance Set @ Ultra 2026',
      description: '',
      tags: ['edm', 'electronic', 'festival'],
      fallbackGenres: ['Progressive House', 'Electro House'],
    });
    expect(res.source).toBe('title');
    expect(res.genres).toEqual(['Trance']);
    expect(res.parentGenres).toEqual(['Trance']);
  });

  it('falls back to Deadmau5 default genres when no specific genre is in title or description', () => {
    const res = resolveDjSetGenres({
      title: 'Deadmau5 | Ultra Miami 2026',
      description: 'Live from Miami! #ultra #edm #electronic',
      tags: ['edm', 'electronic', 'dance', 'music'],
      fallbackGenres: ['Progressive House', 'Electro House'],
    });
    expect(res.source).toBe('artist_fallback');
    expect(res.genres).toEqual(['Progressive House', 'Electro House']);
    expect(res.parentGenres).toEqual(['House']);
  });

  it('suppresses bare parent genre when a specific subgenre matches', () => {
    expect(extractDjGenresFromText('Melodic Techno & Progressive House Set')).toEqual([
      'Progressive House',
      'Melodic Techno',
    ]);
  });

  it('strips tracklist / timestamps from description so track names cannot trigger false overrides', () => {
    const desc = [
      'Recorded live in Amsterdam!',
      'Follow us for more mixes.',
      '',
      'Tracklist:',
      '00:00 Artist - Trance State (Extended Mix)',
      '05:30 Other - Hardstyle Anthem',
    ].join('\n');
    const stripped = stripTracklistFromDescription(desc);
    expect(stripped).not.toContain('Trance State');
    expect(stripped).not.toContain('Hardstyle Anthem');

    const res = resolveDjSetGenres({
      title: 'YOUNA | Tomorrowland Thailand 2026',
      description: desc,
      tags: ['tomorrowland', 'edm', 'electronic'],
      fallbackGenres: ['Melodic Techno', 'Progressive House'],
    });
    expect(res.source).toBe('artist_fallback');
    expect(res.genres).toEqual(['Melodic Techno', 'Progressive House']);
  });
});

describe('Real-world DJ set examples', () => {
  it('categorizes YOUNA | Tomorrowland Thailand 2026 with boilerplate tags', () => {
    const tracked = [{ name: 'YOUNA', aliases: [], defaultGenres: ['Melodic Techno', 'Progressive House'] }];
    expect(isDjFullSetCandidate('YOUNA | Tomorrowland Thailand 2026', 3300, ['tomorrowland', 'edm'], 1200, true)).toBe(
      true,
    );
    const meta = parseDjSetMetadata({
      title: 'YOUNA | Tomorrowland Thailand 2026',
      channelName: 'Tomorrowland',
      channelFestivalBrand: 'Tomorrowland',
      description: 'Live from the Mainstage at Wisdom Valley, Pattaya.',
      trackedDjs: tracked,
    });
    expect(meta.matchedDjs).toEqual(['YOUNA']);
    expect(meta.festival).toBe('Tomorrowland');
    expect(meta.eventTitle).toBe('Tomorrowland Thailand 2026');
    expect(meta.stage).toBe('Mainstage');
    expect(meta.isB2b).toBe(false);

    const genres = resolveDjSetGenres({
      title: 'YOUNA | Tomorrowland Thailand 2026',
      description: 'Watch live on the Tomorrowland app. #tomorrowland #electronic #edm',
      tags: ['tomorrowland', 'electronic', 'edm'],
      fallbackGenres: meta.fallbackGenres,
    });
    expect(genres.source).toBe('artist_fallback');
    expect(genres.genres).toEqual(['Melodic Techno', 'Progressive House']);
  });

  it('categorizes AQUA – TECHNO LIVE SET | KFINITY MALAYSIA 2026 at 30 min', () => {
    expect(
      isDjFullSetCandidate('AQUA – TECHNO LIVE SET | KFINITY MALAYSIA 2026', 1800, [], 1200, true),
    ).toBe(true);
    const meta = parseDjSetMetadata({
      title: 'AQUA – TECHNO LIVE SET | KFINITY MALAYSIA 2026',
      channelName: 'DJ AQUA',
      trackedDjs: [{ name: 'DJ AQUA', aliases: ['AQUA'], defaultGenres: ['Hard Techno'] }],
    });
    expect(meta.matchedDjs).toEqual(['DJ AQUA']);
    expect(meta.festival).toBe('KFINITY');
    expect(meta.eventTitle).toBe('KFINITY Malaysia 2026');

    const genres = resolveDjSetGenres({
      title: 'AQUA – TECHNO LIVE SET | KFINITY MALAYSIA 2026',
      fallbackGenres: meta.fallbackGenres,
    });
    expect(genres.source).toBe('title');
    expect(genres.genres).toEqual(['Techno']);
  });

  it('parses Excision b2b Space Laces Live at Lost Lands and matches single or both tracked DJs', () => {
    const title = 'Excision b2b Space Laces Live at Lost Lands 2026';
    const metaOne = parseDjSetMetadata({
      title,
      channelName: 'Lost Lands',
      trackedDjs: [{ name: 'Excision', aliases: [], defaultGenres: ['Dubstep'] }],
    });
    expect(metaOne.isB2b).toBe(true);
    expect(metaOne.allArtists).toEqual(['Excision', 'Space Laces']);
    expect(metaOne.matchedDjs).toEqual(['Excision']);
    expect(metaOne.festival).toBe('Lost Lands');

    const metaBoth = parseDjSetMetadata({
      title,
      channelName: 'Lost Lands',
      trackedDjs: [
        { name: 'Excision', aliases: [], defaultGenres: ['Dubstep'] },
        { name: 'Space Laces', aliases: [], defaultGenres: ['Experimental Bass'] },
      ],
    });
    expect(metaBoth.matchedDjs).toEqual(['Excision', 'Space Laces']);
    expect(metaBoth.fallbackGenres).toEqual(['Dubstep', 'Experimental Bass']);
  });

  it('does not falsely split Above & Beyond or Chase & Status into B2B', () => {
    const ab = parseDjSetMetadata({
      title: 'Above & Beyond | Tomorrowland 2026',
      channelName: 'Tomorrowland',
      trackedDjs: [{ name: 'Above & Beyond', aliases: [], defaultGenres: ['Progressive Trance'] }],
    });
    expect(ab.isB2b).toBe(false);
    expect(ab.matchedDjs).toEqual(['Above & Beyond']);
    expect(ab.allArtists).toEqual(['Above & Beyond']);

    const cs = parseDjSetMetadata({
      title: 'Chase & Status | Boiler Room London',
      channelName: 'Boiler Room',
      trackedDjs: [{ name: 'Chase & Status', aliases: [], defaultGenres: ['Drum & Bass'] }],
    });
    expect(cs.isB2b).toBe(false);
    expect(cs.matchedDjs).toEqual(['Chase & Status']);
  });
});

describe('Per-festival filter modes & URL extraction', () => {
  it('applies tracked_djs, tracked_or_genres (Coachella), and all modes correctly', () => {
    expect(
      matchesChannelFilter({
        filterMode: 'tracked_djs',
        allowedGenres: [],
        matchedDjs: [],
        titleOrDescGenres: ['Techno'],
        titleOrDescParentGenres: ['Techno'],
      }),
    ).toBe(false);

    expect(
      matchesChannelFilter({
        filterMode: 'tracked_or_genres',
        allowedGenres: ['House', 'Techno', 'Trance'],
        matchedDjs: [],
        titleOrDescGenres: ['Melodic Techno'],
        titleOrDescParentGenres: ['Techno'],
      }),
    ).toBe(true);

    expect(
      matchesChannelFilter({
        filterMode: 'tracked_or_genres',
        allowedGenres: ['House', 'Techno'],
        matchedDjs: [],
        titleOrDescGenres: [],
        titleOrDescParentGenres: [],
      }),
    ).toBe(false);

    expect(
      matchesChannelFilter({
        filterMode: 'all',
        allowedGenres: [],
        matchedDjs: [],
        titleOrDescGenres: [],
        titleOrDescParentGenres: [],
      }),
    ).toBe(true);
  });

  it('extracts YouTube video, channel, handle, playlist, and search inputs', () => {
    expect(extractYoutubeIdFromUrl('https://www.youtube.com/watch?v=Lf2fHeooPDI')).toEqual({
      kind: 'video',
      value: 'Lf2fHeooPDI',
    });
    expect(extractYoutubeIdFromUrl('https://www.youtube.com/channel/UCnr8XmfD3_2Hib3U0mGPWgQ')).toEqual({
      kind: 'channel_id',
      value: 'UCnr8XmfD3_2Hib3U0mGPWgQ',
    });
    expect(extractYoutubeIdFromUrl('https://www.youtube.com/@tomorrowland')).toEqual({
      kind: 'handle',
      value: '@tomorrowland',
    });
    expect(extractYoutubeIdFromUrl('https://www.youtube.com/playlist?list=PL123456')).toEqual({
      kind: 'playlist',
      value: 'PL123456',
    });
    expect(extractYoutubeIdFromUrl('Deadmau5')).toEqual({
      kind: 'search',
      value: 'Deadmau5',
    });
  });

  it('matches tracked DJs on NZ concert listings', () => {
    const matched = matchTrackedArtistsForConcert(
      {
        title: 'YOUNA & Excision - Auckland Night Show',
        lineup_text: 'YOUNA, Excision, Local Support',
      },
      [
        { name: 'YOUNA', mbid: 'dj:youna' },
        { name: 'Excision', mbid: 'dj:excision' },
        { name: 'Deadmau5', mbid: 'dj:deadmau5' },
      ],
      new Set(),
    );
    expect(matched).toEqual(['Excision', 'YOUNA']);
  });

  it('rejects short clips and single-track remix titles from DJ full sets', () => {
    expect(isDjFullSetCandidate('Lily Palmer at Tomorrowland Thailand 2026', 659, [], 1200, true)).toBe(false);
    expect(
      isDjFullSetCandidate(
        'The Techno Code (Charlotte de Witte Acid Remix) 🔥 | Kappa FuturFestival 2025',
        null,
        [],
        1200,
        true,
      ),
    ).toBe(false);
    expect(
      isDjFullSetCandidate(
        'The Techno Code (Charlotte de Witte Acid Remix) 🔥 | Kappa FuturFestival 2025',
        340,
        [],
        1200,
        true,
      ),
    ).toBe(false);
  });

  it('strips weekend, day, stage, and year suffixes from parsed DJ names', () => {
    const sl = parseDjSetMetadata({
      title: 'Sara Landry WE2 | Tomorrowland 2025',
      channelName: 'Tomorrowland',
      channelFestivalBrand: 'Tomorrowland',
      trackedDjs: [],
    });
    expect(sl.allArtists).toEqual(['Sara Landry']);
    expect(sl.festival).toBe('Tomorrowland');

    const cdw = parseDjSetMetadata({
      title: 'Charlotte de Witte Weekend 1 - Mainstage | Tomorrowland 2026',
      channelName: 'Tomorrowland',
      channelFestivalBrand: 'Tomorrowland',
      trackedDjs: [],
    });
    expect(cdw.allArtists).toEqual(['Charlotte de Witte']);
    expect(cdw.stage).toBe('Mainstage');
  });

  it('parses dash, parenthetical, and separator-less festival titles cleanly', () => {
    const withSep = parseDjSetMetadata({
      title: 'Marie Vaunt - Beyond Wonderland SoCal 2026 (Acid Techno DJ Set)',
      channelName: 'Marie Vaunt',
      trackedDjs: [],
    });
    expect(withSep.allArtists).toEqual(['Marie Vaunt']);
    expect(withSep.festival).toBe('Beyond Wonderland');
    expect(
      resolveDjSetGenres({
        title: 'Marie Vaunt - Beyond Wonderland SoCal 2026 (Acid Techno DJ Set)',
      }),
    ).toEqual({
      genres: ['Acid Techno'],
      parentGenres: ['Techno'],
      source: 'title',
    });

    const withoutSep = parseDjSetMetadata({
      title: 'Marie Vaunt Beyond Wonderland SoCal 2026 Acid Techno',
      channelName: 'Marie Vaunt',
      trackedDjs: [],
    });
    expect(withoutSep.allArtists).toEqual(['Marie Vaunt']);
    expect(withoutSep.festival).toBe('Beyond Wonderland');
  });

  it('rejects Shorts, sentences, emojis, and festival names as suggested DJs', () => {
    const bad = [
      'EDC Thailand',
      "Ceasar Augustus’ Road to EDC Las Vegas",
      'Marco Strous, Gabe, Cailin Russo - TRIPLE IT',
      'ALL THE SPECIAL GUESTS @JohnSummit BROUGHT OUT FOR HIS LA COLISEUM SHOW',
      'Seeing if @JohnSummit fans can finish his lyrics 👀',
      'How many @JohnSummit fans are actual CPAS? 👀',
      'Dreamstate Presents: Beyond The Frequencies with 4 Strings',
      'Dreamstate SoCal',
      'EDC Orlando',
      'Boo Arizona',
      'Boo Seattle',
      'the only thing i wanna see',
      'kineticFIELD forever ✨🎆',
      "We'll remember this moment forever 👀 @rayvolpe",
    ];
    for (const s of bad) {
      expect(isPlausibleDjName(s), `Should reject: ${s}`).toBe(false);
    }

    const good = ['Sara Landry', 'Marie Vaunt', 'Above & Beyond', 'John Summit', 'YOUNA', 'Space Laces'];
    for (const s of good) {
      expect(isPlausibleDjName(s), `Should accept: ${s}`).toBe(true);
    }
  });

  it('recognizes club/venue channels like Gotec as curators and keeps solo DJs like K3YRYU as dj', () => {
    expect(inferChannelKind('Gotec Club', 'UCFCCYsnnuGFdDDJ4FkykOlg', [])).toBe('curator');
    expect(inferChannelKind('Gotec', 'UCFCCYsnnuGFdDDJ4FkykOlg', [])).toBe('curator');
    expect(
      inferChannelKind('Some Venue', 'UC123', [
        'Artist One at Some Venue',
        'Artist Two | Some Venue',
        'Artist Three - Some Venue',
        'Artist Four @ Some Venue',
        'Artist Five | Some Venue',
      ]),
    ).toBe('curator');
    expect(
      inferChannelKind('K3YRYU', 'UC999', [
        'Dark Rave Mix | Vol 1',
        'Late Night Acid Mix | Rooftop',
        'Hard Techno Set 2026 | Live',
        'K3YRYU - Warehouse Session',
        'Melodic Vibes EP | Berlin',
      ]),
    ).toBe('dj');
  });

  it('uses the uploading DJ channel name for self-titled mix videos like S3RL', () => {
    const s3rl = parseDjSetMetadata({
      title: 'S3RL Post-Ultimately Presents...',
      channelName: 'S3RL',
      trackedDjs: [],
    });
    expect(s3rl.allArtists).toEqual(['S3RL']);
    expect(s3rl.isB2b).toBe(false);
  });

  it('splits F2F collaborations and detects Hyperpop + Electro House genres', () => {
    const f2f = parseDjSetMetadata({
      title: 'O.B.I. F2F NIKOLINA | Gotec Club',
      channelName: 'Gotec Club',
      trackedDjs: [{ name: 'Nikolina', aliases: [], defaultGenres: ['Hard Techno'] }],
    });
    expect(f2f.isB2b).toBe(true);
    expect(f2f.matchedDjs).toEqual(['Nikolina']);
    expect(f2f.allArtists).toEqual(['Nikolina', 'O.B.I.']);

    expect(extractDjGenresFromText('EDM, electro house, and hyperpop')).toEqual([
      'Electro House',
      'Hyperpop',
    ]);
  });

  it('extracts DJ from multi-segment genre/event titles like Charleen Herzig - Fastway2Move', () => {
    const title = 'Hard Trance, Bounce & Techno Set - Charleen Herzig - Fastway2Move @ Kuka Dinslaken';
    const meta = parseDjSetMetadata({
      title,
      channelName: 'Fastway2Move',
      trackedDjs: [],
    });
    expect(meta.allArtists).toEqual(['Charleen Herzig']);
    expect(meta.eventTitle).toContain('Fastway2Move');

    const g = resolveDjSetGenres({ title });
    expect(g.genres).toContain('Hard Trance');
    expect(g.genres).toContain('Techno');
    expect(g.source).toBe('title');
  });

  it('extracts AISHA and Hard Techno + Schranz from pipe-separated genre/location titles', () => {
    const t1 = 'Hard Techno + Schranz Set | AISHA | Live from Toulouse';
    const m1 = parseDjSetMetadata({ title: t1, channelName: 'AISHA', trackedDjs: [] });
    expect(m1.allArtists).toEqual(['AISHA']);
    expect(resolveDjSetGenres({ title: t1 })).toEqual({
      genres: ['Hard Techno', 'Schranz'],
      parentGenres: ['Techno'],
      source: 'title',
    });

    const t2 = 'Live from a Berlin house party | AISHA | Schranz Set';
    const m2 = parseDjSetMetadata({ title: t2, channelName: 'AISHA', trackedDjs: [] });
    expect(m2.allArtists).toEqual(['AISHA']);
    expect(resolveDjSetGenres({ title: t2 }).genres).toContain('Schranz');
  });

  it('attributes non-B2B solo DJ channel uploads to the channel owner (KIRA X)', () => {
    const meta = parseDjSetMetadata({
      title: '2026 HOUSE MIX | FUN & GROOVE',
      channelName: 'KIRA X',
      channelOwnerDjName: 'KIRA X',
      trackedDjs: [{ name: 'KIRA X', aliases: [], defaultGenres: ['House'] }],
    });
    expect(meta.allArtists).toEqual(['KIRA X']);
    expect(resolveDjSetGenres({ title: '2026 HOUSE MIX | FUN & GROOVE' }).genres).toEqual(['House']);
  });

  it('matches DJs with decorative symbols and aliases (joanna ☆ / Joanna Kuchta)', () => {
    const meta = parseDjSetMetadata({
      title: 'Joanna Kuchta | Boiler Room',
      channelName: 'Boiler Room',
      trackedDjs: [{ name: 'joanna ☆', aliases: ['Joanna Kuchta'], defaultGenres: ['Techno'] }],
    });
    expect(meta.matchedDjs).toEqual(['joanna ☆']);
  });

  it('rejects non-music / wrong-surname false positives from YouTube Search', () => {
    const bad = [
      {
        title: 'OD TELEEXPRESSU PRZEZ KORESPONDENTKĘ W USA AŻ DO KANAŁU ZERO – JOANNA PINKWART | ZERO TALKS',
        channelName: 'Kanał Zero Extra',
      },
      {
        title: 'China Just Changed Its Taiwan Strategy Forever | Dr. Joanna Lei',
        channelName: 'Neutrality Studies',
      },
      {
        title: 'Joanna Gaines Designs Her Parents Patio and Backyard | Mini Reni | Magnolia Network',
        channelName: 'Magnolia Network',
      },
    ];
    for (const v of bad) {
      expect(hasMusicOrDjContext(v), `Should reject non-music: ${v.title}`).toBe(false);
    }

    expect(
      hasMusicOrDjContext({
        title: 'Kindcrime - Elen Payne | HÖR - December 12 / 2024',
        channelName: 'HÖR BERLIN',
      }),
    ).toBe(true);
    expect(
      hasMusicOrDjContext({
        title: 'Joanna Kuchta | Boiler Room',
        channelName: 'Boiler Room',
      }),
    ).toBe(true);

    const wrongSurname = parseDjSetMetadata({
      title: 'Joanna Gaines Live Set',
      channelName: 'Some Channel',
      trackedDjs: [{ name: 'joanna ☆', aliases: ['Joanna Kuchta'], defaultGenres: ['Techno'] }],
    });
    expect(wrongSurname.matchedDjs).toEqual([]);
  });

  it('rejects fan compilations, bedroom-DJ mixes, and copyright-disclaimer re-uploads', () => {
    const bad = [
      {
        title: '30 MIN ACID SET | Lilly Palmer, Marie Vaunt, Charlotte de Witte, NOVAH & Mha Iri ⚡️',
        description: 'Hey guys! My new 30-minute acid set is here',
      },
      {
        title: 'Marie Vaunt Showcase Vol 3[Techno]#5T4N',
        description: 'Titles In Video ** You May Also Like **',
      },
      {
        title: 'Blood Rave | Acid Techno | Maddix, Marie Vaunt, Mha Iri | Mix #13 by BAЯRD',
        description: "I don't own any of the songs",
      },
      {
        title: '2 Hours of Acid Techno - AREA ØNE, SHVDZ, Marie Vaunt - Mix #7 by BAЯRD',
        description: "I don't own any of the songs, credit goes to all the respective artists.",
      },
      {
        title: '[4K] MARIE VAUNT @ T-ROOM COCORICÒ 16/08/2026',
        description: "COPYRIGHT INFORMATIONS ### I'm not making money with this video, want me to remove a track",
      },
    ];
    for (const v of bad) {
      expect(isFanCompilationOrReupload(v.title, v.description), `Should reject: ${v.title}`).toBe(true);
    }

    expect(
      isFanCompilationOrReupload(
        'Marie Vaunt - Beyond Wonderland SoCal 2026 (Acid Techno DJ Set)',
        'Recorded live at Beyond Wonderland SoCal 2026.',
      ),
    ).toBe(false);
    expect(
      isFanCompilationOrReupload(
        'Kindcrime - Elen Payne | HÖR - December 12 / 2024',
        'Subscribe to HÖR BERLIN.',
      ),
    ).toBe(false);
  });

  it('prevents fake festivals and non-DJ names from polluting dropdowns', () => {
    const generic = parseDjSetMetadata({
      title: 'DJ AQUA | Melodic House Rooftop Mix 2026',
      channelName: 'DJ AQUA',
      trackedDjs: [{ name: 'AQUA', aliases: ['DJ AQUA'], defaultGenres: ['Techno'] }],
    });
    expect(generic.festival).toBeNull();
    expect(generic.allArtists).toEqual(['AQUA']);

    const explicitFest = parseDjSetMetadata({
      title: 'POWERLAURA | 90 MIN SCHRANZ & HARD TECHNO SET @ NEWGROUND FESTIVAL',
      channelName: 'PowerLaura',
      trackedDjs: [{ name: 'PowerLaura', aliases: [], defaultGenres: ['Hard Techno'] }],
    });
    expect(explicitFest.festival).toMatch(/newground festival/i);

    const radioUpload = parseDjSetMetadata({
      title: 'Miss Monique - ADE 2026 (LIVE DJ-set) | SLAM!',
      channelName: 'SLAM!',
      trackedDjs: [{ name: 'Miss Monique', aliases: [], defaultGenres: ['Progressive House'] }],
    });
    expect(radioUpload.festival).toBe('ADE');
    expect(radioUpload.allArtists).toEqual(['Miss Monique']);

    const casing = parseDjSetMetadata({
      title: 'SCHNOXINE | Full Liveset @ Schranz Nacht',
      channelName: 'SCHNOXINE',
      trackedDjs: [{ name: 'Schnoxine', aliases: [], defaultGenres: ['Schranz'] }],
    });
    expect(casing.allArtists).toEqual(['Schnoxine']);
  });

  it('rejects vlog question titles and full-album streams', () => {
    expect(isDjFullSetCandidate('Is this the best venue in America?', 2194, [], 1200, true)).toBe(false);
    expect(
      isDjFullSetCandidate('I Love My Computer, All My Friends Are Inside It (Full Album)', 2400, [], 1200, true),
    ).toBe(false);
  });

  it('does not turn studios, festivals, or part suffixes into fake B2B DJs', () => {
    const studio = parseDjSetMetadata({
      title: 'Martina Høbelar x 120bpm studio (157BPM+)',
      channelName: 'Martina Hobelar',
      trackedDjs: [{ name: 'Martina Høbelar', aliases: [], defaultGenres: ['Hard Techno'] }],
    });
    expect(studio.isB2b).toBe(false);
    expect(studio.allArtists).toEqual(['Martina Høbelar']);

    const hannah = parseDjSetMetadata({
      title: 'HANNAH X HYPERFREEDOM FESTIVAL / HARD BOUNCE, HARD DANCE, HARD TECHNO',
      channelName: 'HANNAH X / NORA',
      trackedDjs: [{ name: 'HANNAH X', aliases: [], defaultGenres: ['Hard Bounce'] }],
    });
    expect(hannah.isB2b).toBe(false);
    expect(hannah.allArtists).toEqual(['HANNAH X']);
    expect(hannah.festival).toMatch(/hyperfreedom festival/i);

    const estudio = parseDjSetMetadata({
      title: 'DJ One x Estudio 613',
      channelName: 'Estudio 613',
      trackedDjs: [],
    });
    expect(estudio.isB2b).toBe(false);
    expect(estudio.allArtists).toEqual(['DJ One']);

    const part = parseDjSetMetadata({
      title: 'S3RL b2b Brisk Part 6',
      channelName: 'S3RL',
      trackedDjs: [{ name: 'S3RL', aliases: [], defaultGenres: ['Happy Hardcore'] }],
    });
    expect(part.isB2b).toBe(true);
    expect(part.allArtists).toContain('Brisk');
    expect(part.allArtists.join(' ')).not.toMatch(/part\s*6/i);

    const tj = parseDjSetMetadata({
      title: "Ninajirachi Live (for triple j's 50th tour)",
      channelName: 'triple j',
      trackedDjs: [{ name: 'Ninajirachi', aliases: [], defaultGenres: ['Hyperpop'] }],
    });
    expect(tj.festival).toBe('triple j');
  });

  it('skips duration/cut segments like 1 Hour Cut when parsing DJ name (AVE)', () => {
    const m1 = parseDjSetMetadata({
      title: '1 Hour Cut | AVE | Hard Techno Set',
      channelName: 'Some Channel',
      trackedDjs: [],
    });
    expect(m1.allArtists).toEqual(['AVE']);

    const m2 = parseDjSetMetadata({
      title: '1 Hour Cut - AVE',
      channelName: 'Some Channel',
      trackedDjs: [],
    });
    expect(m2.allArtists).toEqual(['AVE']);
  });
});
