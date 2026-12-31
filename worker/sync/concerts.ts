import { getBlacklistSets, getSettingValue } from '../db';
import { classifyGenreFromTags, inferConcertGenre } from '../genres';
import type { ArtistRow, Env } from '../types';
import { mbFetchJson } from './musicbrainz';
import { normalizedText, titleMentionsArtist } from './youtube';

export interface ScrapedConcert {
  id: string;
  title: string;
  lineup_text: string;
  venue: string;
  city: string;
  region: string;
  event_date: string; // YYYY-MM-DD
  event_time: string | null;
  ticket_url: string;
  source:
    | 'undertheradar'
    | 'powerstation'
    | 'galatos'
    | 'eventfinda'
    | 'sparkarena'
    | 'edenpark'
    | 'aucklandstadiums'
    | 'trustsarena'
    | 'skystadium'
    | 'ticketmaster'
    | 'moshtix'
    | 'meownui'
    | 'tuningfork'
    | 'totarastreet'
    | 'dunedinvenues'
    | 'valhalla'
    | 'neckofthewoods'
    | 'studio'
    | 'bigfan'
    | 'flicket'
    | 'oztix'
    | 'thetivoli'
    | 'fortitudemusichall'
    | 'thetriffid'
    | 'crowbar'
    | 'forummelbourne'
    | 'cornerhotel'
    | 'northcotetheatre'
    | 'thecroxton'
    | '170russell'
    | 'palaistheatre'
    | 'enmoretheatre'
    | 'metrotheatre'
    | 'oxfordartfactory'
    | 'hordernpavilion'
    | 'roundhouse'
    | 'astortheatre'
    | 'freosocial'
    | 'metrocity'
    | 'thegov'
    | 'hindleystmh'
    | 'odeontheatre'
    | 'thebaso'
    | 'festivalhall'
    | 'anitastheatre'
    | 'destroyalllines'
    | 'laneway'
    | 'musicfestivalsaustralia'
    | 'untitledgroup'
    | 'tmrw'
    | 'metropolistouring'
    | 'swdpresents'
    | 'frontiertouring'
    | 'goodvibes'
    | 'thephoenix'
    | 'yourmate'
    | 'tegdainty'
    | 'trademarklive'
    | 'officialfestival';
  image_url: string | null;
  category?: string | null;
  country?: 'NZ' | 'AU';
}

const NORTH_ISLAND_CITIES = new Set([
  'auckland',
  'wellington',
  'hamilton',
  'tauranga',
  'mount maunganui',
  'mt maunganui',
  'napier',
  'hastings',
  'new plymouth',
  'palmerston north',
  'rotorua',
  'whangarei',
  'raglan',
  'leigh',
  'gisborne',
  'taupo',
  'whanganui',
  'masterton',
  'kapiti',
  'lower hutt',
  'upper hutt',
  'porirua',
  'coromandel',
  'mangawhai',
  'matakana',
  'waiheke',
  'waiheke island',
  'kerikeri',
  'paihia',
  'thames',
  'cambridge',
  'te awamutu',
  'hawkes bay',
  "hawke's bay",
  'taranaki',
  'waikato',
  'northland',
  'bay of plenty',
]);

const NAMED_LATIN_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  aacute: 'á',
  agrave: 'à',
  acirc: 'â',
  auml: 'ä',
  atilde: 'ã',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  euml: 'ë',
  iacute: 'í',
  igrave: 'ì',
  icirc: 'î',
  iuml: 'ï',
  oacute: 'ó',
  ograve: 'ò',
  ocirc: 'ô',
  ouml: 'ö',
  otilde: 'õ',
  uacute: 'ú',
  ugrave: 'ù',
  ucirc: 'û',
  uuml: 'ü',
  ntilde: 'ñ',
  ccedil: 'ç',
};

function decodeEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
      const lower = name.toLowerCase();
      const mapped = NAMED_LATIN_ENTITIES[lower];
      if (!mapped) return full;
      return name[0] === name[0].toUpperCase() && name[0] !== name[0].toLowerCase()
        ? mapped.toUpperCase()
        : mapped;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

const NON_CONCERT_RE =
  /\b(?:all\s+blacks|black\s+ferns|one\s+nz\s+warriors|warriors|auckland\s+fc|wellington\s+phoenix|bnz\s+breakers|breakers|blues\s+v|chiefs\s+v|hurricanes|crusaders|highlanders|brumbies|fijian\s+drua|aces\s+v|hearts\s+v|firebirds|central\s+stags|northern\s+districts|central\s+districts|state\s+of\s+origin|nrl|a-league|super\s+rugby|super\s+smash|big\s+bash|wallabies|matildas|socceroos|comedy\s+gala|stand[\s-]*up\s+comedy|beer\s+fest(?:ival)?|beer\s*(?:&|and)\s*cider|craft\s+beer|gin\s+fest(?:ival)?|wine\s+fest(?:ival)?|food\s*(?:&|and)\s*wine|fashion\s+fest(?:ival)?|film\s+fest(?:ival)?|comedy\s+fest(?:ival)?|tap\s+fest(?:ival)?|writers?\s+fest(?:ival)?|cricket|rugby|football|basketball|netball|track\s*(?:&|and)\s*field|championships?|drifting|d1nz|wwe|ufc|boxing|pre-?season|home\s+season|double\s+header|british\s*(?:&|and)\s*irish\s+lions|night\s+market|fiesta\s+market|bites\s+market|bluey|disney\s+on\s+ice|monster\s+jam|nitro\s+circus|graeme\s+douglas|stage\s+show|bar\s+crawl)\b/i;

export const NZ_CONCERT_BATCH_JOBS = [
  'concerts_nz_aggregators',
  'concerts_nz_eventfinda',
  'concerts_nz_venues',
  'concerts_nz_promoters',
] as const;

export const AU_CONCERT_BATCH_JOBS = [
  'concerts_au_aggregators',
  'concerts_au_venues_east',
  'concerts_au_venues_other',
  'concerts_au_promoters',
  'concerts_au_promoters_2',
  'concerts_au_promoters_indie',
] as const;

export const CONCERT_BATCH_JOBS = [
  ...NZ_CONCERT_BATCH_JOBS,
  ...AU_CONCERT_BATCH_JOBS,
] as const;

export type ConcertBatchJob = (typeof CONCERT_BATCH_JOBS)[number];

const STADIUM_MATCHUP_RE = /\b[a-z]+\s+(?:v|vs\.?)\s+[a-z]+\b/i;

const FESTIVAL_SIDESHOW_RE = /\b(?:sideshow|side\s+show|after\s*party|pre[\s-]*party|warm[\s-]*up)\b/i;

const FESTIVAL_ADDON_RE =
  /\b(?:camping\s+pass|car\s*park(?:ing)?|parking\s+pass|shuttle\s+bus|bus\s+pass|locker\s+rental|glamping\s+package|tent\s+hire|merch\s+bundle)\b|^\s*buses?\b/i;

const KNOWN_FESTIVAL_RE =
  /\b(?:rhythm\s+(?:and|&)\s+vines|rhythm\s+(?:and|&)\s+alps|northern\s+bass|electric\s+avenue|synthony|splore|laneway|homegrown|juicy\s+fest|one\s+love|bay\s+dreams|soundsplash|shipwrecked|aum|highlife(?:\s+nye)?|matakanarama|sunsetter|womad|good\s+things|knotfest|listen\s+out|spilt\s+milk|beyond\s+the\s+valley|pitch\s+music|splendour\s+in\s+the\s+grass|meredith\s+music|golden\s+plains|falls\s+festival|yours\s+(?:&|and)\s+owls|groovin\s+the\s+moo|harvest\s+rock|field\s+day|lost\s+paradise|wildlands|knockout\s+outdoor|dark\s+mofo|vivid\s+live|ministry\s+of\s+sound\s+testament|mos\s+testament|touch\s+bass|ultra\s+(?:new\s+zealand|nz|australia))\b/i;

const FESTIVAL_CLUTTER_RE =
  /\b(?:\d+\s*[- ]?\s*day\s+pass|day\s+\d+|friday|saturday|sunday|vip|ga|general\s+admission|camping|glamping|early\s+bird|pre[- ]?sale|presale|tickets?|pass|202\d|auckland|wellington|christchurch|gisborne|wanaka|tauranga|dunedin|hamilton|rotorua|new\s+plymouth|napier|taup[oō]|queenstown|nelson|palmerston\s+north|whang[aā]rei|mount\s+maunganui|mt\.?\s*maunganui|sydney|melbourne|brisbane|perth|adelaide|gold\s+coast|hobart|canberra|newcastle|darwin|geelong|wollongong|byron\s+bay|nz|new\s+zealand|aus|australia)\b/gi;

export function isFestivalAddonOnly(title: string): boolean {
  return FESTIVAL_ADDON_RE.test(title);
}

const FESTIVAL_NAV_NOISE_RE =
  /^(?:artists?|line-?up|tickets?|menu|newsletter|sign up.*|subscribe|privacy.*|contact.*|about.*|terms.*|faq.*|info|stage|stages|schedule|explore|discover|home|news|partners|sponsors|northern bass.*|rhythm.*vines.*|splore.*)$/i;

function cleanHeadingText(raw: string): string {
  return decodeEntities(raw.replace(/&nbsp;/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseLanewayLineupHtml(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<h3[^>]*class="[^"]*lineup_card_name[^"]*"[^>]*>([\s\S]*?)<\/h3>/gi)) {
    const name = cleanHeadingText(m[1]);
    if (name.length >= 2 && name.length <= 60) out.add(name);
  }
  return [...out];
}

export function parseLanewayOfficialPageHtml(
  html: string,
  city: string,
  url: string,
  country: 'NZ' | 'AU' = 'AU',
): ScrapedConcert | null {
  const lineup = parseLanewayLineupHtml(html);
  if (lineup.length === 0) return null;

  const metaDesc =
    /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']|<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i.exec(
      html,
    );
  const desc = decodeEntities(metaDesc?.[1] || metaDesc?.[2] || '');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const searchBlob = `${desc} ${decodeEntities(titleMatch?.[1] || '')}`;

  const dateMatch = /(\d{1,2}\s+[A-Za-z]{3,9}\s+202\d)/.exec(searchBlob);
  const eventDate = dateMatch ? parseHumanDateToIso(dateMatch[1]) : null;
  if (!eventDate) return null;

  const venueMatch = /at\s+([^.<"]+?)\s+on\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|\d{1,2})/i.exec(desc);
  const venue = venueMatch ? decodeEntities(venueMatch[1].trim()) : `${city} Venue`;
  const year = eventDate.slice(0, 4);
  const title = `Laneway Festival ${city} ${year}`;
  const region = country === 'AU' ? inferAuState(city) : inferNzRegion(city);

  let imageUrl = extractOgImage(html);
  if (!imageUrl) {
    const cdnCandidates = [
      ...new Set(
        [
          ...html.matchAll(
            /https:\/\/cdn\.prod\.website-files\.com\/[^"'\s<>]+\.(?:avif|webp|jpe?g|png)(?:\?[^"'\s<>]*)?/gi,
          ),
        ]
          .map((m) => decodeEntities(m[0]))
          .filter((u) => !/(?:favicon|webclip)/i.test(u)),
      ),
    ];
    imageUrl =
      cdnCandidates.find((u) => /-p-(?:500|800)\./i.test(u)) ||
      cdnCandidates[0] ||
      null;
  }

  return {
    id: getFestivalDedupeId(title, eventDate, city) || concertDedupeId(eventDate, venue, title),
    title,
    lineup_text: lineup.join(', ').slice(0, 2000),
    venue,
    city,
    region,
    event_date: eventDate,
    event_time: null,
    ticket_url: url,
    source: 'laneway',
    image_url: imageUrl,
    country,
  };
}

const MFA_COLLECTION_ID = '5d4522775fb5b6000175ac0f';

/**
 * Parse Music Festivals Australia monthly Squarespace calendar JSON
 * (`/api/open/GetItemsByMonth?month=MM-YYYY&collectionId=5d4522775fb5b6000175ac0f`).
 */
export function parseMusicFestivalsAustraliaJson(payload: unknown): ScrapedConcert[] {
  if (!Array.isArray(payload)) return [];
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();

  for (const raw of payload) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as {
      title?: string;
      fullUrl?: string;
      assetUrl?: string;
      structuredContent?: { startDate?: number };
      startDate?: number;
      location?: { addressTitle?: string; addressLine1?: string; addressLine2?: string };
    };
    const title = typeof item.title === 'string' ? decodeEntities(item.title).trim() : '';
    const startMs =
      typeof item.structuredContent?.startDate === 'number'
        ? item.structuredContent.startDate
        : typeof item.startDate === 'number'
          ? item.startDate
          : null;
    if (!title || !startMs) continue;

    const dt = new Date(startMs);
    if (Number.isNaN(dt.getTime())) continue;
    const eventDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(dt);

    const loc = item.location || {};
    const addrTitle = typeof loc.addressTitle === 'string' ? decodeEntities(loc.addressTitle).trim() : '';
    const addrLine1 = typeof loc.addressLine1 === 'string' ? decodeEntities(loc.addressLine1).trim() : '';
    const addrLine2 = typeof loc.addressLine2 === 'string' ? decodeEntities(loc.addressLine2).trim() : '';
    const locText = [addrTitle, addrLine1, addrLine2].filter(Boolean).join(' ');

    const city =
      normalizeAuCity(inferAuCityFromText(locText) || addrLine2 || addrLine1 || addrTitle || 'Australia') ||
      'Australia';
    const region = inferAuState(city, locText);
    const venue =
      addrTitle || addrLine1 || (city !== 'Australia' ? `${city} Festival` : 'Australian Festival');

    const fullUrl = typeof item.fullUrl === 'string' ? item.fullUrl.trim() : '';
    const ticketUrl = fullUrl
      ? fullUrl.startsWith('http')
        ? fullUrl
        : `https://musicfestivalsaustralia.com${fullUrl}`
      : 'https://musicfestivalsaustralia.com/tour-dates';

    const rawAsset = typeof item.assetUrl === 'string' ? item.assetUrl.trim() : '';
    const imageUrl = rawAsset.startsWith('http') && !rawAsset.endsWith('/') ? rawAsset : null;

    const id =
      getFestivalDedupeId(title, eventDate, city) ||
      `festival:${eventDate.slice(0, 4)}:${normalizedText(city).replace(/\s+/g, '-') || 'au'}:${normalizedText(title).replace(/\s+/g, '-').slice(0, 60)}`;
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'musicfestivalsaustralia',
      image_url: imageUrl,
      country: 'AU',
    });
  }
  return out;
}

export function parseRhythmAndVinesLineupHtml(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/class="[^"]*r-v-library--artist-tile_overlay[^"]*"[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/gi)) {
    const name = cleanHeadingText(m[1]);
    if (name.length >= 2 && name.length <= 50 && !FESTIVAL_NAV_NOISE_RE.test(name)) out.add(name);
  }
  if (out.size > 0) return [...out];
  for (const m of html.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)) {
    const name = cleanHeadingText(m[1]);
    if (name.length >= 2 && name.length <= 45 && !FESTIVAL_NAV_NOISE_RE.test(name)) out.add(name);
  }
  return [...out];
}

export function parseNorthernBassLineupHtml(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/gi)) {
    const name = cleanHeadingText(m[1]);
    if (name.length >= 2 && name.length <= 50 && !FESTIVAL_NAV_NOISE_RE.test(name)) out.add(name);
  }
  return [...out];
}

export function parseSploreLineupHtml(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/gi)) {
    const raw = cleanHeadingText(m[1]);
    for (const part of raw.split('◆')) {
      const cleaned = part.replace(/\b(?:[A-Z]\s+){3,}[A-Z]\b/g, (seq) => seq.replace(/\s+/g, '')).trim();
      if (cleaned.length >= 2 && cleaned.length <= 50 && !FESTIVAL_NAV_NOISE_RE.test(cleaned)) {
        out.add(cleaned);
      }
    }
  }
  return [...out];
}

export function parseGenericFestivalLineupHtml(html: string): string[] {
  const out = new Set<string>();
  const capped = html.length > 350_000 ? html.slice(0, 350_000) : html;
  for (const m of capped.matchAll(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/gi)) {
    const name = cleanHeadingText(m[1]);
    if (name.length >= 2 && name.length <= 50 && !FESTIVAL_NAV_NOISE_RE.test(name)) out.add(name);
  }
  return [...out];
}

const AU_FESTIVAL_LINEUP_SOURCES: Array<{
  slugMatch: string;
  cityMatch?: string;
  url: string;
  parser: (html: string) => string[];
}> = [
  {
    slugMatch: 'laneway',
    cityMatch: 'sydney',
    url: 'https://www.lanewayfestival.com/sydney/lineup',
    parser: parseLanewayLineupHtml,
  },
  {
    slugMatch: 'laneway',
    cityMatch: 'melbourne',
    url: 'https://www.lanewayfestival.com/melbourne/lineup',
    parser: parseLanewayLineupHtml,
  },
  {
    slugMatch: 'laneway',
    cityMatch: 'brisbane',
    url: 'https://www.lanewayfestival.com/brisbane/lineup',
    parser: parseLanewayLineupHtml,
  },
  {
    slugMatch: 'good-things',
    url: 'https://www.goodthingsfestival.com.au/lineup',
    parser: parseGenericFestivalLineupHtml,
  },
  {
    slugMatch: 'knotfest',
    url: 'https://knotfest.com/australia/',
    parser: parseGenericFestivalLineupHtml,
  },
  {
    slugMatch: 'spilt-milk',
    url: 'https://spilt-milk.com.au/',
    parser: parseGenericFestivalLineupHtml,
  },
  {
    slugMatch: 'listen-out',
    url: 'https://www.listenout.com.au/',
    parser: parseGenericFestivalLineupHtml,
  },
  {
    slugMatch: 'beyond-the-valley',
    url: 'https://www.beyondthevalley.com.au/lineup',
    parser: parseGenericFestivalLineupHtml,
  },
  {
    slugMatch: 'pitch',
    url: 'https://www.pitchfestival.com.au/lineup',
    parser: parseGenericFestivalLineupHtml,
  },
  {
    slugMatch: 'ultra-australia',
    url: 'https://ultraaustralia.com/lineup/',
    parser: parseGenericFestivalLineupHtml,
  },
];

const NZ_FESTIVAL_LINEUP_SOURCES: Array<{
  slugMatch: string;
  cityMatch?: string;
  url: string;
  parser: (html: string) => string[];
}> = [
  {
    slugMatch: 'laneway',
    cityMatch: 'auckland',
    url: 'https://www.lanewayfestival.com/auckland/lineup',
    parser: parseLanewayLineupHtml,
  },
  {
    slugMatch: 'rhythm-and-vines',
    url: 'https://www.rhythmandvines.co.nz/artists',
    parser: parseRhythmAndVinesLineupHtml,
  },
  {
    slugMatch: 'northern-bass',
    url: 'https://northernbass.co.nz/lineup',
    parser: parseNorthernBassLineupHtml,
  },
  {
    slugMatch: 'splore',
    url: 'https://www.splore.net/music-programme',
    parser: parseSploreLineupHtml,
  },
];

export interface OfficialNzFestivalSpec {
  slugMatch: string;
  title: string;
  url: string;
  ticketUrl: string;
  city: string;
  venue: string;
  startMonthDay: string;
  endMonthDay: string;
  endNextYear?: boolean;
  parser?: (html: string) => string[];
}

export const OFFICIAL_NZ_FESTIVAL_SOURCES: OfficialNzFestivalSpec[] = [
  {
    slugMatch: 'rhythm-and-vines',
    title: 'Rhythm & Vines',
    url: 'https://www.rhythmandvines.co.nz/artists',
    ticketUrl: 'https://www.rhythmandvines.co.nz/',
    city: 'Gisborne',
    venue: 'Waiohika Estate',
    startMonthDay: '12-29',
    endMonthDay: '12-31',
    parser: parseRhythmAndVinesLineupHtml,
  },
  {
    slugMatch: 'northern-bass',
    title: 'Northern Bass',
    url: 'https://northernbass.co.nz/lineup',
    ticketUrl: 'https://northernbass.co.nz/',
    city: 'Mangawhai',
    venue: 'Worsfold Farm',
    startMonthDay: '12-29',
    endMonthDay: '12-31',
    parser: parseNorthernBassLineupHtml,
  },
  {
    slugMatch: 'rhythm-and-alps',
    title: 'Rhythm & Alps',
    url: 'https://rhythmandalps.co.nz/lineup/',
    ticketUrl: 'https://rhythmandalps.co.nz/',
    city: 'Wanaka',
    venue: 'Cardrona Valley',
    startMonthDay: '12-29',
    endMonthDay: '12-31',
    parser: parseGenericFestivalLineupHtml,
  },
  {
    slugMatch: 'aum',
    title: "Aum New Year's Eve Festival",
    url: 'https://www.aum.co.nz/',
    ticketUrl: 'https://www.aum.co.nz/',
    city: 'Auckland',
    venue: 'South Head',
    startMonthDay: '12-30',
    endMonthDay: '01-02',
    endNextYear: true,
  },
  {
    slugMatch: 'highlife',
    title: 'Highlife NYE',
    url: 'https://highlife.co.nz/',
    ticketUrl: 'https://highlife.co.nz/',
    city: 'Auckland',
    venue: 'Matakana',
    startMonthDay: '12-31',
    endMonthDay: '12-31',
  },
  {
    slugMatch: 'matakanarama',
    title: 'Matakanarama',
    url: 'https://matakanarama.co.nz/',
    ticketUrl: 'https://matakanarama.co.nz/',
    city: 'Matakana',
    venue: 'Matakana Country Park',
    startMonthDay: '12-30',
    endMonthDay: '12-31',
  },
];

/**
 * Create a canonical NZ festival card directly from an official festival page.
 * Avoids copyright footer years and keeps multi-day festivals visible through `endDate`.
 */
export function parseOfficialNzFestivalPageHtml(
  html: string,
  spec: OfficialNzFestivalSpec,
  todayIso: string,
): ScrapedConcert | null {
  if (!html) return null;
  const capped = html.length > 350_000 ? html.slice(0, 350_000) : html;

  const detectedYears = new Set<number>();
  let explicitStartDate: string | null = null;
  let explicitEndDate: string | null = null;

  const visibleText = capped
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  // 1. Explicit date range in visible text (e.g. "30-31 DEC 2026" or "Dec 29-31, 2027")
  const months: Record<string, string> = {
    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    oct: '10',
    nov: '11',
    dec: '12',
  };
  const dmyRange =
    /\b(\d{1,2})\s*(?:[-–—&]\s*(\d{1,2}))?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(202\d)\b/i.exec(
      visibleText,
    );
  const mdyRange =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\s*(?:[-–—&]\s*(\d{1,2}))?,?\s+(202\d)\b/i.exec(
      visibleText,
    );
  if (dmyRange) {
    const mm = months[dmyRange[3].slice(0, 3).toLowerCase()];
    const yy = Number(dmyRange[4]);
    if (mm) {
      detectedYears.add(yy);
      explicitStartDate = `${yy}-${mm}-${dmyRange[1].padStart(2, '0')}`;
      explicitEndDate = `${yy}-${mm}-${(dmyRange[2] || dmyRange[1]).padStart(2, '0')}`;
    }
  } else if (mdyRange) {
    const mm = months[mdyRange[1].slice(0, 3).toLowerCase()];
    const yy = Number(mdyRange[4]);
    if (mm) {
      detectedYears.add(yy);
      explicitStartDate = `${yy}-${mm}-${mdyRange[2].padStart(2, '0')}`;
      explicitEndDate = `${yy}-${mm}-${(mdyRange[3] || mdyRange[2]).padStart(2, '0')}`;
    }
  }

  // 2. 4-digit year in <title>, og:title, or og:description
  const titleText = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(capped) || [])[1] || '');
  const ogTitle = decodeEntities(
    (/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i.exec(capped) || [])[1] || '',
  );
  const ogDesc = decodeEntities(
    (/<meta[^>]+property="og:description"[^>]+content="([^"]+)"/i.exec(capped) || [])[1] || '',
  );
  for (const field of [titleText, ogTitle, ogDesc]) {
    for (const m of field.matchAll(/\b(202[6-9])\b/g)) {
      detectedYears.add(Number(m[1]));
    }
  }

  // 3. Artist/lineup URL slugs (e.g. /artists/john-summit-2026 or /2026-artist/)
  for (const m of capped.matchAll(/(?:artists|lineup|event)\/[^"']*-(202[6-9])\b/gi)) {
    detectedYears.add(Number(m[1]));
  }
  for (const m of capped.matchAll(/\/(202[6-9])-artist\b/gi)) {
    detectedYears.add(Number(m[1]));
  }

  // 4. Hero og:image upload path or 2-digit festival code (e.g. nb26, rv27, ra27)
  const imageUrl = extractOgImage(capped);
  if (imageUrl) {
    const uploadYear = /\/uploads\/(202[6-9])\//i.exec(imageUrl);
    if (uploadYear) detectedYears.add(Number(uploadYear[1]));
    const codeYear = /\b(?:nb|rv|ra)(2[6-9])\b/i.exec(imageUrl);
    if (codeYear) detectedYears.add(2000 + Number(codeYear[1]));
  }

  if (detectedYears.size === 0) return null;
  const year = Math.max(...detectedYears);

  const startDate = explicitStartDate || `${year}-${spec.startMonthDay}`;
  const endDate =
    explicitEndDate || (spec.endNextYear ? `${year + 1}-${spec.endMonthDay}` : `${year}-${spec.endMonthDay}`);
  if (endDate < todayIso) return null;

  // Keep ongoing multi-day festivals visible through their final day without a schema change.
  const eventDate = startDate < todayIso && endDate >= todayIso ? endDate : startDate;
  const title = `${spec.title} ${year}`;
  const city = normalizeNzCity(spec.city);
  const region = inferNzRegion(city);
  const lineup = spec.parser ? spec.parser(capped) : [];
  const lineupText = lineup.length > 0 ? lineup.join(', ').slice(0, 2000) : title;
  const id = getFestivalDedupeId(title, startDate, city) || concertDedupeId(eventDate, spec.venue, title);

  return {
    id,
    title,
    lineup_text: lineupText,
    venue: spec.venue,
    city,
    region,
    event_date: eventDate,
    event_time: null,
    ticket_url: spec.ticketUrl,
    source: 'officialfestival',
    image_url: imageUrl,
    country: 'NZ',
  };
}

export interface FestivalInfo {
  id: string;
  festivalTitle: string;
  performer: string | null;
  seasonYear: number;
  slug: string;
}

/**
 * Extract canonical festival ID, base festival title, and optional performer name
 * from titles like:
 * - "Rhythm and Vines 2027 - 3 Day Pass" -> { id: 'festival:2027:gisborne:rhythm-and-vines', festivalTitle: ..., performer: null }
 * - "Finn McColl | TSB Festival of Lights" -> { id: 'festival:2027:new-plymouth:tsb-festival-of-lights', festivalTitle: 'TSB Festival of Lights', performer: 'Finn McColl' }
 * Returns null for normal concerts, sideshows, and afterparties.
 */
const FESTIVAL_VENUE_NAME_RE = /\bfestival\s+(?:hall|theatre|theater|centre|center)\b/gi;

export function extractFestivalInfo(title: string, eventDate: string, city: string): FestivalInfo | null {
  if (FESTIVAL_SIDESHOW_RE.test(title)) return null;
  const titleCheck = title.replace(FESTIVAL_VENUE_NAME_RE, '');
  const isFestival = /\b(?:festival|fest)\b/i.test(titleCheck) || KNOWN_FESTIVAL_RE.test(titleCheck);
  if (!isFestival) return null;

  let festivalTitle = title.trim();
  let performer: string | null = null;

  // Handle "<Performer> | <Festival>" or "<Festival> | <Performer>" multi-slot listings
  const parts = title
    .split(/\s*\|\s*|\s+[–—-]\s+|\s+@\s+|\s+at\s+|:\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const festIdx = parts.findIndex((p) => {
      const pCheck = p.replace(FESTIVAL_VENUE_NAME_RE, '');
      return /\b(?:festival|fest)\b/i.test(pCheck) || KNOWN_FESTIVAL_RE.test(pCheck);
    });
    if (festIdx >= 0) {
      const others = parts.filter((_, i) => i !== festIdx);
      const performerParts = others
        .filter((p) => {
          const stripped = p.replace(FESTIVAL_CLUTTER_RE, ' ').replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ');
          return normalizedText(stripped).length >= 2;
        })
        .map((p) =>
          p
            .replace(/^(?:featuring|feat\.?|ft\.?|with|starring|presents)\s+/i, '')
            .replace(/\s+(?:and|&|\+)\s+more$/i, '')
            .trim(),
        )
        .filter((p) => normalizedText(p).length >= 2);
      if (performerParts.length > 0) {
        festivalTitle = parts[festIdx];
        performer = performerParts.join(', ');
      }
    }
  }

  const base = festivalTitle
    .replace(/&/g, ' and ')
    .replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ')
    .replace(FESTIVAL_CLUTTER_RE, ' ');
  const slug = normalizedText(base)
    .split(' ')
    .filter(Boolean)
    .slice(0, 6)
    .join('-')
    .replace(/^ministry-of-sound-testament$/, 'mos-testament');
  if (!slug) return null;

  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(eventDate);
  let seasonYear = dm ? Number(dm[1]) : new Date().getUTCFullYear();
  if (dm) {
    const month = Number(dm[2]);
    const day = Number(dm[3]);
    // Group NYE multi-day festivals (Dec 26-31 + Jan 1+) under the new year season
    if (month === 12 && day >= 26) seasonYear += 1;
  }

  const citySlug = normalizedText(city).replace(/\s+/g, '-') || 'nz';
  return {
    id: `festival:${seasonYear}:${citySlug}:${slug}`.slice(0, 120),
    festivalTitle,
    performer,
    seasonYear,
    slug,
  };
}

/**
 * Canonicalize multi-day / multi-tier / multi-source festival listings into one ID
 * so every tracked artist performing at a festival merges onto a single card.
 * Returns null for normal concerts, sideshows, and afterparties.
 */
export function getFestivalDedupeId(title: string, eventDate: string, city: string): string | null {
  return extractFestivalInfo(title, eventDate, city)?.id ?? null;
}

function festivalTitleNoiseScore(title: string): number {
  const matches = title.match(/\b(?:\d+\s*[- ]?\s*day\s+pass|day\s+\d+|vip|ga|general\s+admission|camping|glamping|early\s+bird|pre[- ]?sale|presale|tickets?|pass|friday|saturday|sunday)\b/gi);
  return matches ? matches.length : 0;
}

function preferCleanerFestivalTitle(a: string, b: string): string {
  const scoreA = festivalTitleNoiseScore(a);
  const scoreB = festivalTitleNoiseScore(b);
  if (scoreA !== scoreB) return scoreA < scoreB ? a : b;
  return a.length <= b.length ? a : b;
}

const OPENER_INDICATOR_RE = /\s(?:\+|with|w\/|feat\.?|ft\.?|special\s+guests?|supports?|&)\s/i;

function concertTitleRichnessScore(title: string): number {
  let score = 0;
  if (OPENER_INDICATOR_RE.test(title)) score += 2;
  const segments = title
    .split(/\s*(?:\+|,|\/|\s+with\s+|\s+w\/\s+|\s+&\s+|\s+feat\.?\s+|\s+ft\.?\s+)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length > 1) score += segments.length - 1;
  return score;
}

/**
 * Prefer concert titles that include openers/support acts over headliner-only titles.
 */
export function preferRicherConcertTitle(a: string, b: string): string {
  const scoreA = concertTitleRichnessScore(a);
  const scoreB = concertTitleRichnessScore(b);
  if (scoreA !== scoreB) return scoreA > scoreB ? a : b;
  return a.length >= b.length ? a : b;
}

function isTitleOnlyLineup(lineup: string, title: string): boolean {
  const l = normalizedText(lineup);
  return !l || l === normalizedText(title);
}

function mergeNormalConcertLineup(
  prevLineup: string,
  prevTitle: string,
  nextLineup: string,
  nextTitle: string,
  chosenTitle: string,
): string {
  const prevIsTitle = isTitleOnlyLineup(prevLineup, prevTitle);
  const nextIsTitle = isTitleOnlyLineup(nextLineup, nextTitle);
  if (prevIsTitle && nextIsTitle) return chosenTitle.slice(0, 2000);
  if (prevIsTitle) return nextLineup.slice(0, 2000);
  if (nextIsTitle) return prevLineup.slice(0, 2000);
  return mergeLineupText(prevLineup, nextLineup);
}

function mergeLineupText(a: string, b: string): string {
  const left = a.trim();
  const right = b.trim();
  if (!left) return right.slice(0, 2000);
  if (!right) return left.slice(0, 2000);
  const splitParts = (s: string) =>
    s
      .split(/\s*(?:,|·|\n)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const part of [...splitParts(left), ...splitParts(right)]) {
    const key = normalizedText(part);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(part);
  }
  return merged.join(', ').slice(0, 2000);
}

function stripTitleFromLineup(lineup: string, title: string): string {
  const titleNorm = normalizedText(title);
  const parts = lineup
    .split(/\s*(?:,|·|\n)\s*/)
    .map((p) => p.trim())
    .filter((p) => p && normalizedText(p) !== titleNorm);
  return parts.join(', ').slice(0, 2000);
}

export function isNonConcertEvent(title: string, source: ScrapedConcert['source']): boolean {
  if (NON_CONCERT_RE.test(title)) return true;
  if (isFestivalAddonOnly(title)) return true;
  if (
    (source === 'edenpark' ||
      source === 'aucklandstadiums' ||
      source === 'sparkarena' ||
      source === 'skystadium' ||
      source === 'trustsarena' ||
      source === 'dunedinvenues') &&
    STADIUM_MATCHUP_RE.test(title)
  ) {
    return true;
  }
  return false;
}

const NZ_SUBURB_TO_CITY: Array<{ city: string; re: RegExp }> = [
  {
    city: 'Auckland',
    re: /^(?:avondale|newton|ponsonby|kingsland|morningside|newmarket|mount\s+eden|mt\.?\s*eden|parnell|grey\s+lynn|takapuna|onehunga|henderson|devonport|epsom|eden\s+terrace|grafton|freemans\s+bay|st\.?\s*lukes)$/i,
  },
  {
    city: 'Wellington',
    re: /^(?:newtown|te\s+aro|petone|lower\s+hutt|upper\s+hutt|porirua)$/i,
  },
  {
    city: 'Christchurch',
    re: /^(?:lyttelton|sydenham|addington|riccarton|sumner)$/i,
  },
];

export function normalizeNzCity(rawCity: string): string {
  const trimmed = rawCity.trim();
  if (!trimmed) return '';
  for (const entry of NZ_SUBURB_TO_CITY) {
    if (entry.re.test(trimmed)) return entry.city;
  }
  return trimmed;
}

export function inferNzRegion(city: string): string {
  const norm = normalizedText(normalizeNzCity(city));
  if (!norm) return 'North Island';
  for (const c of NORTH_ISLAND_CITIES) {
    if (norm.includes(c)) return 'North Island';
  }
  return 'South Island / Other';
}

const AU_SUBURB_TO_CITY: Array<{ city: string; re: RegExp }> = [
  {
    city: 'Melbourne',
    re: /^(?:fitzroy|collingwood|richmond|st\.?\s*kilda|brunswick|footscray|south\s+yarra|northcote|abbotsford|cremorne|thornbury|prahran|windsor|carlton|coburg|moonee\s+ponds|flemington|melbourne\s+cbd|docklands|southbank|kensington)$/i,
  },
  {
    city: 'Sydney',
    re: /^(?:newtown|marrickville|enmore|surry\s+hills|moore\s+park|parramatta|alexandria|chippendale|darlinghurst|redfern|camperdown|potts\s+point|kings\s+cross|bondi|manly|sydney\s+olympic\s+park|homebush|rozelle|balmain|leichhardt|sydney\s+cbd|barangaroo|pyrmont)$/i,
  },
  {
    city: 'Brisbane',
    re: /^(?:fortitude\s+valley|west\s+end|south\s+bank|bowen\s+hills|newstead|milton|woolloongabba|paddington|teneriffe|brisbane\s+cbd)$/i,
  },
  {
    city: 'Perth',
    re: /^(?:fremantle|northbridge|subiaco|leederville|mount\s+lawley|mt\.?\s*lawley|burswood|claremont|perth\s+cbd|scarborough)$/i,
  },
  {
    city: 'Adelaide',
    re: /^(?:hindmarsh|bowden|norwood|thebarton|adelaide\s+cbd|glenelg|port\s+adelaide)$/i,
  },
  {
    city: 'Hobart',
    re: /^(?:north\s+hobart|moonah|macquarie\s+point|hobart\s+cbd|battery\s+point)$/i,
  },
  {
    city: 'Canberra',
    re: /^(?:braddon|fyshwick|belconnen|woden|dickson|canberra\s+cbd|civic)$/i,
  },
  {
    city: 'Gold Coast',
    re: /^(?:surfers\s+paradise|broadbeach|burleigh\s+heads|burleigh|miami|coolangatta|southport|robina|carrara)$/i,
  },
  {
    city: 'Newcastle',
    re: /^(?:wickham|hamilton|mayfield|charlestown|newcastle\s+west|islington|merewether)$/i,
  },
  {
    city: 'Darwin',
    re: /^(?:parap|fannie\s+bay|mindil\s+beach|darwin\s+cbd)$/i,
  },
];

export function normalizeAuCity(rawCity: string): string {
  const cleaned = rawCity
    .trim()
    .replace(/,?\s+\b(?:NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b(?:\s+\d{4})?$/i, '')
    .replace(/,?\s+\bAustralia\b$/i, '')
    .replace(/,?\s+\d{4}$/, '')
    .trim();
  if (!cleaned) return '';
  for (const entry of AU_SUBURB_TO_CITY) {
    if (entry.re.test(cleaned)) return entry.city;
  }
  return cleaned;
}

const AU_CITY_TO_STATE: Array<{ state: string; re: RegExp }> = [
  { state: 'VIC', re: /\b(?:melbourne|geelong|bendigo|ballarat|torquay|lorne|meredith|fitzroy|collingwood|northcote|st\.?\s*kilda|brunswick|richmond)\b/i },
  { state: 'NSW', re: /\b(?:sydney|newcastle|wollongong|byron\s+bay|gosford|coffs\s+harbour|hunter\s+valley|pokolbin|newtown|marrickville|enmore|surry\s+hills|moore\s+park|parramatta)\b/i },
  { state: 'QLD', re: /\b(?:brisbane|gold\s+coast|sunshine\s+coast|maroochydore|noosa|cairns|townsville|toowoomba|fortitude\s+valley|west\s+end|broadbeach|surfers\s+paradise|burleigh)\b/i },
  { state: 'WA', re: /\b(?:perth|fremantle|northbridge|subiaco|leederville|margaret\s+river|bunbury|mandurah|broome)\b/i },
  { state: 'SA', re: /\b(?:adelaide|hindmarsh|bowden|norwood|thebarton|barossa|mclaren\s+vale|glenelg)\b/i },
  { state: 'TAS', re: /\b(?:hobart|launceston|devonport|north\s+hobart|moonah)\b/i },
  { state: 'ACT', re: /\b(?:canberra|braddon|fyshwick|belconnen)\b/i },
  { state: 'NT', re: /\b(?:darwin|alice\s+springs)\b/i },
];

export function inferAuState(city: string, fallbackText = ''): string {
  const norm = normalizeAuCity(city);
  for (const entry of AU_CITY_TO_STATE) {
    if (entry.re.test(norm) || entry.re.test(city)) return entry.state;
  }
  const explicit = /\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/i.exec(`${city} ${fallbackText}`);
  if (explicit) return explicit[1].toUpperCase();
  return 'NSW';
}

const AU_CITY_NAMES: Array<{ label: string; re: RegExp }> = [
  { label: 'Melbourne', re: /\b(?:melbourne|fitzroy|collingwood|northcote|st\.?\s*kilda|brunswick|footscray)\b/i },
  { label: 'Sydney', re: /\b(?:sydney|enmore|newtown|marrickville|surry\s+hills|moore\s+park|parramatta)\b/i },
  { label: 'Brisbane', re: /\b(?:brisbane|fortitude\s+valley|west\s+end|bowen\s+hills)\b/i },
  { label: 'Perth', re: /\b(?:perth|fremantle|northbridge|subiaco|leederville)\b/i },
  { label: 'Adelaide', re: /\b(?:adelaide|hindmarsh|thebarton|bowden|norwood)\b/i },
  { label: 'Gold Coast', re: /\bgold\s+coast\b/i },
  { label: 'Hobart', re: /\bhobart\b/i },
  { label: 'Canberra', re: /\bcanberra\b/i },
  { label: 'Newcastle', re: /\bnewcastle\b/i },
  { label: 'Darwin', re: /\bdarwin\b/i },
  { label: 'Wollongong', re: /\bwollongong\b/i },
  { label: 'Geelong', re: /\bgeelong\b/i },
  { label: 'Byron Bay', re: /\bbyron\s+bay\b/i },
];

export function inferAuCityFromText(text: string): string | null {
  for (const c of AU_CITY_NAMES) {
    if (c.re.test(text)) return c.label;
  }
  return null;
}

export function concertDedupeId(date: string, venue: string, title: string): string {
  const cleanVenue = normalizedText(venue)
    .replace(/^the\s+/, '')
    .replace(/\s+the\s+venue\b/, '')
    .split(' ')
    .slice(0, 2)
    .join('-');
  const firstWord = normalizedText(title).split(' ')[0] || 'show';
  return `${date}:${cleanVenue || 'nz'}:${firstWord}`.slice(0, 120);
}

/**
 * Parse Under The Radar's AJAX gig-guide HTML (`<div class="vevent">`).
 */
export function parseUtrHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('<div class="vevent">').slice(1);

  for (const block of blocks) {
    const dateMatch = /<span class="dtstart"[^>]*>(\d{4}-\d{2}-\d{2})<\/span>/i.exec(block);
    const titleMatch = /<div class="gig-title">\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!dateMatch || !titleMatch) continue;

    const eventDate = dateMatch[1];
    const timeMatch = /<span class="value-title"[^>]*title="\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/i.exec(block);
    const href = titleMatch[1].trim();
    const title = decodeEntities(titleMatch[2].replace(/<[^>]+>/g, ''));
    const venueMatch = /<span class="fn org">([\s\S]*?)<\/span>/i.exec(block);
    const cityMatch = /<span class="locality">([\s\S]*?)<\/span>/i.exec(block);
    const imgMatch = /data-original="([^"]+)"/i.exec(block);

    const venue = venueMatch ? decodeEntities(venueMatch[1]) : 'NZ Venue';
    const city = normalizeNzCity(cityMatch ? decodeEntities(cityMatch[1]) : 'Auckland');
    const ticketUrl = href.startsWith('http') ? href : `https://www.undertheradar.co.nz${href}`;

    out.push({
      id: concertDedupeId(eventDate, venue, title),
      title,
      lineup_text: title,
      venue,
      city,
      region: inferNzRegion(city),
      event_date: eventDate,
      event_time: timeMatch ? timeMatch[1] : null,
      ticket_url: ticketUrl,
      source: 'undertheradar',
      image_url: imgMatch ? decodeEntities(imgMatch[1]) : null,
    });
  }
  return out;
}

/**
 * Parse Powerstation's `/shows/coming` HTML (`<li class="show">`).
 */
export function parsePowerstationHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('<li class="show">').slice(1);

  for (const block of blocks) {
    const titleMatch = /<h2>([\s\S]*?)<\/h2>/i.exec(block);
    const dateMatch = /<time[^>]*datetime="(\d{4}-\d{2}-\d{2})/i.exec(block);
    const linkMatch = /<a[^>]*href="(\/shows\/[^"]+)"/i.exec(block);
    if (!titleMatch || !dateMatch || !linkMatch) continue;

    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ''));
    const eventDate = dateMatch[1];
    const ticketUrl = `https://www.powerstation.net.nz${linkMatch[1].trim()}`;
    const imgMatch = /srcset="([^"\s]+)/i.exec(block) || /src="(\/sites\/default\/files\/[^"]+)"/i.exec(block);
    const imageUrl = imgMatch
      ? imgMatch[1].startsWith('http')
        ? imgMatch[1]
        : `https://www.powerstation.net.nz${imgMatch[1]}`
      : null;

    out.push({
      id: concertDedupeId(eventDate, 'Powerstation', title),
      title,
      lineup_text: title,
      venue: 'Powerstation',
      city: 'Auckland',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'powerstation',
      image_url: imageUrl,
    });
  }
  return out;
}

const NZ_CITY_NAMES: Array<{ label: string; re: RegExp }> = [
  { label: 'Rotorua', re: /\brotorua\b/i },
  { label: 'Taupo', re: /\btaup[oō]\b/i },
  { label: 'Whangarei', re: /\bwhang[aā]rei\b/i },
  { label: 'Gisborne', re: /\bgisborne\b/i },
  { label: 'Queenstown', re: /\bqueenstown\b/i },
  { label: 'Wanaka', re: /\bw[aā]naka\b/i },
  { label: 'Nelson', re: /\bnelson\b/i },
  { label: 'Palmerston North', re: /\bpalmerston[\s-]+north\b/i },
  { label: 'Invercargill', re: /\binvercargill\b/i },
  { label: 'New Plymouth', re: /\bnew[\s-]+plymouth\b/i },
  { label: 'Napier', re: /\bnapier\b/i },
  { label: 'Hastings', re: /\bhastings\b/i },
  { label: 'Hamilton', re: /\bhamilton\b/i },
  { label: 'Mount Maunganui', re: /\bmount[\s-]+maunganui\b|\bmt\.?\s*maunganui\b/i },
  { label: 'Tauranga', re: /\btauranga\b/i },
  { label: 'Dunedin', re: /\bdunedin\b/i },
  { label: 'Christchurch', re: /\bchristchurch\b/i },
  { label: 'Wellington', re: /\bwellington\b/i },
  { label: 'Auckland', re: /\bauckland\b/i },
];

export function inferNzCityFromText(text: string): string | null {
  for (const c of NZ_CITY_NAMES) {
    if (c.re.test(text)) return c.label;
  }
  return null;
}

function inferEventfindaCity(venue: string, href: string, defaultCity: string): string {
  const fromVenue = inferNzCityFromText(venue);
  if (fromVenue) return fromVenue;
  const hrefLower = href.replace(/[-_/]/g, ' ');
  const fromHref = inferNzCityFromText(hrefLower);
  if (fromHref) return fromHref;
  return defaultCity;
}

/**
 * Parse Eventfinda NZ/AU gig-guide cards (`class="card h-event`).
 */
export function parseEventfindaHtml(
  html: string,
  defaultCity = 'Auckland',
  country: 'NZ' | 'AU' = 'NZ',
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('class="card h-event').slice(1);
  const baseUrl = country === 'AU' ? 'https://www.eventfinda.com.au' : 'https://www.eventfinda.co.nz';

  for (const block of blocks) {
    const titleMatch = /<h2 class="card-title[^"]*">\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    const dateMatch = /<span class="value-title"[^>]*title="(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/i.exec(block);
    if (!titleMatch || !dateMatch) continue;

    const href = titleMatch[1].trim();
    const title = decodeEntities(titleMatch[2].replace(/<[^>]+>/g, ''));
    const eventDate = dateMatch[1];
    const eventTime = dateMatch[2] || null;
    const venueMatch = /<a[^>]*class="location"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    const imgMatch = /data-src="([^"]+)"/i.exec(block);
    const catMatch = /<span class="category">([\s\S]*?)<\/span>/i.exec(block);

    const venue = venueMatch ? decodeEntities(venueMatch[1]) : `${defaultCity} Venue`;
    const hrefWords = href.replace(/[-_/]/g, ' ');
    const city =
      country === 'AU'
        ? normalizeAuCity(inferAuCityFromText(venue) || inferAuCityFromText(hrefWords) || defaultCity)
        : normalizeNzCity(inferEventfindaCity(venue, href, defaultCity));
    const region = country === 'AU' ? inferAuState(city, venue) : inferNzRegion(city);
    const ticketUrl = href.startsWith('http') ? href : `${baseUrl}${href}`;

    out.push({
      id: concertDedupeId(eventDate, venue, title),
      title,
      lineup_text: title,
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: eventTime,
      ticket_url: ticketUrl,
      source: 'eventfinda',
      image_url: imgMatch ? decodeEntities(imgMatch[1]) : null,
      category: catMatch ? decodeEntities(catMatch[1]) : null,
      country,
    });
  }
  return out;
}

const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

/**
 * Parse Live Nation NZ venue homepage event cards (Spark Arena, The Tuning Fork).
 */
export function parseLiveNationVenueHtml(
  html: string,
  source: ScrapedConcert['source'],
  venue: string,
  city: string,
  baseUrl: string,
  country: 'NZ' | 'AU' = 'NZ',
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const region = country === 'AU' ? inferAuState(city) : inferNzRegion(city);
  const parts = html.split('href="/all-events/').slice(1);
  for (const part of parts) {
    const endQuote = part.indexOf('"');
    if (endQuote === -1) continue;
    const href = `/all-events/${part.slice(0, endQuote)}`;
    const chunk = part.slice(endQuote, endQuote + 5000);
    const titleMatch = /MuiTypography-header5[^>]*>([\s\S]*?)<\/p>/i.exec(chunk);
    const dateMatch = /MuiTypography-smallParagraph[^>]*>([\s\S]*?)<\/small>/i.exec(chunk);
    if (!titleMatch || !dateMatch) continue;

    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ''));
    const rawDate = decodeEntities(dateMatch[1].replace(/<[^>]+>/g, ''));
    const dm = /(\d{1,2})\s+(?:[–-]\s+\d{1,2}\s+)?([A-Za-z]{3})\s+(\d{4})/.exec(rawDate);
    if (!title || !dm) continue;
    const month = MONTHS[dm[2].toLowerCase()];
    if (!month) continue;
    const eventDate = `${dm[3]}-${month}-${dm[1].padStart(2, '0')}`;
    const id = concertDedupeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);

    const imgMatch = /https:\/\/(?:dynamicmedia|networksites)\.livenationinternational\.com\/[^"&\s?]+/i.exec(chunk);
    const imageUrl = imgMatch ? `${imgMatch[0]}?format=webp&width=480&quality=80` : null;

    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: null,
      ticket_url: `${baseUrl}${href}`,
      source,
      image_url: imageUrl,
      country,
    });
  }
  return out;
}

/**
 * Parse Spark Arena's public homepage event cards (no Ticketmaster API key needed!).
 */
export function parseSparkArenaHtml(html: string): ScrapedConcert[] {
  return parseLiveNationVenueHtml(html, 'sparkarena', 'Spark Arena', 'Auckland', 'https://www.sparkarena.co.nz');
}

/**
 * Parse Muzeek bookinglistjson payloads (used by Meow Nui in Wellington).
 */
export function parseMuzeekEvents(
  payload: unknown,
  defaultVenue: string,
  defaultCity: string,
  source: ScrapedConcert['source'],
  fallbackUrl: string,
): ScrapedConcert[] {
  const results = (payload as { results?: Array<Record<string, unknown>> } | null)?.results || [];
  const out: ScrapedConcert[] = [];

  for (const item of results) {
    const title = decodeEntities(String(item.title || ''));
    const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(String(item.date || ''));
    if (!title || !dateMatch) continue;

    const eventDate = dateMatch[1];
    const venue = decodeEntities(String(item.location || defaultVenue)) || defaultVenue;
    const city = decodeEntities(String(item.address_city || item.city || defaultCity)) || defaultCity;
    const ticketUrls = Array.isArray(item.event_ticket_urls) ? item.event_ticket_urls : [];
    const firstTicketObj = ticketUrls[0] as Record<string, unknown> | undefined;
    const ticketUrl = String(
      firstTicketObj?.url ||
        item.ticketlink ||
        item.publiclink ||
        (item.link ? `https://muzeek.com/events/${String(item.link)}` : fallbackUrl),
    ).trim();
    const flyer = typeof item.flyer === 'string' && item.flyer.startsWith('http') ? item.flyer : null;

    out.push({
      id: concertDedupeId(eventDate, venue, title),
      title,
      lineup_text: title,
      venue,
      city,
      region: inferNzRegion(city),
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl || fallbackUrl,
      source,
      image_url: flyer,
    });
  }
  return out;
}

/**
 * Parse Totara Street (Mount Maunganui / Tauranga) `/events` HTML.
 * Note: Totara Street's CMS outputs `datetime="2027-00-02"` with month `00`,
 * so we always parse the visible `<span class="date">02 Jan 2027</span>`.
 */
export function parseTotaraStreetHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('class="item-image-wrap"').slice(1);

  for (const rawBlock of blocks) {
    const startIdx = Math.max(0, rawBlock.length - 0);
    void startIdx;
    const linkMatch =
      /<a[^>]*href="(https?:\/\/totarastreet\.co\.nz\/events\/[^"]+|\/events\/[^"]+)"/i.exec(rawBlock);
    const titleMatch =
      /<img[^>]*alt="([^"]+)"/i.exec(rawBlock) || /<(?:h2|h3|h4)[^>]*>([\s\S]*?)<\/(?:h2|h3|h4)>/i.exec(rawBlock);
    const dateMatch = /<span class="date">(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(202\d)<\/span>/i.exec(rawBlock);
    if (!titleMatch || !dateMatch) continue;

    const month = MONTHS[dateMatch[2].toLowerCase()];
    if (!month) continue;
    const eventDate = `${dateMatch[3]}-${month}-${dateMatch[1].padStart(2, '0')}`;
    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ''));
    if (!title) continue;

    const href = linkMatch ? linkMatch[1].trim() : '/events';
    const ticketUrl = href.startsWith('http') ? href : `https://totarastreet.co.nz${href}`;
    const imgMatch = /<img[^>]*src="([^"]+)"/i.exec(rawBlock);
    const rawImg = imgMatch ? decodeEntities(imgMatch[1]) : null;
    const imageUrl = rawImg
      ? rawImg.startsWith('http')
        ? rawImg
        : `https://totarastreet.co.nz${rawImg.startsWith('/') ? '' : '/'}${rawImg}`
      : null;

    out.push({
      id: concertDedupeId(eventDate, 'Totara Street', title),
      title,
      lineup_text: title,
      venue: 'Totara Street',
      city: 'Mount Maunganui',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'totarastreet',
      image_url: imageUrl,
    });
  }
  return out;
}

const DUNEDIN_SPORT_CATEGORIES = new Set([
  'cricket',
  'rugby',
  'football',
  'netball',
  'basketball',
  'sport',
  'sports',
  'league',
]);

const DUNEDIN_VENUE_NAMES: Record<string, string> = {
  'forsyth-barr-stadium': 'Forsyth Barr Stadium',
  'dunedin-town-hall': 'Dunedin Town Hall',
  'regent-theatre': 'Regent Theatre',
  'glenroy-auditorium': 'Glenroy Auditorium',
  'dunedin-centre': 'Dunedin Centre',
};

function formatDunedinVenueSlug(slug: string): string {
  const key = slug.trim().toLowerCase();
  if (!key) return 'Dunedin Venue';
  if (DUNEDIN_VENUE_NAMES[key]) return DUNEDIN_VENUE_NAMES[key];
  return key
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Parse Dunedin Venues (`dunedinvenues.co.nz/events`) Next.js RSC embedded events JSON.
 */
export function parseDunedinVenuesHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const escapedMarker = '\\"events\\":[{';
  const plainMarker = '"events":[{';
  const isEscaped = html.includes(escapedMarker);
  const marker = isEscaped ? escapedMarker : plainMarker;
  const start = html.indexOf(marker);
  if (start === -1) return out;

  const source = isEscaped ? html.slice(start + marker.length - 2).replace(/\\"/g, '"').replace(/\\\\/g, '\\') : html.slice(start + marker.length - 2);
  let depth = 0;
  let inStr = false;
  let esc = false;
  let end = -1;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end === -1) return out;

  let events: Array<Record<string, unknown>>;
  try {
    events = JSON.parse(source.slice(0, end)) as Array<Record<string, unknown>>;
  } catch {
    return out;
  }

  for (const ev of events) {
    const category = String(ev.category || '').trim().toLowerCase();
    if (category && DUNEDIN_SPORT_CATEGORIES.has(category)) continue;

    const title = decodeEntities(String(ev.title || ''));
    const dates = Array.isArray(ev.eventDates) ? (ev.eventDates as Array<Record<string, unknown>>) : [];
    const rawDate = String(dates[0]?.date || '').trim();
    const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
    if (!title || !dateMatch) continue;

    const eventDate = dateMatch[1];
    const venue = formatDunedinVenueSlug(String(ev.location || ''));
    const ticketLink = (ev.ticketLink || {}) as Record<string, unknown>;
    const rawHref = String(ticketLink.href || '').trim();
    const slug = String(ev.slug || '').trim();
    const ticketUrl = rawHref.startsWith('http')
      ? rawHref
      : slug.startsWith('/')
        ? `https://dunedinvenues.co.nz${slug}`
        : 'https://dunedinvenues.co.nz/events';

    out.push({
      id: concertDedupeId(eventDate, venue, title),
      title,
      lineup_text: title,
      venue,
      city: 'Dunedin',
      region: 'South Island / Other',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'dunedinvenues',
      image_url: null,
      category: category || null,
    });
  }
  return out;
}

/**
 * Parse Eden Park's `/whats-on/` event cards (`<div class="event-item">`).
 */
export function parseEdenParkHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('<div class="event-item">').slice(1);
  const nowYear = new Date().getUTCFullYear();

  for (const block of blocks) {
    const linkMatch = /<a[^>]*href="(https:\/\/edenpark\.co\.nz\/events\/[^"]+)"/i.exec(block);
    if (!linkMatch) continue;
    const ticketUrl = linkMatch[1].trim();
    const titleMatch = /<(?:h2|h3|h4)[^>]*>([\s\S]*?)<\/(?:h2|h3|h4)>/i.exec(block);
    const dateBoxMatch = /<div class="event-date-box">\s*<p>(\d{1,2})<\/p>\s*<p>([A-Za-z]{3})<\/p>/i.exec(block);
    const slugYearMatch = /-(202\d)\/?$/.exec(ticketUrl);
    if (!dateBoxMatch) continue;

    const month = MONTHS[dateBoxMatch[2].toLowerCase()];
    if (!month) continue;
    const year = slugYearMatch ? slugYearMatch[1] : String(nowYear);
    const eventDate = `${year}-${month}-${dateBoxMatch[1].padStart(2, '0')}`;
    const fallbackSlugTitle = ticketUrl
      .replace(/^https:\/\/edenpark\.co\.nz\/events\//i, '')
      .replace(/\/$/, '')
      .replace(/-(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)-.*$/i, '')
      .replace(/-/g, ' ');
    const title = titleMatch ? decodeEntities(titleMatch[1].replace(/<[^>]+>/g, '')) : decodeEntities(fallbackSlugTitle);
    if (!title) continue;

    const imgMatch = /<img[^>]*src="(https:\/\/edenpark\.co\.nz\/wp-content\/uploads\/[^"]+)"/i.exec(block);

    out.push({
      id: concertDedupeId(eventDate, 'Eden Park', title),
      title,
      lineup_text: title,
      venue: 'Eden Park',
      city: 'Auckland',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'edenpark',
      image_url: imgMatch ? decodeEntities(imgMatch[1]) : null,
    });
  }
  return out;
}

/**
 * Parse Auckland Stadiums `/whats-on` (covers Go Media Stadium / Mt Smart, Western Springs, North Harbour).
 */
export function parseAucklandStadiumsHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('<article class="new-tile new-tile-event">').slice(1);

  for (const block of blocks) {
    const linkMatch = /href="(\/event\/[^"]+)"/i.exec(block);
    const titleMatch = /<h5>([\s\S]*?)<\/h5>/i.exec(block);
    const dateMatch = /<p class="event-date">([\s\S]*?)<\/p>/i.exec(block);
    const locMatch = /<p class="location">([\s\S]*?)<\/p>/i.exec(block);
    if (!linkMatch || !titleMatch || !dateMatch) continue;

    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ''));
    const rawDate = decodeEntities(dateMatch[1].replace(/<[^>]+>/g, ''));
    const dm = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(202\d)/.exec(rawDate);
    if (!dm) continue;
    const month = MONTHS[dm[2].toLowerCase()];
    if (!month) continue;
    const eventDate = `${dm[3]}-${month}-${dm[1].padStart(2, '0')}`;
    const venue = locMatch
      ? decodeEntities(locMatch[1].replace(/<svg[\s\S]*?<\/svg>/gi, '').replace(/<[^>]+>/g, '')) || 'Go Media Stadium'
      : 'Go Media Stadium';

    const imgMatch = /background-image:url\(([^)]+)\)/i.exec(block);
    const imageUrl = imgMatch ? decodeEntities(imgMatch[1].replace(/^['"]|['"]$/g, '')) : null;

    out.push({
      id: concertDedupeId(eventDate, venue, title),
      title,
      lineup_text: title,
      venue,
      city: 'Auckland',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: `https://www.aucklandstadiums.co.nz${linkMatch[1].trim()}`,
      source: 'aucklandstadiums',
      image_url: imageUrl,
    });
  }
  return out;
}

/**
 * Parse The Trusts Arena `/events/` (`data-evenz-date`).
 */
export function parseTrustsArenaHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('<article class="evenz-post').slice(1);

  for (const block of blocks) {
    const dateMatch = /data-evenz-date="(\d{4}-\d{2}-\d{2})"/i.exec(block);
    const titleMatch = /<h2>([\s\S]*?)<\/h2>/i.exec(block);
    const linkMatch = /<a[^>]*href="(https?:\/\/[^"]+)"[^>]*class="evenz-btn/i.exec(block);
    if (!dateMatch || !titleMatch) continue;

    const eventDate = dateMatch[1];
    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ''));
    const ticketUrl = linkMatch ? linkMatch[1].trim() : 'https://www.thetrustsarena.co.nz/events/';

    const imgMatch = /<img[^>]*src="(https?:\/\/[^"]*thetrustsarena\.co\.nz\/wp-content\/uploads\/[^"]+)"/i.exec(block);

    out.push({
      id: concertDedupeId(eventDate, 'The Trusts Arena', title),
      title,
      lineup_text: title,
      venue: 'The Trusts Arena',
      city: 'Auckland',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'trustsarena',
      image_url: imgMatch ? decodeEntities(imgMatch[1]) : null,
    });
  }
  return out;
}

/**
 * Parse Sky / Hnry Stadium (Wellington) `/whats-on` Webflow cards.
 */
export function parseSkyStadiumHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const blocks = html.split('class="collection-item more-events').slice(1);
  const now = new Date();
  const curYear = now.getUTCFullYear();
  const curMonth = now.getUTCMonth() + 1;

  for (const block of blocks) {
    const linkMatch = /href="(\/event\/[^"]+)"/i.exec(block);
    const dayMatch = /<div class="event-date more-events">(\d{1,2})<\/div>/i.exec(block);
    const monthMatch = /<div class="event-date month more-events">([A-Za-z]+)<\/div>/i.exec(block);
    const titleMatch = /<h5 class="prem-heading">([\s\S]*?)<\/h5>/i.exec(block);
    if (!linkMatch || !dayMatch || !monthMatch || !titleMatch) continue;

    const month = MONTHS[monthMatch[1].slice(0, 3).toLowerCase()];
    if (!month) continue;
    const monthNum = Number(month);
    const year = monthNum < curMonth ? curYear + 1 : curYear;
    const eventDate = `${year}-${month}-${dayMatch[1].padStart(2, '0')}`;
    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ''));
    if (!title) continue;

    const imgMatch = /<img[^>]*src="(https:\/\/cdn\.prod\.website-files\.com\/[^"]+)"/i.exec(block);

    out.push({
      id: concertDedupeId(eventDate, 'Hnry Stadium', title),
      title,
      lineup_text: title,
      venue: 'Hnry Stadium (Sky Stadium)',
      city: 'Wellington',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: `https://www.hnrystadium.co.nz${linkMatch[1].trim()}`,
      source: 'skystadium',
      image_url: imgMatch ? decodeEntities(imgMatch[1]) : null,
    });
  }
  return out;
}

/**
 * Extract Schema.org JSON-LD MusicEvent / Event objects (used by Galatos homepage & other venues).
 */
export function extractJsonLdEvents(
  htmlText: string,
  source: ScrapedConcert['source'],
  defaultVenue: string,
  defaultCity: string,
  baseUrl: string,
  country: 'NZ' | 'AU' = 'NZ',
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const scriptRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRe.exec(htmlText)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    const nodes: unknown[] = [];
    const collect = (item: unknown) => {
      if (!item || typeof item !== 'object') return;
      if (Array.isArray(item)) {
        item.forEach(collect);
        return;
      }
      const obj = item as Record<string, unknown>;
      if (Array.isArray(obj['@graph'])) {
        (obj['@graph'] as unknown[]).forEach(collect);
      }
      const t = obj['@type'];
      const types = Array.isArray(t) ? t : [t];
      if (types.some((x) => typeof x === 'string' && /event/i.test(x))) {
        nodes.push(obj);
      }
    };
    collect(parsed);

    for (const n of nodes) {
      const ev = n as Record<string, unknown>;
      const title = decodeEntities(String(ev.name || ''));
      const startRaw = String(ev.startDate || '').trim();
      const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(startRaw);
      if (!title || !dateMatch) continue;

      const eventDate = dateMatch[1];
      const timeMatch = /T(\d{2}:\d{2})/.exec(startRaw);
      const loc = (ev.location || {}) as Record<string, unknown>;
      const addr = (loc.address || {}) as Record<string, unknown>;
      const venue = decodeEntities(String(loc.name || defaultVenue || 'TBA'));
      const rawCity = decodeEntities(String(addr.addressLocality || addr.addressRegion || defaultCity || (country === 'AU' ? 'Sydney' : 'Auckland')));
      const city = country === 'AU' ? normalizeAuCity(rawCity) : normalizeNzCity(rawCity);
      const region =
        country === 'AU'
          ? inferAuState(city, decodeEntities(String(addr.addressRegion || '')))
          : inferNzRegion(city);

      const performers = Array.isArray(ev.performer)
        ? ev.performer
        : ev.performer
          ? [ev.performer]
          : [];
      const performerNames = performers
        .map((p) => (typeof p === 'string' ? p : String((p as Record<string, unknown>)?.name || '')))
        .filter(Boolean);
      const description = decodeEntities(String(ev.description || '').replace(/<[^>]+>/g, ' '));
      const lineup = [title, ...performerNames, description.slice(0, 300)].filter(Boolean).join(' · ');

      const offers = (Array.isArray(ev.offers) ? ev.offers[0] : ev.offers) as Record<string, unknown> | undefined;
      let ticketUrl = String(offers?.url || ev.url || baseUrl).trim();
      if (ticketUrl.startsWith('/')) {
        ticketUrl = new URL(ticketUrl, baseUrl).toString();
      }
      const imgRaw = ev.image;
      const imageUrl =
        typeof imgRaw === 'string'
          ? imgRaw
          : Array.isArray(imgRaw) && typeof imgRaw[0] === 'string'
            ? imgRaw[0]
            : typeof (imgRaw as Record<string, unknown>)?.url === 'string'
              ? String((imgRaw as Record<string, unknown>).url)
              : null;

      out.push({
        id: concertDedupeId(eventDate, venue, title),
        title,
        lineup_text: lineup,
        venue,
        city,
        region,
        event_date: eventDate,
        event_time: timeMatch ? timeMatch[1] : null,
        ticket_url: ticketUrl,
        source,
        image_url: imageUrl,
        country,
      });
    }
  }
  return out;
}

const COMMON_WORD_BANDS = new Set([
  'death',
  'terror',
  'sleep',
  'ghost',
  'black',
  'white',
  'night',
  'light',
  'dark',
  'love',
  'fire',
  'time',
  'space',
  'noise',
  'future',
  'low',
  'acid',
  'metal',
  'punk',
  'rock',
  'live',
  'tour',
  'show',
  'club',
  'free',
  'new',
  'day',
  'sun',
  'moon',
  'star',
  'wolf',
  'blood',
  'soul',
  'mind',
  'void',
  'static',
  'echo',
  'pulse',
  'drift',
  'crown',
  'grave',
  'ash',
  'testament',
]);

const HOLIDAY_BAND_NAMES = new Set([
  'new years day',
  "new year's day",
  'boxing day',
  'australia day',
  'anzac day',
  'waitangi day',
  'good friday',
  'halloween',
  'christmas',
  'valentines day',
  "valentine's day",
  'labour day',
  'easter',
]);

const HOLIDAY_EVENT_CONTEXT_RE =
  /^\s*(?:202\d\s+)?(?:party|eve|races|racing|cup|sessions?|fest(?:ival)?|celebration|special|brunch|lunch|dinner|sunset|garden|beach|club|bash|extravaganza|sydney|melbourne|brisbane|gold\s+coast|perth|adelaide|auckland|wellington)\b/i;

const MULTI_WORD_PREP_TAIL_RE = /\b(?:in|of|the|to|on|at|for|by|from|with|as|is|be)$/i;

const BILL_SEGMENT_SPLIT_RE =
  /(?:\s+[-:|/+&]\s+|\s*[–—]\s*|\s*,\s*|\s+(?:with|w\/|ft\.?|feat\.?|presents|and|x)\s+|\(|\)|·)/i;

const BILL_SEGMENT_QUALIFIER_RE =
  /\b(?:tour|nz|new zealand|aotearoa|au|aus|australia|australian|sydney|melbourne|brisbane|perth|adelaide|hobart|canberra|gold coast|auckland|wellington|christchurch|live|usa?|uk|can|canada|202\d)\b/;

function splitBillSegments(text: string): string[] {
  return text
    .split(BILL_SEGMENT_SPLIT_RE)
    .map((s) => normalizedText(s))
    .filter(Boolean);
}

function matchesAsBillSegment(text: string, artistName: string): boolean {
  const normArtist = normalizedText(artistName);
  if (!normArtist) return false;
  for (const seg of splitBillSegments(text)) {
    if (seg === normArtist) return true;
    // Allow "<Artist> <tour/nz/au/city/live/year>"
    if (
      seg.startsWith(`${normArtist} `) &&
      BILL_SEGMENT_QUALIFIER_RE.test(seg.slice(normArtist.length))
    ) {
      return true;
    }
  }
  return false;
}

function isHolidayFalsePositive(text: string, artistName: string): boolean {
  const normArtist = normalizedText(artistName);
  if (!normArtist) return false;
  const segments = splitBillSegments(text);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg.includes(normArtist)) continue;
    const after = seg.slice(seg.indexOf(normArtist) + normArtist.length);
    if (HOLIDAY_EVENT_CONTEXT_RE.test(after)) return true;
    if (i > 0 && /^\s*202\d\b/.test(after)) return true;
  }
  return false;
}

export function matchTrackedArtistsForConcert(
  concert: { title: string; lineup_text: string },
  trackedArtists: Array<{ name: string; mbid: string }>,
  blockedNames: Set<string>,
): string[] {
  const haystack = `${concert.title} ${concert.lineup_text}`;
  const matched: string[] = [];
  for (const a of trackedArtists) {
    const name = a.name.trim();
    if (name.length < 3) continue;
    const lower = name.toLowerCase();
    const normLower = normalizedText(name);
    if (blockedNames.has(lower)) continue;

    if (HOLIDAY_BAND_NAMES.has(lower) || HOLIDAY_BAND_NAMES.has(normLower)) {
      if (isHolidayFalsePositive(concert.title, name)) continue;
      if (matchesAsBillSegment(concert.title, name) || matchesAsBillSegment(concert.lineup_text, name)) {
        matched.push(name);
      }
      continue;
    }

    // Ministry of Sound's "Testament" rave series is not the thrash metal band Testament
    if (normLower === 'testament' && /\b(?:ministry\s+of\s+sound|mos)\b/i.test(concert.title)) {
      continue;
    }

    const isSingleWord = !/\s/.test(name);
    if (isSingleWord && (name.length <= 5 || COMMON_WORD_BANDS.has(lower))) {
      if (matchesAsBillSegment(concert.title, name) || matchesAsBillSegment(concert.lineup_text, name)) {
        matched.push(name);
      }
      continue;
    }

    // Guard short or preposition-ending multi-word band names (e.g. "Sworn In" vs "Sworn In Blood")
    if (!isSingleWord && (name.length <= 10 || MULTI_WORD_PREP_TAIL_RE.test(lower))) {
      if (matchesAsBillSegment(concert.title, name) || matchesAsBillSegment(concert.lineup_text, name)) {
        matched.push(name);
      }
      continue;
    }

    if (titleMentionsArtist(haystack, name)) {
      matched.push(name);
      continue;
    }

    // Match solo/base artist tours for tracked projects (e.g. "Devin Townsend Project" -> "Devin Townsend")
    const stripped = name.replace(/\s+(?:project|band|trio|quartet|experience|collective)$/i, '').trim();
    if (stripped !== name && stripped.length >= 6 && titleMentionsArtist(haystack, stripped)) {
      matched.push(name);
    }
  }
  const unique = [...new Set(matched)];
  // Drop shorter artist names that are just a substring of a more specific matched artist
  // (e.g. indie folk "Paleface" when "PALEFACE SWISS" matched).
  const deduped = unique.filter(
    (name) =>
      !unique.some(
        (other) =>
          other.length > name.length &&
          normalizedText(other).includes(normalizedText(name)),
      ),
  );
  return deduped.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

async function fetchJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json,text/plain,*/*',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export function parseOztixHtml(html: string, defaultCity = 'Brisbane'): ScrapedConcert[] {
  const jsonLd = extractJsonLdEvents(
    html,
    'oztix',
    'AU Venue',
    defaultCity,
    'https://www.oztix.com.au',
    'AU',
  );
  if (jsonLd.length > 0) return jsonLd;

  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const cardRe =
    /<a[^>]*href=["'](https?:\/\/(?:tickets\.oztix\.com\.au\/outlet\/event|www\.oztix\.com\.au\/[^"']+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = cardRe.exec(html)) !== null) {
    const ticketUrl = decodeEntities(match[1].trim());
    const chunk = match[2];
    const dateIso = /(\d{4}-\d{2}-\d{2})/.exec(chunk);
    const dateText = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/.exec(chunk.replace(/<[^>]+>/g, ' '));
    let eventDate = '';
    if (dateIso) {
      eventDate = dateIso[1];
    } else if (dateText && MONTHS[dateText[2].toLowerCase()]) {
      eventDate = `${dateText[3]}-${MONTHS[dateText[2].toLowerCase()]}-${dateText[1].padStart(2, '0')}`;
    }
    if (!eventDate) continue;
    const titleMatch =
      /<(?:h[234]|div|span)[^>]*class=["'][^"']*(?:title|name)[^"']*["'][^>]*>([\s\S]*?)<\/(?:h[234]|div|span)>/i.exec(
        chunk,
      ) || /<(?:h[234])[^>]*>([\s\S]*?)<\/h[234]>/i.exec(chunk);
    const title = titleMatch ? decodeEntities(titleMatch[1].replace(/<[^>]+>/g, '')) : '';
    if (!title || title.length < 2) continue;
    const venueMatch =
      /<(?:div|span|p)[^>]*class=["'][^"']*venue[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|span|p)>/i.exec(chunk);
    const venue = venueMatch ? decodeEntities(venueMatch[1].replace(/<[^>]+>/g, '')) : 'AU Venue';
    const city = normalizeAuCity(inferAuCityFromText(`${venue} ${title}`) || defaultCity);
    const imgMatch = /(?:data-src|src)=["'](https?:\/\/[^"']+)["']/i.exec(chunk);
    const id = concertDedupeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region: inferAuState(city, venue),
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'oztix',
      image_url: imgMatch ? decodeEntities(imgMatch[1]) : null,
      country: 'AU',
    });
  }
  return out;
}

const FULL_MONTHS: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const DAL_NZ_ONLY_CITY_RE =
  /\b(?:auckland|wellington|christchurch|dunedin|tauranga|queenstown|napier|nelson|palmerston\s+north|new\s+plymouth|rotorua|whangarei|invercargill)\b/i;

function parseHumanDateToIso(raw: string): string | null {
  const m = /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(raw);
  if (!m) return null;
  const mm = FULL_MONTHS[m[2].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
}

function inferUpcomingYearDate(
  day: number,
  monthStr: string,
  refNow: Date = new Date(),
): string | null {
  const mm = FULL_MONTHS[monthStr.trim().toLowerCase()];
  if (!mm || day < 1 || day > 31) return null;
  const baseYear = refNow.getUTCFullYear();
  const dd = String(day).padStart(2, '0');
  const candidate = Date.parse(`${baseYear}-${mm}-${dd}T00:00:00Z`);
  if (Number.isNaN(candidate)) return null;
  const year = candidate < refNow.getTime() - 14 * 86400000 ? baseYear + 1 : baseYear;
  return `${year}-${mm}-${dd}`;
}

const AU_STATE_TO_CAPITAL: Record<string, string> = {
  VIC: 'Melbourne',
  NSW: 'Sydney',
  QLD: 'Brisbane',
  WA: 'Perth',
  SA: 'Adelaide',
  TAS: 'Hobart',
  ACT: 'Canberra',
  NT: 'Darwin',
};

/**
 * Parse Untitled Group `/events` Webflow grid (`class="upcoming_event ..."`).
 */
export function parseUntitledGroupHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const blocks = html.split('class="upcoming_event').slice(1);

  for (const b of blocks) {
    const hrefM = /href="(\/events-tours\/[^"#?]+)"/i.exec(b);
    const titleM = /<h4[^>]*class="[^"]*event_title[^"]*"[^>]*>([\s\S]*?)<\/h4>/i.exec(b);
    const dateM = /<h6[^>]*class="[^"]*event_date[^"]*"[^>]*>([\s\S]*?)<\/h6>/i.exec(b);
    if (!hrefM || !titleM || !dateM) continue;

    const title = decodeEntities(titleM[1].replace(/<[^>]+>/g, ''));
    const eventDate = parseHumanDateToIso(decodeEntities(dateM[1].replace(/<[^>]+>/g, '')));
    if (!title || !eventDate) continue;

    const imgM = /<img[^>]*src="([^"]+)"[^>]*class="poster"/i.exec(b);
    const imageUrl = imgM ? decodeEntities(imgM[1]) : null;
    const genreM = /<div[^>]*fs-list-field="genre"[^>]*>([\s\S]*?)<\/div>/i.exec(b);
    const genre = genreM ? decodeEntities(genreM[1].replace(/<[^>]+>/g, '')) : null;
    const ticketUrl = `https://www.untitledgroup.com.au${hrefM[1].trim()}`;

    const stateCodes = [
      ...new Set(
        [...b.matchAll(/<div[^>]*fs-list-field="state"[^>]*>([\s\S]*?)<\/div>/gi)]
          .map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, '')).toUpperCase().trim())
          .filter((s) => Boolean(AU_STATE_TO_CAPITAL[s])),
      ),
    ];
    const targets =
      stateCodes.length > 0
        ? stateCodes.map((st) => ({ city: AU_STATE_TO_CAPITAL[st], region: st }))
        : [{ city: 'Australia', region: 'AU' }];

    for (const t of targets) {
      const venue = t.city === 'Australia' ? 'Australian Event' : `${t.city} Venue`;
      const id = concertDedupeId(eventDate, `${t.city}-${venue}`, title);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        title,
        lineup_text: title,
        venue,
        city: t.city,
        region: t.region,
        event_date: eventDate,
        event_time: null,
        ticket_url: ticketUrl,
        source: 'untitledgroup',
        image_url: imageUrl,
        category: genre || null,
        country: 'AU',
      });
    }
  }
  return out;
}

/**
 * Parse The Tivoli Brisbane `/events` HTML (`class="image-container ..."`).
 */
export function parseTivoliHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const blocks = html.split('class="image-container ').slice(1);

  for (const b of blocks) {
    const hrefM = /href="(\/events\/[^"#?]+)"/i.exec(b);
    const dateM = /<div[^>]*class="[^"]*image-subtitle[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(b);
    if (!hrefM || !dateM) continue;

    const eventDate = parseHumanDateToIso(decodeEntities(dateM[1].replace(/<[^>]+>/g, '')));
    if (!eventDate) continue;

    const titleParts = [
      ...b.matchAll(/<span[^>]*class="[^"]*\bimage-title(?!-)[^"]*"[^>]*>([\s\S]*?)<\/span>/gi),
    ]
      .map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, '')))
      .filter(Boolean);
    const natM = /<span[^>]*class="[^"]*image-nationality[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b);
    const title = [titleParts.join(' '), natM ? decodeEntities(natM[1].replace(/<[^>]+>/g, '')) : '']
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!title) continue;

    const bylineM = /<div[^>]*class="[^"]*image-byline[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(b);
    const support = bylineM
      ? decodeEntities(bylineM[1].replace(/<[^>]+>/g, '')).replace(/^with\s+/i, '').trim()
      : '';
    const imgM =
      /data-src="(https?:\/\/[^"]+)"/i.exec(b) ||
      /<noscript>\s*<img[^>]*src="(https?:\/\/[^"]+)"/i.exec(b);
    const imageUrl = imgM ? decodeEntities(imgM[1]) : null;
    const ticketUrl = `https://thetivoli.com.au${hrefM[1].trim()}`;
    const id = concertDedupeId(eventDate, 'The Tivoli', title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: [title, support].filter(Boolean).join(' · ').slice(0, 2000),
      venue: 'The Tivoli',
      city: 'Brisbane',
      region: 'QLD',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'thetivoli',
      image_url: imageUrl,
      country: 'AU',
    });
  }
  return out;
}

/**
 * Parse Forum Melbourne `/shows` HTML (`class="show-item"`).
 */
export function parseForumMelbourneHtml(
  html: string,
  refNow: Date = new Date(),
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const cardRe =
    /<a[^>]*href="(https?:\/\/forummelbourne\.com\.au\/shows\/[^"]+)"[^>]*class="[^"]*show-item[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = cardRe.exec(html)) !== null) {
    const ticketUrl = decodeEntities(m[1].trim());
    const chunk = m[2];
    const monthM = /<span[^>]*class="month"[^>]*>([\s\S]*?)<\/span>/i.exec(chunk);
    const dayM = /<span[^>]*class="date"[^>]*>(\d{1,2})<\/span>/i.exec(chunk);
    if (!monthM || !dayM) continue;
    const eventDate = inferUpcomingYearDate(
      Number(dayM[1]),
      decodeEntities(monthM[1].replace(/<[^>]+>/g, '')),
      refNow,
    );
    if (!eventDate) continue;

    const titleM = /<span[^>]*class="title"[^>]*>([\s\S]*?)<\/span>/i.exec(chunk);
    const attrTitleM = /title="([^"]+)"/i.exec(m[0]);
    const title = decodeEntities(
      (titleM ? titleM[1].replace(/<[^>]+>/g, '') : attrTitleM?.[1] || '').trim(),
    );
    if (!title) continue;

    const imgM = /background-image:\s*url\(['"]?([^'")]+)['"]?\)/i.exec(chunk);
    const imageUrl = imgM ? decodeEntities(imgM[1]) : null;
    const id = concertDedupeId(eventDate, 'Forum Melbourne', title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: title,
      venue: 'Forum Melbourne',
      city: 'Melbourne',
      region: 'VIC',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'forummelbourne',
      image_url: imageUrl,
      country: 'AU',
    });
  }
  return out;
}

/**
 * Parse Century Venues WordPress cards (Enmore Theatre & Metro Theatre Sydney).
 */
export function parseCenturyVenueHtml(
  html: string,
  source: 'enmoretheatre' | 'metrotheatre',
  venue: string,
  city: string,
  baseUrl: string,
  refNow: Date = new Date(),
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const region = inferAuState(city);
  const blocks = html.split('class="evt-card ').slice(1);

  for (const b of blocks) {
    const dateSpanM = /<div[^>]*class=['"]span-a['"][^>]*>([\s\S]*?)<\/div>/i.exec(b);
    if (!dateSpanM) continue;
    const dateText = decodeEntities(dateSpanM[1].replace(/<[^>]+>/g, ''));
    const dm = /(\d{1,2})\s+([A-Za-z]{3,9})/.exec(dateText);
    if (!dm) continue;
    const eventDate = inferUpcomingYearDate(Number(dm[1]), dm[2], refNow);
    if (!eventDate) continue;

    const titleM =
      /<span[^>]*class="h1[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b) ||
      /<div[^>]*class=['"]span-b['"][^>]*>([\s\S]*?)<\/div>/i.exec(b);
    const title = titleM ? decodeEntities(titleM[1].replace(/<[^>]+>/g, '')) : '';
    if (!title) continue;

    const descM = /<span[^>]*class="description[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b);
    const desc = descM ? decodeEntities(descM[1].replace(/<[^>]+>/g, '')).slice(0, 350) : '';
    const imgM = /background-image:\s*url\(['"]?([^'")]+)['"]?\)/i.exec(b);
    const imageUrl = imgM ? decodeEntities(imgM[1]) : null;

    const ticketLinkM =
      /<a[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>\s*Get Tickets\s*<\/a>/i.exec(b) ||
      /<a[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>\s*More\s*<\/a>/i.exec(b);
    const ticketUrl = ticketLinkM ? decodeEntities(ticketLinkM[1]) : baseUrl;

    const id = concertDedupeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: [title, desc].filter(Boolean).join(' · ').slice(0, 2000),
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source,
      image_url: imageUrl,
      country: 'AU',
    });
  }
  return out;
}

/**
 * Parse TMRW Music `/events/` HTML cards (`class="card-box-b ..."`), including
 * Ministry of Sound Testament AU stops with 600x600 posters and direct ticket links.
 */
export function parseTmrwEventsHtml(
  html: string,
  refNow: Date = new Date(),
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const blocks = html.split('class="card-box-b').slice(1);

  for (const b of blocks) {
    const titleM = /<p[^>]*class="[^"]*title-2[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(b);
    const metaM = /<span[^>]*class="[^"]*title-b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b);
    if (!titleM || !metaM) continue;

    const title = decodeEntities(titleM[1].replace(/<[^>]+>/g, ''));
    const metaParts = decodeEntities(metaM[1].replace(/<[^>]+>/g, ''))
      .split(/[•·]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!title || metaParts.length < 2) continue;

    const venue = metaParts[0];
    const dateRaw = metaParts[metaParts.length - 1];
    const dm1 = /([A-Za-z]{3,9})\s+(\d{1,2})/.exec(dateRaw);
    const dm2 = /(\d{1,2})\s+([A-Za-z]{3,9})/.exec(dateRaw);
    const eventDate = dm1
      ? inferUpcomingYearDate(Number(dm1[2]), dm1[1], refNow)
      : dm2
        ? inferUpcomingYearDate(Number(dm2[1]), dm2[2], refNow)
        : null;
    if (!eventDate) continue;

    const imgM =
      /data-src="(https?:\/\/[^"]+)"/i.exec(b) ||
      /<noscript>\s*<img[^>]*src="(https?:\/\/[^"]+)"/i.exec(b);
    const imageUrl = imgM ? decodeEntities(imgM[1]) : null;
    const linkM = /<a[^>]*href="(https?:\/\/[^"]+)"/i.exec(b);
    const ticketUrl = linkM ? decodeEntities(linkM[1]) : 'https://tmrw.com.au/events/';

    const city = normalizeAuCity(inferAuCityFromText(`${title} ${venue}`) || 'Sydney');
    const region = inferAuState(city, `${title} ${venue}`);
    const id = getFestivalDedupeId(title, eventDate, city) || concertDedupeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'tmrw',
      image_url: imageUrl,
      country: 'AU',
    });
  }
  return out;
}

/**
 * Parse Metro City Perth `/events/` HTML cards (`class="group/card ..."`).
 */
export function parseMetroCityPerthHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const blocks = html.split('class="group/card ').slice(1);

  for (const b of blocks) {
    const hrefM = /href="(\/events\/[^"#?]+)"/i.exec(b);
    if (!hrefM) continue;
    const href = hrefM[1].trim();
    const dateM = /(\d{4}-\d{2}-\d{2})(?:\/|$)/.exec(href);
    if (!dateM) continue;
    const eventDate = dateM[1];

    const imgM = /<img[^>]*src="([^"]+)"[^>]*alt="([^"]+)"/i.exec(b);
    const rawImg = imgM ? decodeEntities(imgM[1]) : '';
    const imageUrl = rawImg
      ? rawImg.startsWith('http')
        ? rawImg
        : `https://metroconcertclub.com${rawImg}`
      : null;
    const title = imgM ? decodeEntities(imgM[2]).trim() : '';
    if (!title) continue;

    const id = concertDedupeId(eventDate, 'Metro City', title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: title,
      venue: 'Metro City',
      city: 'Perth',
      region: 'WA',
      event_date: eventDate,
      event_time: null,
      ticket_url: `https://metroconcertclub.com${href}`,
      source: 'metrocity',
      image_url: imageUrl,
      country: 'AU',
    });
  }
  return out;
}

/**
 * Parse Metropolis Touring `/tours/` HTML (`tour_card_inner` + `data-show` rows).
 */
export function parseMetropolisTouringHtml(
  html: string,
  country: 'NZ' | 'AU' = 'AU',
  refNow: Date = new Date(),
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/class="tour_card(?:\s|")/).slice(1);
  const segments = blocks.length > 0 ? blocks : html.split('class="tour_card_inner"').slice(1);

  for (const b of segments) {
    const titleM = /<div[^>]*class="[^"]*tour_title[^"]*"[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(b);
    if (!titleM) continue;
    const title = decodeEntities(titleM[1].replace(/<[^>]+>/g, '')).trim();
    if (!title) continue;

    const tourLinkM = /href="(https?:\/\/metropolistouring\.com\/[^"]+)"/i.exec(b);
    const tourUrl = tourLinkM ? decodeEntities(tourLinkM[1]) : 'https://metropolistouring.com/tours/';
    const imgM =
      /data-lazy-src="(https?:\/\/[^"]+)"/i.exec(b) ||
      /<img[^>]*src="(https?:\/\/[^"]+)"/i.exec(b);
    const imageUrl = imgM ? decodeEntities(imgM[1]) : null;

    const shows = b.split('data-show>').slice(1);
    for (const s of shows) {
      const monthM = /<span[^>]*class="show__date__month"[^>]*>([\s\S]*?)<\/span>/i.exec(s);
      const dayM = /<span[^>]*class="show__date__day"[^>]*>(\d{1,2})<\/span>/i.exec(s);
      if (!monthM || !dayM) continue;
      const eventDate = inferUpcomingYearDate(
        Number(dayM[1]),
        decodeEntities(monthM[1].replace(/<[^>]+>/g, '')),
        refNow,
      );
      if (!eventDate) continue;

      const cityM = /<div[^>]*class="show__city"[^>]*>([\s\S]*?)<\/div>/i.exec(s);
      const venueM = /<div[^>]*class="show__venue"[^>]*>([\s\S]*?)<\/div>/i.exec(s);
      const rawCity = cityM ? decodeEntities(cityM[1].replace(/<[^>]+>/g, '')).trim() : '';
      const venue = venueM
        ? decodeEntities(venueM[1].replace(/<[^>]+>/g, '')).trim()
        : `${rawCity || country} Venue`;
      if (!rawCity && !venue) continue;

      const showCountry: 'NZ' | 'AU' = DAL_NZ_ONLY_CITY_RE.test(rawCity) ? 'NZ' : 'AU';
      if (showCountry !== country) continue;

      const city =
        country === 'AU'
          ? normalizeAuCity(inferAuCityFromText(rawCity) || rawCity || 'Sydney')
          : normalizeNzCity(inferNzCityFromText(rawCity) || rawCity || 'Auckland');
      const region = country === 'AU' ? inferAuState(city, venue) : inferNzRegion(city);

      const ticketBtnM = /class="show__tickets_btn"([\s\S]*?)<\/div>/i.exec(s);
      const ticketHrefM = ticketBtnM ? /href="(https?:\/\/[^"]+)"/i.exec(ticketBtnM[1]) : null;
      const ticketUrl = ticketHrefM ? decodeEntities(ticketHrefM[1]) : tourUrl;

      const id = concertDedupeId(eventDate, venue, title);
      if (seen.has(id)) continue;
      seen.add(id);

      out.push({
        id,
        title,
        lineup_text: title,
        venue,
        city,
        region,
        event_date: eventDate,
        event_time: null,
        ticket_url: ticketUrl,
        source: 'metropolistouring',
        image_url: imageUrl,
        country,
      });
    }
  }
  return out;
}

const SWD_NZ_CITY_RE =
  /^(?:auckland|wellington|christchurch|dunedin|hamilton|tauranga|napier|new\s+plymouth|palmerston\s+north|queenstown|nelson|invercargill|whangarei|rotorua|wanganui|gisborne|hastings)\b/i;

function normalizeSwdVenueCasing(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return cleaned;
  const isAllUpper = cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);
  const hasWeirdLowerStart = /\b[a-z][A-Z]/.test(cleaned) || cleaned === cleaned.toLowerCase();
  if (!isAllUpper && !hasWeirdLowerStart) return cleaned;
  return cleaned
    .toLowerCase()
    .replace(/\b([a-z])([a-z']*)/g, (_m, first: string, rest: string) => first.toUpperCase() + rest);
}

function parseSwdDate(dayStr: string, monthStr: string, yearStr: string): string | null {
  const day = Number.parseInt(dayStr, 10);
  const month = Number.parseInt(monthStr, 10);
  const rawYear = Number.parseInt(yearStr, 10);
  const year = yearStr.length === 2 ? 2000 + rawYear : rawYear;
  if (!day || !month || month < 1 || month > 12 || day < 1 || day > 31 || year < 2020) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function cleanSwdTourTitle(rawTitle: string): string {
  return decodeEntities(rawTitle)
    .replace(/\s+/g, ' ')
    .replace(/,?\s*(?:Australian(?:\s*(?:&|and)\s*New Zealand)?|New Zealand)\s+Tour\b.*$/i, '')
    .trim();
}

function stripSwdHtmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n+/g, '\n')
    .trim();
}

/**
 * Parse Soundworks Direct (swdpresents.com) Shopify blog Atom feed + homepage poster map
 * into AU or NZ concert entries.
 */
export function parseSwdPresentsAtom(
  atomXml: string,
  homeHtml: string,
  country: 'AU' | 'NZ' = 'AU',
): ScrapedConcert[] {
  if (!atomXml) return [];

  // Map `/blogs/news/<slug>` -> poster URL from homepage
  const posters = new Map<string, string>();
  const posterRe = /href="(\/blogs\/news\/[^"#?]+)"[\s\S]{0,1400}?<img[^>]+src="([^"]+)"/gi;
  let pm: RegExpExecArray | null;
  while ((pm = posterRe.exec(homeHtml || '')) !== null) {
    const slugPath = pm[1].trim();
    if (posters.has(slugPath)) continue;
    let src = decodeEntities(pm[2].trim());
    if (src.startsWith('//')) src = `https:${src}`;
    src = src.replace(/([?&])width=\d+/i, '$1width=800');
    if (src.startsWith('http')) posters.set(slugPath, src);
  }

  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
  let em: RegExpExecArray | null;
  while ((em = entryRe.exec(atomXml)) !== null) {
    const entry = em[1];
    const titleRaw = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(entry) || [])[1] || '';
    const entryUrl = decodeEntities((/<link[^>]+href="([^"]+)"/i.exec(entry) || [])[1] || '');
    const contentRaw = (/<content[^>]*>([\s\S]*?)<\/content>/i.exec(entry) || [])[1] || '';
    if (!titleRaw || !contentRaw) continue;

    const cdataUnwrapped = contentRaw.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
    const contentHtml = decodeEntities(cdataUnwrapped);
    const tourTitle = cleanSwdTourTitle(titleRaw);
    if (!tourTitle) continue;

    let pathname = '';
    try {
      pathname = new URL(entryUrl).pathname;
    } catch {
      const mPath = /\/blogs\/news\/[^"#?]+/.exec(entryUrl);
      if (mPath) pathname = mPath[0];
    }
    const imageUrl = (pathname && posters.get(pathname)) || null;

    const pushShow = (
      eventDate: string,
      rawCity: string,
      rawVenue: string,
      billLine: string,
      ticketUrl: string,
    ): void => {
      const isNz = SWD_NZ_CITY_RE.test(rawCity.trim());
      const showCountry: 'NZ' | 'AU' = isNz ? 'NZ' : 'AU';
      if (showCountry !== country) return;

      const venue = normalizeSwdVenueCasing(
        rawVenue.replace(/\s*\((?:Lic\/AA|AA|18\+|All Ages)\)\s*$/i, '').trim(),
      );
      if (!venue) return;

      const city =
        country === 'AU'
          ? normalizeAuCity(inferAuCityFromText(rawCity) || rawCity || 'Sydney')
          : normalizeNzCity(inferNzCityFromText(rawCity) || rawCity || 'Auckland');
      const region = country === 'AU' ? inferAuState(city, venue) : inferNzRegion(city);

      let showTitle = tourTitle;
      let lineupText = [tourTitle, billLine].filter(Boolean).join(' · ').slice(0, 2000);
      if (/\bnot\s+performing\b/i.test(billLine)) {
        const beforeExclusion = billLine
          .split(/\s*[-–—]?\s*\*?[^-–—]*\bnot\s+performing\b/i)[0]
          .replace(/\s*\((?:UK|US|USA|AU|AUS|NZ|EU|DE|SE|NO|CA|JP|AR)\)\s*/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (beforeExclusion) {
          showTitle = beforeExclusion;
          lineupText = beforeExclusion;
        }
      }

      const id = concertDedupeId(eventDate, venue, showTitle);
      if (seen.has(id)) return;
      seen.add(id);

      out.push({
        id,
        title: showTitle,
        lineup_text: lineupText,
        venue,
        city,
        region,
        event_date: eventDate,
        event_time: null,
        ticket_url: ticketUrl || entryUrl,
        source: 'swdpresents',
        image_url: imageUrl,
        country,
      });
    };

    // Pass 1: structured <li> cards with <h4><strong>DD/MM/YYYY - City, Venue</strong></h4>
    let foundStructured = 0;
    const liRe = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let lm: RegExpExecArray | null;
    while ((lm = liRe.exec(contentHtml)) !== null) {
      const block = lm[1];
      const h4M = /<h4[^>]*>([\s\S]*?)<\/h4>/i.exec(block);
      if (!h4M) continue;
      const heading = stripSwdHtmlText(h4M[1]);
      const dateLocM = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*(.+)$/.exec(heading);
      if (!dateLocM) continue;
      const eventDate = parseSwdDate(dateLocM[1], dateLocM[2], dateLocM[3]);
      if (!eventDate) continue;

      const locRest = dateLocM[4].trim();
      let rawCity = '';
      let rawVenue = '';
      const dashFestM = /^([A-Za-z\s]+?)\s+[-–—]\s+(.+)$/.exec(locRest);
      if (dashFestM) {
        rawCity = dashFestM[1].trim();
        rawVenue = dashFestM[2].trim();
      } else {
        const commaIdx = locRest.indexOf(',');
        if (commaIdx > 0) {
          rawCity = locRest.slice(0, commaIdx).trim();
          rawVenue = locRest.slice(commaIdx + 1).trim();
        } else {
          rawCity = locRest;
          rawVenue = locRest;
        }
      }

      const pM = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
      const billLine = pM ? stripSwdHtmlText(pM[1]) : '';
      const aM = /<a[^>]+href="(https?:\/\/[^"]+)"/i.exec(block);
      const ticketUrl = aM ? decodeEntities(aM[1].trim()) : entryUrl;

      pushShow(eventDate, rawCity, rawVenue, billLine, ticketUrl);
      foundStructured++;
    }

    // Pass 2: plain-text fallback (e.g. `27/2/27- Adelaide @ Lions Arts Factory (Lic/AA)`)
    if (foundStructured === 0) {
      const lines = stripSwdHtmlText(contentHtml).split('\n');
      for (const line of lines) {
        const tm = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*([^@,]+?)\s*(?:@|,)\s*(.+)$/.exec(line.trim());
        if (!tm) continue;
        const eventDate = parseSwdDate(tm[1], tm[2], tm[3]);
        if (!eventDate) continue;
        pushShow(eventDate, tm[4].trim(), tm[5].trim(), '', entryUrl);
      }
    }
  }

  return out;
}

/**
 * Parse Frontier Touring current tours search page JSON-LD (`MusicEvent` array).
 * Note: Frontier hardcodes `addressCountry: "Australia"` even for NZ venues, so
 * country is always inferred from the city text.
 */
export function parseFrontierTouringHtml(
  html: string,
  country: 'AU' | 'NZ' = 'AU',
): ScrapedConcert[] {
  if (!html) return [];
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const scriptRe = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = scriptRe.exec(html)) !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(sm[1]);
    } catch {
      continue;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const ev = raw as Record<string, unknown>;
      const type = String(ev['@type'] || '');
      if (type !== 'MusicEvent' && type !== 'Event') continue;
      const startDate = String(ev.startDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) continue;
      const rawName = decodeEntities(String(ev.name || '')).trim();
      if (!rawName) continue;
      const title = rawName.replace(/\s+202\d$/, '').trim() || rawName;
      const loc = (ev.location && typeof ev.location === 'object' ? ev.location : {}) as Record<string, unknown>;
      const locName = decodeEntities(String(loc.name || '')).trim();
      if (!locName) continue;
      const lastComma = locName.lastIndexOf(',');
      const rawVenue = lastComma > 0 ? locName.slice(0, lastComma).trim() : locName;
      const rawCity = lastComma > 0 ? locName.slice(lastComma + 1).trim() : '';
      const isNz = SWD_NZ_CITY_RE.test(rawCity) || /\b(?:powerstation|spark arena|eden park|galatos|tuning fork|meow nui|wolfbrook|tsb arena|sky stadium|go media)\b/i.test(rawVenue);
      const showCountry: 'NZ' | 'AU' = isNz ? 'NZ' : 'AU';
      if (showCountry !== country) continue;

      const city =
        country === 'AU'
          ? normalizeAuCity(inferAuCityFromText(rawCity) || rawCity || 'Sydney')
          : normalizeNzCity(inferNzCityFromText(rawCity) || rawCity || 'Auckland');
      const region = country === 'AU' ? inferAuState(city, rawVenue) : inferNzRegion(city);
      const rawUrl = String(ev.url || '').trim();
      const ticketUrl = rawUrl
        ? rawUrl.replace(/^https?:\/\/frontiertouringcom\.coredna\.site/i, 'https://www.frontiertouring.com')
        : 'https://www.frontiertouring.com/search/tours';
      const imageUrl = typeof ev.image === 'string' && ev.image.startsWith('http') ? ev.image : null;

      const id = concertDedupeId(startDate, rawVenue, title);
      if (seen.has(id)) continue;
      seen.add(id);

      out.push({
        id,
        title,
        lineup_text: title,
        venue: rawVenue,
        city,
        region,
        event_date: startDate,
        event_time: null,
        ticket_url: ticketUrl,
        source: 'frontiertouring',
        image_url: imageUrl,
        country,
      });
    }
  }
  return out;
}

/**
 * Extract active tour URLs from https://thephoenix.au/ homepage, prioritizing 2027/2026 slugs.
 */
export function parsePhoenixIndexHtml(html: string): string[] {
  if (!html) return [];
  const skip = /^\/(?:archive|sign-up|contact|about|privacy|terms|feed|comments|wp-json|wp-content|event|category|tag)\b/i;
  const urls = new Set<string>();
  const re = /href="(https?:\/\/(?:www\.)?thephoenix\.au(\/[^"#?]+))"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const pathname = m[2];
    if (!pathname || pathname === '/' || skip.test(pathname)) continue;
    urls.add(m[1].replace(/\/?$/, '/'));
  }
  const list = [...urls];
  return [
    ...list.filter((u) => /202[78]/.test(u)),
    ...list.filter((u) => /2026/.test(u) && !/202[78]/.test(u)),
    ...list.filter((u) => !/202[678]/.test(u)),
  ];
}

/**
 * Parse a ThePhoenix.au tour detail page's Schema.org microdata event rows.
 */
export function parsePhoenixTourHtml(
  html: string,
  tourUrl: string,
  country: 'AU' | 'NZ' = 'AU',
): ScrapedConcert[] {
  if (!html) return [];
  const titleRaw = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  const title = decodeEntities(titleRaw)
    .replace(/\s*[-–—|]\s*ThePhoenix\.au.*$/i, '')
    .replace(/\s+202\d$/, '')
    .trim();
  if (!title) return [];

  const imgFallbackM = /src="(https:\/\/thephoenix\.au\/wp-content\/uploads\/202[5-9]\/[^"]+)"/i.exec(html);
  const fallbackImage =
    imgFallbackM && !/logo|navlogo|icon/i.test(imgFallbackM[1]) ? decodeEntities(imgFallbackM[1]) : null;

  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const startRe = /itemprop="startDate"\s+content="(\d{4}-\d{2}-\d{2})[^"]*"/gi;
  let m: RegExpExecArray | null;
  while ((m = startRe.exec(html)) !== null) {
    const eventDate = m[1];
    const before = html.slice(Math.max(0, m.index - 700), m.index);
    const after = html.slice(m.index, Math.min(html.length, m.index + 1600));
    const locM = /class="location"[^>]*>([\s\S]*?)<\/span>/i.exec(after);
    const venueM =
      /class="venue"[^>]*>([\s\S]*?)<\/span>/i.exec(after) ||
      /class="mobile-venue"[^>]*>([\s\S]*?)<\/span>/i.exec(after);
    const rawCity = locM ? stripSwdHtmlText(locM[1]) : '';
    const rawVenue = venueM ? stripSwdHtmlText(venueM[1]) : '';
    if (!rawCity || !rawVenue) continue;

    const isNz = SWD_NZ_CITY_RE.test(rawCity);
    const showCountry: 'NZ' | 'AU' = isNz ? 'NZ' : 'AU';
    if (showCountry !== country) continue;

    const city =
      country === 'AU'
        ? normalizeAuCity(inferAuCityFromText(rawCity) || rawCity)
        : normalizeNzCity(inferNzCityFromText(rawCity) || rawCity);
    const region = country === 'AU' ? inferAuState(city, rawVenue) : inferNzRegion(city);
    const venue = normalizeSwdVenueCasing(rawVenue);

    const imgMetaM = /itemprop="image"\s+content="(https?:\/\/[^"]+)"/i.exec(before);
    const imageUrl = imgMetaM ? decodeEntities(imgMetaM[1]) : fallbackImage;
    const offerM = /itemprop="offers"[\s\S]{0,400}?itemprop="url"\s+content="(https?:\/\/[^"]+)"/i.exec(after);
    const ticketUrl = offerM ? decodeEntities(offerM[1]) : tourUrl;

    const id = concertDedupeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'thephoenix',
      image_url: imageUrl,
      country,
    });
  }
  return out;
}

/**
 * Extract active tour URLs from https://yourmatebookings.com/tours/ index page.
 */
export function parseYourMateIndexHtml(html: string): string[] {
  if (!html) return [];
  const urls = new Set<string>();
  const re = /href="(https?:\/\/(?:www\.)?yourmatebookings\.com\/tours\/[^"#?]+\/?)"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    urls.add(m[1].replace(/\/?$/, '/'));
  }
  return [...urls];
}

const YOURMATE_FESTIVAL_CITIES: Array<[RegExp, string]> = [
  [/froth\s*(?:&|and)\s*fury/i, 'Adelaide'],
  [/perth\s+dethfest/i, 'Perth'],
  [/melbourne\s+dethfest/i, 'Melbourne'],
  [/brisbane\s+dethfest/i, 'Brisbane'],
  [/sydney\s+dethfest/i, 'Sydney'],
];

/**
 * Parse a Your Mate Bookings tour page `<li><h4>DD/MM/YYYY - Venue, City STATE</h4>...</li>` entries.
 */
export function parseYourMateTourHtml(
  html: string,
  tourUrl: string,
  country: 'AU' | 'NZ' = 'AU',
): ScrapedConcert[] {
  if (!html) return [];
  const titleRaw = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  const title = decodeEntities(titleRaw)
    .replace(/\s*[–—-]\s*YOURMATEBOOKINGS.*$/i, '')
    .replace(/\s*\((?:USA|US|UK|SWE|SWEDEN|BR|BRA|BRAZIL|NZ|AU|AUS|DE|GER|FR|CA|JP|NO|FI|PL)\)\s*/gi, ' ')
    .replace(/\s*(?:Return\s+to\s+Australia.*|Australian(?:\s*(?:&|and)\s*New Zealand)?\s+Tour.*|[–—-]\s*Summer\s*202\d.*)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) return [];

  const imgRe = /src="(https:\/\/yourmatebookings\.com\/wp-content\/uploads\/202[5-9]\/[^"]+)"/gi;
  let imageUrl: string | null = null;
  let im: RegExpExecArray | null;
  while ((im = imgRe.exec(html)) !== null) {
    if (/shirt|logo|banner|icon/i.test(im[1])) continue;
    imageUrl = decodeEntities(im[1]);
    break;
  }

  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const liRe = /<li[^>]*>([\s\S]*?)<\/li>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = liRe.exec(html)) !== null) {
    const block = lm[1];
    const h4M = /<h4[^>]*>([\s\S]*?)<\/h4>/i.exec(block);
    if (!h4M) continue;
    const heading = stripSwdHtmlText(h4M[1]);
    const dm = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*(.+)$/.exec(heading);
    if (!dm) continue;
    const eventDate = parseSwdDate(dm[1], dm[2], dm[3]);
    if (!eventDate) continue;

    const locRest = dm[4].trim();
    const lastComma = locRest.lastIndexOf(',');
    let rawVenue = '';
    let rawCity = '';
    if (lastComma > 0) {
      rawVenue = locRest.slice(0, lastComma).trim();
      rawCity = locRest
        .slice(lastComma + 1)
        .replace(/\s+(?:NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\s*$/i, '')
        .trim();
    } else {
      rawVenue = locRest;
      const festHit = YOURMATE_FESTIVAL_CITIES.find(([re]) => re.test(locRest));
      rawCity = festHit ? festHit[1] : locRest;
    }

    const isNz = SWD_NZ_CITY_RE.test(rawCity);
    const showCountry: 'NZ' | 'AU' = isNz ? 'NZ' : 'AU';
    if (showCountry !== country) continue;

    const city =
      country === 'AU'
        ? normalizeAuCity(inferAuCityFromText(rawCity) || rawCity || 'Sydney')
        : normalizeNzCity(inferNzCityFromText(rawCity) || rawCity || 'Auckland');
    const region = country === 'AU' ? inferAuState(city, rawVenue) : inferNzRegion(city);
    const venue = normalizeSwdVenueCasing(rawVenue);
    if (!venue) continue;

    const buyM = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>\s*Buy\s+Tickets\s*<\/a>/i.exec(block);
    let ticketUrl = buyM ? decodeEntities(buyM[1].trim()) : '';
    if (!ticketUrl) {
      const linkRe = /<a[^>]+href="(https?:\/\/[^"]+)"/gi;
      let am: RegExpExecArray | null;
      while ((am = linkRe.exec(block)) !== null) {
        if (/facebook\.com/i.test(am[1])) continue;
        ticketUrl = decodeEntities(am[1].trim());
        break;
      }
    }
    if (!ticketUrl) ticketUrl = tourUrl;

    const id = concertDedupeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'yourmate',
      image_url: imageUrl,
      country,
    });
  }
  return out;
}

/**
 * Parse Astor Theatre Perth homepage `<li>` event cards.
 */
export function parseAstorTheatreHtml(html: string): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const liRe =
    /<li[^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/(?:www\.)?astortheatreperth\.com\/events\/[^"]+)"[^>]*class="thumb"[\s\S]*?<\/li>/gi;
  let m: RegExpExecArray | null;
  while ((m = liRe.exec(html)) !== null) {
    const ticketUrl = decodeEntities(m[1].trim());
    const chunk = m[0];
    const titleM = /<h5[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>\s*<\/h5>/i.exec(chunk);
    const dateM = /<span[^>]*>([\s\S]*?)<\/span>/i.exec(chunk);
    if (!titleM || !dateM) continue;

    const title = decodeEntities(titleM[1].replace(/<[^>]+>/g, ''))
      .replace(/\.{3,}$/, '')
      .trim();
    const eventDate = parseHumanDateToIso(decodeEntities(dateM[1].replace(/<[^>]+>/g, '')));
    if (!title || !eventDate) continue;

    const imgM = /<img[^>]*src="(https?:\/\/[^"]+)"/i.exec(chunk);
    const imageUrl = imgM ? decodeEntities(imgM[1]) : null;
    const id = concertDedupeId(eventDate, 'Astor Theatre', title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title,
      lineup_text: title,
      venue: 'Astor Theatre',
      city: 'Perth',
      region: 'WA',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'astortheatre',
      image_url: imageUrl,
      country: 'AU',
    });
  }
  return out;
}

export interface DestroyAllLinesTour {
  slug: string;
  url: string;
  title: string;
  startDate: string;
  imageUrl: string | null;
}

/**
 * Parse Destroy All Lines `/tours` Webflow index page (`<div role="listitem" class="w-dyn-item">`).
 */
export function parseDestroyAllLinesIndexHtml(html: string): DestroyAllLinesTour[] {
  const out: DestroyAllLinesTour[] = [];
  const seen = new Set<string>();
  const blocks = html.split('<div role="listitem" class="w-dyn-item">').slice(1);

  for (const b of blocks) {
    const hrefM = /href="(\/tours\/[^"#?]+)"/i.exec(b);
    const titleM = /<h5[^>]*class="[^"]*tour-header[^"]*"[^>]*>([\s\S]*?)<\/h5>/i.exec(b);
    const dateM = /fs-list-field="date"[^>]*>([\s\S]*?)<\/h5>/i.exec(b);
    if (!hrefM || !titleM || !dateM) continue;

    const slug = hrefM[1].trim();
    if (seen.has(slug)) continue;
    const title = decodeEntities(titleM[1].replace(/<[^>]+>/g, ''));
    const startDate = parseHumanDateToIso(decodeEntities(dateM[1].replace(/<[^>]+>/g, '')));
    if (!title || !startDate) continue;

    const imgM = /<img[^>]*src="([^"]+)"[^>]*class="tour-thumb"/i.exec(b);
    seen.add(slug);
    out.push({
      slug,
      url: `https://www.destroyalllines.com${slug}`,
      title,
      startDate,
      imageUrl: imgM ? decodeEntities(imgM[1]) : null,
    });
  }
  return out;
}

/**
 * Parse a Destroy All Lines individual tour page (`/tours/<slug>`) into per-city ScrapedConcert rows.
 */
export function parseDestroyAllLinesTourHtml(
  html: string,
  tour: { url: string; title: string; imageUrl: string | null },
  country: 'NZ' | 'AU' = 'AU',
): ScrapedConcert[] {
  const out: ScrapedConcert[] = [];
  const seen = new Set<string>();
  const imageUrl = tour.imageUrl || extractOgImage(html);
  const items = html.split('class="date-item').slice(1);

  for (const item of items) {
    const dateHeaders = [...item.matchAll(/<div[^>]*class="[^"]*date-header[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)]
      .map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, '')));
    let eventDate: string | null = null;
    for (const h of dateHeaders) {
      const parsed = parseHumanDateToIso(h);
      if (parsed) {
        eventDate = parsed;
        break;
      }
    }
    if (!eventDate) continue;

    const showNameBlock = /class="showname-block"([\s\S]*?)class="venue-block"/i.exec(item);
    const venueBlock = /class="venue-block"([\s\S]*?)<\/div>\s*<\/div>/i.exec(item);
    const cityM = showNameBlock
      ? /<div[^>]*class="[^"]*show-name[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(showNameBlock[1])
      : null;
    const venueM = venueBlock
      ? /<div[^>]*class="[^"]*show-name[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(venueBlock[1])
      : null;

    const rawCity = cityM ? decodeEntities(cityM[1].replace(/<[^>]+>/g, '')) : '';
    const venue = venueM ? decodeEntities(venueM[1].replace(/<[^>]+>/g, '')) : `${rawCity || country} Venue`;
    if (!rawCity && !venue) continue;

    const isNzCity = DAL_NZ_ONLY_CITY_RE.test(rawCity);
    const showCountry: 'NZ' | 'AU' = isNzCity ? 'NZ' : 'AU';
    if (showCountry !== country) continue;

    const city =
      country === 'AU'
        ? normalizeAuCity(inferAuCityFromText(rawCity) || rawCity || 'Sydney')
        : normalizeNzCity(inferNzCityFromText(rawCity) || rawCity || 'Auckland');
    const region = country === 'AU' ? inferAuState(city, venue) : inferNzRegion(city);

    const supportM = /<div[^>]*class="[^"]*support[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(item);
    let supportText = '';
    if (supportM) {
      supportText = decodeEntities(supportM[1].replace(/<br\s*\/?>/gi, ' · ').replace(/<[^>]+>/g, ' '))
        .replace(/\b(?:VENUE\s+UPGRADE|NEW\s+VENUE|ALL\s+TICKETS\s+REMAIN\s+VALID[^·]*|SOLD\s+OUT|SELLING\s+FAST)\b/gi, '')
        .replace(/^with\s+/i, '')
        .replace(/[\s·-]+$/g, '')
        .replace(/^[\s·-]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
    const lineupText = [tour.title, supportText].filter(Boolean).join(' · ').slice(0, 2000);

    const buttonsSection = /class="desktop-buttons"([\s\S]*?)(?:<\/div>\s*<\/div>|$)/i.exec(item)?.[1] ||
      /class="button-wrap"([\s\S]*?)$/i.exec(item)?.[1] ||
      item;
    let ticketUrl = tour.url;
    for (const a of buttonsSection.matchAll(/<a[^>]*href="(https?:\/\/[^"]+)"/gi)) {
      const href = decodeEntities(a[1]);
      if (!/facebook\.com/i.test(href)) {
        ticketUrl = href;
        break;
      }
    }

    const id = concertDedupeId(eventDate, venue, tour.title);
    if (seen.has(id)) continue;
    seen.add(id);

    out.push({
      id,
      title: tour.title,
      lineup_text: lineupText,
      venue,
      city,
      region,
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'destroyalllines',
      image_url: imageUrl,
      country,
    });
  }
  return out;
}

/**
 * Parse Squarespace `?format=json` event calendars (Valhalla, Neck of the Woods).
 */
export function parseSquarespaceEventsJson(
  payload: unknown,
  source: ScrapedConcert['source'],
  venue: string,
  city: string,
  baseUrl: string,
  country: 'NZ' | 'AU' = 'NZ',
): ScrapedConcert[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as { upcoming?: unknown[]; items?: unknown[] };
  const list = Array.isArray(obj.upcoming) ? obj.upcoming : Array.isArray(obj.items) ? obj.items : [];
  const defaultCity = country === 'AU' ? normalizeAuCity(city) : normalizeNzCity(city);
  const timeZone = country === 'AU' ? 'Australia/Sydney' : 'Pacific/Auckland';
  const out: ScrapedConcert[] = [];

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === 'string' ? decodeEntities(item.title).trim() : '';
    const startMs = typeof item.startDate === 'number' ? item.startDate : null;
    if (!title || !startMs) continue;

    const dt = new Date(startMs);
    if (Number.isNaN(dt.getTime())) continue;
    const eventDate = new Intl.DateTimeFormat('en-CA', { timeZone }).format(dt);
    const loc =
      item.location && typeof item.location === 'object' ? (item.location as Record<string, unknown>) : null;
    const addrTitle = typeof loc?.addressTitle === 'string' ? decodeEntities(loc.addressTitle).trim() : '';
    const addrLine1 = typeof loc?.addressLine1 === 'string' ? decodeEntities(loc.addressLine1).trim() : '';
    const addrLine2 = typeof loc?.addressLine2 === 'string' ? decodeEntities(loc.addressLine2).trim() : '';
    const locationText = [addrTitle, addrLine1, addrLine2].filter(Boolean).join(' ');
    const titleCity = country === 'AU' ? inferAuCityFromText(title) : inferNzCityFromText(title);
    const locCity = country === 'AU' ? inferAuCityFromText(locationText) : inferNzCityFromText(locationText);
    const eventCity =
      country === 'AU'
        ? normalizeAuCity(titleCity || locCity || defaultCity)
        : normalizeNzCity(titleCity || locCity || defaultCity);
    const eventVenue =
      eventCity !== defaultCity
        ? addrTitle && !/\bvalhalla\b/i.test(addrTitle) && locCity !== defaultCity
          ? addrTitle
          : `${eventCity} Venue`
        : venue;
    const eventRegion = country === 'AU' ? inferAuState(eventCity, locationText) : inferNzRegion(eventCity);
    const fullUrl = typeof item.fullUrl === 'string' ? item.fullUrl.trim() : '';
    const ticketUrl = fullUrl.startsWith('http') ? fullUrl : `${baseUrl}${fullUrl}`;
    const rawAsset = typeof item.assetUrl === 'string' ? item.assetUrl.trim() : '';
    const bodyHtml = typeof item.body === 'string' ? item.body : '';
    const bodyImgMatch =
      /(?:data-src|src)=["'](https:\/\/images\.squarespace-cdn\.com\/[^"']+)["']|(https:\/\/images\.squarespace-cdn\.com\/[^"'\s<>]+)/i.exec(
        bodyHtml,
      );
    const bodyImgUrl = bodyImgMatch ? decodeEntities(bodyImgMatch[1] || bodyImgMatch[2]) : null;
    const imageUrl =
      rawAsset.startsWith('http') && !rawAsset.endsWith('/') ? rawAsset : bodyImgUrl;

    out.push({
      id: concertDedupeId(eventDate, eventVenue, title),
      title,
      lineup_text: title,
      venue: eventVenue,
      city: eventCity,
      region: eventRegion,
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source,
      image_url: imageUrl,
      country,
    });
  }
  return out;
}

/**
 * Parse Studio The Venue's `/events-calendar/` HTML table rows.
 */
export function parseStudioVenueHtml(html: string): ScrapedConcert[] {
  const tableSection = html.split('<div class="tour upcoming">')[1];
  if (!tableSection) return [];
  const rows = tableSection.split('<tr>').slice(1);
  const out: ScrapedConcert[] = [];

  for (const row of rows) {
    const chunk = row.split('</tr>')[0] || row;
    const monthMatch = /class="[^"]*tour-month[^"]*">([A-Za-z]+)</i.exec(chunk);
    const dayMatch = /class="[^"]*tour-day[^"]*">(\d{1,2})/i.exec(chunk);
    const yearMatch = /class="[^"]*tour-year[^"]*">(\d{4})/i.exec(chunk);
    const titleMatch = /class="[^"]*tour-venue[^"]*">([\s\S]*?)<\/td>/i.exec(chunk);
    if (!monthMatch || !dayMatch || !yearMatch || !titleMatch) continue;

    const month = MONTHS[monthMatch[1].slice(0, 3).toLowerCase()];
    if (!month) continue;
    const eventDate = `${yearMatch[1]}-${month}-${dayMatch[1].padStart(2, '0')}`;
    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim();
    if (!title) continue;

    const btnMatch = /<a[^>]*href="([^"]+)"[^>]*class="[^"]*tour-button/i.exec(chunk);
    const moreMatch = /class="tour-more">\s*<a[^>]*href="([^"]+)"/i.exec(chunk);
    let ticketUrl = (btnMatch?.[1] || moreMatch?.[1] || 'https://studiovenue.co.nz/events-calendar/').trim();
    ticketUrl = decodeEntities(ticketUrl).replace(/[?&]fbclid=[^&]+/gi, '').replace(/\?$/, '');

    out.push({
      id: concertDedupeId(eventDate, 'Studio', title),
      title,
      lineup_text: title,
      venue: 'Studio The Venue',
      city: 'Auckland',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'studio',
      image_url: null,
    });
  }
  return out;
}

/**
 * Parse Big Fan's `/events` Webflow cards (`events-item w-dyn-item`).
 */
export function parseBigFanHtml(html: string): ScrapedConcert[] {
  const blocks = html.split('class="events-item w-dyn-item"').slice(1);
  const now = new Date();
  const curYear = now.getUTCFullYear();
  const curMonth = now.getUTCMonth() + 1;
  const out: ScrapedConcert[] = [];

  for (const block of blocks) {
    const linkMatch = /<a[^>]*href="(https?:\/\/[^"]+)"/i.exec(block);
    const dateMatch = /<div class="event__date">(\d{1,2})\s+([A-Za-z]{3})/i.exec(block);
    const titleMatch = /<div class="event__date">[\s\S]*?<\/div>\s*<div>([\s\S]*?)<\/div>/i.exec(block);
    if (!linkMatch || !dateMatch || !titleMatch) continue;

    const month = MONTHS[dateMatch[2].toLowerCase()];
    if (!month) continue;
    const ticketUrl = decodeEntities(linkMatch[1].trim());
    const urlYearMatch = /\/(202\d)\//.exec(ticketUrl);
    const year = urlYearMatch ? Number(urlYearMatch[1]) : Number(month) < curMonth ? curYear + 1 : curYear;
    const eventDate = `${year}-${month}-${dateMatch[1].padStart(2, '0')}`;
    const title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim();
    if (!title) continue;

    const imgMatch = /<img[^>]*src="(https?:\/\/[^"]+)"/i.exec(block);

    out.push({
      id: concertDedupeId(eventDate, 'Big Fan', title),
      title,
      lineup_text: title,
      venue: 'Big Fan',
      city: 'Auckland',
      region: 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'bigfan',
      image_url: imgMatch ? decodeEntities(imgMatch[1]) : null,
    });
  }
  return out;
}

async function fetchText(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  }
}

async function fetchMuzeekProfile(profileId: string, start: number): Promise<unknown> {
  try {
    const res = await fetch('https://muzeek.com/include/ajax/bookinglistjson', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `profile=${profileId}&start=${start}&rosterids=&search=`,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const FLICKET_NZ_ORGS: Array<{ slug: string; orgId: string }> = [
  { slug: 'collectiveminds', orgId: 'a2b84af7-ad09-4960-a38d-5710042d21e4' },
  { slug: 'audiologytouring', orgId: 'dc62e804-96fa-4fff-bf26-6ca4c6fbd1d9' },
  { slug: 'fuzen', orgId: '9c5e1b96-a193-4798-a3d0-9905b5cd8336' },
  { slug: 'northernbass', orgId: '9c46120b-ba52-4fae-b6ac-1d93ba101ae2' },
  { slug: 'synthony', orgId: '6d02b896-b34c-49d6-9b8e-d1f8f78883af' },
];

const FLICKET_EVENTS_QUERY = `
query events($first: Int, $orderBy: EventOrderByInput) {
  events(first: $first, orderBy: $orderBy) {
    edges {
      node {
        id
        title
        startDate
        hasEventEnded
        description
        artists { name }
        thumbnail { directory fileName }
        venue { name }
      }
    }
  }
}
`;

const FLICKET_LINEUP_HEADER_RE = /\b(?:line-?up|featuring|with\s+special\s+guests?)\b/i;
const FLICKET_LINEUP_SKIP_RE = /^(?:a\s*[-–—]\s*z|alphabetical(?:\s+order)?|headliners?|supports?|special\s+guests?)$/i;
const FLICKET_LINEUP_STOP_RE = /\b(?:plus\s+phase|more\s+to\s+be\s+announced|tba|tickets?|on\s+sale|pre-?sale)\b/i;

/**
 * Fallback parser for Flicket Slate rich-text `description` JSON when `artists` is empty
 * (e.g. ULTRA NEW ZEALAND 2027 puts its Phase One lineup directly inside `description`).
 */
export function extractFlicketDescriptionLineup(description: string | null | undefined): string[] {
  if (!description || typeof description !== 'string') return [];
  let blocks: Array<{ children?: Array<{ text?: string }> }>;
  try {
    const parsed = JSON.parse(description);
    if (!Array.isArray(parsed)) return [];
    blocks = parsed;
  } catch {
    return [];
  }

  const lines = blocks.map((b) =>
    (Array.isArray(b?.children) ? b.children.map((c) => c?.text || '').join('') : '')
      .replace(/\s+/g, ' ')
      .trim(),
  );

  const headerIdx = lines.findIndex((l) => l.length > 0 && l.length <= 90 && FLICKET_LINEUP_HEADER_RE.test(l));
  if (headerIdx === -1) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      if (out.length >= 2) break;
      continue;
    }
    if (FLICKET_LINEUP_SKIP_RE.test(line)) continue;
    if (FLICKET_LINEUP_STOP_RE.test(line) || line.length > 65) break;
    if (line.length < 2 || line.length > 55) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out.length >= 2 ? out : [];
}

export function parseFlicketEventsPayload(payload: unknown, slug: string): ScrapedConcert[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as {
    data?: {
      events?: {
        edges?: Array<{
          node?: {
            id?: string;
            title?: string;
            startDate?: string;
            hasEventEnded?: boolean;
            description?: string | null;
            artists?: Array<{ name?: string | null }>;
            thumbnail?: { directory?: string | null; fileName?: string | null } | null;
            venue?: { name?: string | null } | null;
          };
        }>;
      };
    };
  }).data;
  const edges = data?.events?.edges || [];
  const out: ScrapedConcert[] = [];

  for (const edge of edges) {
    const node = edge?.node;
    if (!node || node.hasEventEnded || !node.id || !node.title || !node.startDate) continue;
    const dt = new Date(node.startDate);
    if (Number.isNaN(dt.getTime())) continue;
    const eventDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(dt);
    const eventTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Pacific/Auckland',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
    const title = node.title.trim();
    const venue = (node.venue?.name || 'NZ Venue').trim();
    const city = inferEventfindaCity(venue, title, 'Auckland');
    const structuredArtists = (node.artists || [])
      .map((a) => (a?.name || '').trim())
      .filter(Boolean);
    const artistNames =
      structuredArtists.length > 0 ? structuredArtists : extractFlicketDescriptionLineup(node.description);
    const lineup = artistNames.length > 0 ? artistNames.join(', ').slice(0, 2000) : title;
    const imageUrl =
      node.thumbnail?.directory && node.thumbnail?.fileName
        ? `https://storage.googleapis.com/flicket-uploads/${node.thumbnail.directory}/${node.thumbnail.fileName}`
        : null;

    out.push({
      id: concertDedupeId(eventDate, venue, title),
      title,
      lineup_text: lineup,
      venue,
      city,
      region: inferNzRegion(city),
      event_date: eventDate,
      event_time: eventTime,
      ticket_url: `https://${slug}.flicket.co.nz/events/${node.id}`,
      source: 'flicket',
      image_url: imageUrl,
    });
  }
  return out;
}

export function extractOgImage(html: string): string | null {
  if (!html) return null;
  const m =
    /<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']|<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i.exec(
      html,
    );
  const url = m ? decodeEntities((m[1] || m[2] || '').trim()) : '';
  return url.startsWith('http') ? url : null;
}

async function fetchFlicketOrgEvents(slug: string, orgId: string): Promise<ScrapedConcert[]> {
  try {
    const res = await fetch('https://api.flicket.co.nz/graphql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apollo-require-preflight': 'true',
        'Flicket-Org-Id': orgId,
        Origin: `https://${slug}.flicket.co.nz`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      body: JSON.stringify({
        query: FLICKET_EVENTS_QUERY,
        variables: { first: 30, orderBy: { startDate: 'DESC' } },
      }),
    });
    if (!res.ok) return [];
    const payload = await res.json();
    const events = parseFlicketEventsPayload(payload, slug);
    const missingImg = events.filter((ev) => !ev.image_url).slice(0, 3);
    if (missingImg.length > 0) {
      await Promise.all(
        missingImg.map(async (ev) => {
          const html = await fetchText(ev.ticket_url);
          const ogImg = extractOgImage(html);
          if (ogImg) ev.image_url = ogImg;
        }),
      );
    }
    return events;
  } catch {
    return [];
  }
}

async function fetchTicketmasterEvents(apiKey: string, country: 'NZ' | 'AU' = 'NZ'): Promise<ScrapedConcert[]> {
  if (!apiKey) return [];
  try {
    const qs = new URLSearchParams({
      countryCode: country,
      classificationName: 'music',
      size: '200',
      sort: 'date,asc',
      apikey: apiKey,
    });
    const res = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      _embedded?: {
        events?: Array<{
          id: string;
          name: string;
          url?: string;
          dates?: { start?: { localDate?: string; localTime?: string } };
          images?: Array<{ url: string; width?: number }>;
          _embedded?: {
            venues?: Array<{ name?: string; city?: { name?: string }; state?: { stateCode?: string; name?: string } }>;
            attractions?: Array<{ name?: string }>;
          };
        }>;
      };
    };

    const fallbackUrl = country === 'AU' ? 'https://www.ticketmaster.com.au' : 'https://www.ticketmaster.co.nz';
    const defaultCity = country === 'AU' ? 'Sydney' : 'Auckland';
    const out: ScrapedConcert[] = [];
    for (const ev of data._embedded?.events || []) {
      const eventDate = ev.dates?.start?.localDate;
      if (!eventDate) continue;
      const venueObj = ev._embedded?.venues?.[0];
      const venue = venueObj?.name || `${country} Venue`;
      const rawCity = venueObj?.city?.name || defaultCity;
      const city = country === 'AU' ? normalizeAuCity(rawCity) : normalizeNzCity(rawCity);
      const region =
        country === 'AU'
          ? inferAuState(city, venueObj?.state?.stateCode || venueObj?.state?.name || '')
          : inferNzRegion(city);
      const attractions = (ev._embedded?.attractions || []).map((a) => a.name).filter(Boolean);
      const bestImg = (ev.images || []).sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || null;

      out.push({
        id: concertDedupeId(eventDate, venue, ev.name),
        title: ev.name,
        lineup_text: [ev.name, ...attractions].join(' · '),
        venue,
        city,
        region,
        event_date: eventDate,
        event_time: ev.dates?.start?.localTime?.slice(0, 5) || null,
        ticket_url: ev.url || fallbackUrl,
        source: 'ticketmaster',
        image_url: bestImg,
        country,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchTicketmasterNz(apiKey: string): Promise<ScrapedConcert[]> {
  return fetchTicketmasterEvents(apiKey, 'NZ');
}

export function parseCentralConcertsFeed(
  payload: unknown,
  expectedCountry: 'NZ' | 'AU',
  maxAgeHours = 48,
): ScrapedConcert[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as {
    generatedAt?: unknown;
    country?: unknown;
    concerts?: unknown;
  };
  if (String(obj.country || '').toUpperCase() !== expectedCountry) return null;
  if (typeof obj.generatedAt !== 'string') return null;
  const ts = Date.parse(obj.generatedAt);
  if (Number.isNaN(ts)) return null;
  if (Date.now() - ts > maxAgeHours * 3600000) return null;
  if (!Array.isArray(obj.concerts) || obj.concerts.length === 0) return null;

  const out: ScrapedConcert[] = [];
  for (const raw of obj.concerts) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const eventDate = typeof item.event_date === 'string' ? item.event_date.trim() : '';
    if (!id || !title || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) continue;
    const img = typeof item.image_url === 'string' ? item.image_url.trim() : '';
    out.push({
      id,
      title,
      lineup_text: typeof item.lineup_text === 'string' ? item.lineup_text.trim() : title,
      venue: typeof item.venue === 'string' ? item.venue.trim() : `${expectedCountry} Venue`,
      city: typeof item.city === 'string' ? item.city.trim() : expectedCountry === 'AU' ? 'Sydney' : 'Auckland',
      region: typeof item.region === 'string' ? item.region.trim() : expectedCountry === 'AU' ? 'NSW' : 'North Island',
      event_date: eventDate,
      event_time: typeof item.event_time === 'string' && item.event_time.trim() ? item.event_time.trim() : null,
      ticket_url: typeof item.ticket_url === 'string' ? item.ticket_url.trim() : '',
      source: (typeof item.source === 'string' ? item.source.trim() : 'eventfinda') as ScrapedConcert['source'],
      image_url: img && !img.endsWith('/') ? img : null,
      category: typeof item.category === 'string' ? item.category : null,
      country: expectedCountry,
    });
  }
  return out.length > 0 ? out : null;
}

async function fetchCentralConcertsFeed(
  baseUrl: string,
  country: 'NZ' | 'AU',
): Promise<ScrapedConcert[] | null> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  if (!cleanBase || !/^https?:\/\//i.test(cleanBase)) return null;
  try {
    const res = await fetch(`${cleanBase}/${country.toLowerCase()}-concerts.json`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json = await res.json();
    return parseCentralConcertsFeed(json, country);
  } catch {
    return null;
  }
}

export type MatchedConcert = ScrapedConcert & { matchedArtists: string[] };

export const ALL_CONCERT_LOCK_FIELDS = [
  'title',
  'venue',
  'city',
  'region',
  'event_date',
  'event_time',
  'ticket_url',
  'lineup_text',
  'matched_artists',
  'genre',
  'image_url',
] as const;

export type ConcertLockField = (typeof ALL_CONCERT_LOCK_FIELDS)[number];

export interface ExistingConcertRow {
  id: string;
  title: string;
  matched_artists_json: string;
  lineup_text: string | null;
  venue: string;
  city: string;
  region: string;
  event_date: string;
  event_time: string | null;
  ticket_url: string;
  source: string;
  image_url: string | null;
  genre: string | null;
  locked_fields_json?: string | null;
}

export interface ConcertResolvedFields {
  title: string;
  venue: string;
  city: string;
  region: string;
  event_date: string;
  event_time: string | null;
  ticket_url: string;
  lineup_text: string;
  matchedArtists: string[];
  genre: string;
  image_url: string | null;
}

/**
 * Resolve concert fields when a daily scraper meets an existing DB row.
 * Fields listed in `locked_fields_json` (or all fields for `source === 'manual'`)
 * are preserved verbatim; unlocked fields accept incoming scraper values.
 */
export function applyConcertFieldLocks(
  existing: ExistingConcertRow,
  incoming: ConcertResolvedFields,
): ConcertResolvedFields {
  let parsedLocks: string[] = [];
  if (existing.locked_fields_json) {
    try {
      const raw = JSON.parse(existing.locked_fields_json);
      if (Array.isArray(raw)) parsedLocks = raw.filter((x): x is string => typeof x === 'string');
    } catch {
      parsedLocks = [];
    }
  }
  const locked =
    existing.source === 'manual' ? new Set<string>(ALL_CONCERT_LOCK_FIELDS) : new Set<string>(parsedLocks);

  let existingMatched: string[] = [];
  try {
    const raw = JSON.parse(existing.matched_artists_json || '[]');
    if (Array.isArray(raw)) existingMatched = raw.filter((x): x is string => typeof x === 'string');
  } catch {
    existingMatched = [];
  }

  return {
    title: locked.has('title') ? existing.title : incoming.title,
    venue: locked.has('venue') ? existing.venue : incoming.venue,
    city: locked.has('city') ? existing.city : incoming.city,
    region: locked.has('region') ? existing.region : incoming.region,
    event_date: locked.has('event_date') ? existing.event_date : incoming.event_date,
    event_time: locked.has('event_time') ? existing.event_time : incoming.event_time,
    ticket_url: locked.has('ticket_url') ? existing.ticket_url : incoming.ticket_url,
    lineup_text: locked.has('lineup_text') ? existing.lineup_text || '' : incoming.lineup_text,
    matchedArtists: locked.has('matched_artists') ? existingMatched : incoming.matchedArtists,
    genre: locked.has('genre') ? existing.genre || 'Other' : incoming.genre,
    image_url: locked.has('image_url') ? existing.image_url : incoming.image_url ?? existing.image_url,
  };
}

/**
 * Normalized title prefix key for deduplicating same-date, same-city gigs
 * across sources with minor venue-name differences (e.g. "The Civic" vs "The Civic Theatre",
 * "Whammy Bar / Double Whammy" vs "Double Whammy").
 */
export function concertTitleKey(title: string): string {
  const cleaned = title
    .replace(/^(?:venue\s+change|new\s+venue|venue\s+upgrade|sold\s+out)\s*[|–—:-]\s*/i, '')
    .replace(/\s*\|\s*(?:new\s+venue|venue\s+upgrade|sold\s+out|extra\s+show)\b.*/i, '')
    .replace(
      /\s*\((?:usa?|uk|can(?:ada)?|aus(?:tralia)?|nz|new\s+zealand|swe(?:den)?|bra(?:zil)?|jpn|japan|ger(?:many)?|fra(?:nce)?|ire(?:land)?|nor(?:way)?|fin(?:land)?|pol(?:and)?|de|fr|nl|it|es)\)/gi,
      '',
    )
    .replace(/&/g, ' and ')
    .replace(
      /\s*[|–—-]\s*(?:auckland|wellington|christchurch|dunedin|hamilton|tauranga|new\s+zealand|nz|sydney|melbourne|brisbane|perth|adelaide|hobart|canberra|gold\s+coast|newcastle|darwin|australia|aus|nsw|vic|qld|wa|sa|tas|act|nt)\s*$/i,
      '',
    )
    .replace(/\b(?:aotearoa|new\s+zealand|nz|australia|aus|tour|202\d|new\s+venue|sold\s+out)\b/gi, '');
  const slug = normalizedText(cleaned).split(' ').filter(Boolean).slice(0, 3).join('-');
  return slug.length >= 5 ? slug : '';
}

/**
 * Deduplicate and merge concerts within a batch:
 * - Festivals collapse onto their canonical `festival:` ID (never merged with sideshows/normal gigs).
 * - Normal gigs on the same `event_date` merge whenever they share ANY matched artist
 *   (regardless of alphabetical order or venue-name differences across sources),
 *   or share the same `(event_date, city, titlePrefix)` for discovery gigs.
 */
export function dedupeAndMergeConcerts(items: MatchedConcert[]): Map<string, MatchedConcert> {
  const matchedById = new Map<string, MatchedConcert>();
  const artistDateToKey = new Map<string, string>();
  const festSlugDateToKey = new Map<string, string>();
  const titleCityDateToKey = new Map<string, string>();

  for (const c of items) {
    const festInfo = extractFestivalInfo(c.title, c.event_date, c.city);
    const festId = festInfo?.id ?? null;
    const itemTitle = festInfo?.performer ? festInfo.festivalTitle : c.title;
    const hasStructuredLineup = !isTitleOnlyLineup(c.lineup_text, c.title);
    const itemLineup =
      festInfo?.performer
        ? hasStructuredLineup
          ? mergeLineupText(festInfo.performer, c.lineup_text)
          : festInfo.performer
        : c.lineup_text;

    const titleKey = !festId ? concertTitleKey(itemTitle) : '';
    const titleCityDateKey = titleKey ? `${c.event_date}:${normalizedText(c.city)}:${titleKey}` : '';

    let key: string;
    if (festInfo) {
      // Same (seasonYear, slug, exact event_date) collapses city-label mismatches (e.g. Rotorua vs Tauranga)
      // while keeping multi-city touring festivals on different dates (e.g. Auckland Feb 21 vs Sydney Feb 7) separate.
      const slugDateKey = `${festInfo.seasonYear}:${festInfo.slug}:${c.event_date}`;
      if (matchedById.has(festInfo.id)) {
        key = festInfo.id;
      } else if (festSlugDateToKey.has(slugDateKey)) {
        key = festSlugDateToKey.get(slugDateKey)!;
      } else {
        key = festInfo.id;
      }
      festSlugDateToKey.set(slugDateKey, key);
    } else {
      let existingKey: string | undefined;
      for (const artist of c.matchedArtists) {
        const ak = `${c.event_date}:${normalizedText(artist)}`;
        const found = artistDateToKey.get(ak);
        if (found) {
          existingKey = found;
          break;
        }
      }
      if (!existingKey && titleCityDateKey) {
        existingKey = titleCityDateToKey.get(titleCityDateKey);
      }
      if (existingKey) {
        key = existingKey;
      } else if (matchedById.has(c.id)) {
        key = c.id;
      } else {
        key =
          c.matchedArtists.length > 0
            ? `${c.event_date}:artist:${normalizedText(c.matchedArtists[0])}`
            : c.id;
      }
    }

    const prev = matchedById.get(key);
    if (prev) {
      prev.matchedArtists = [...new Set([...prev.matchedArtists, ...c.matchedArtists])].sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' }),
      );
      if (festId) {
        if (c.event_date < prev.event_date) prev.event_date = c.event_date;
        prev.title = preferCleanerFestivalTitle(prev.title, itemTitle);
        prev.lineup_text = mergeLineupText(prev.lineup_text, itemLineup);
      } else {
        const prevTitle = prev.title;
        prev.title = preferRicherConcertTitle(prevTitle, itemTitle);
        prev.lineup_text = mergeNormalConcertLineup(
          prev.lineup_text,
          prevTitle,
          itemLineup,
          itemTitle,
          prev.title,
        );
      }
      if (!prev.image_url && c.image_url) prev.image_url = c.image_url;
      if (!prev.category && c.category) prev.category = c.category;
    } else {
      matchedById.set(key, {
        ...c,
        id: key,
        title: itemTitle,
        lineup_text: itemLineup,
        matchedArtists: [...c.matchedArtists],
      });
    }

    if (!festId) {
      const mergedArtists = matchedById.get(key)!.matchedArtists;
      for (const artist of mergedArtists) {
        artistDateToKey.set(`${c.event_date}:${normalizedText(artist)}`, key);
      }
      if (titleCityDateKey) titleCityDateToKey.set(titleCityDateKey, key);
    }
  }

  return matchedById;
}

export async function runConcertsSync(
  env: Env,
  batch: ConcertBatchJob = 'concerts_nz_aggregators',
): Promise<{ processed: number; found: number }> {
  const [artistsRes, djArtistsRes, bl, tmRow] = await Promise.all([
    env.DB.prepare('SELECT mbid, name, aliases_json, genre FROM artists WHERE active = 1').all<
      Pick<ArtistRow, 'mbid' | 'name'> & { aliases_json: string | null; genre: string | null }
    >(),
    env.DB.prepare('SELECT id, name, aliases_json, mbid FROM dj_artists WHERE active = 1')
      .all<{ id: string; name: string; aliases_json: string; mbid: string | null }>()
      .catch(() => ({ results: [] })),
    getBlacklistSets(env.DB),
    getSettingValue(env.DB, 'ticketmaster_api_key'),
  ]);

  // Merge active release-tracker artists and active DJs (with aliases mapped back to canonical name)
  const combinedTracked: Array<{ name: string; mbid: string }> = [...artistsRes.results];
  const seenTrackedNames = new Set(artistsRes.results.map((a) => a.name.trim().toLowerCase()));
  const aliasToCanonical = new Map<string, string>();
  const djNamesLower = new Set<string>();

  for (const a of artistsRes.results) {
    const canon = a.name.trim();
    if (!a.aliases_json || a.aliases_json === '[]') continue;
    try {
      for (const rawAlias of JSON.parse(a.aliases_json) as string[]) {
        const alias = (rawAlias || '').trim();
        const aliasKey = alias.toLowerCase();
        if (alias.length >= 4 && !seenTrackedNames.has(aliasKey)) {
          seenTrackedNames.add(aliasKey);
          aliasToCanonical.set(aliasKey, canon);
          combinedTracked.push({ name: alias, mbid: a.mbid });
        }
      }
    } catch {
      // ignore invalid aliases JSON
    }
  }

  for (const dj of djArtistsRes.results) {
    const canon = dj.name.trim();
    if (!canon) continue;
    const key = canon.toLowerCase();
    djNamesLower.add(key);
    const djMbid = dj.mbid || `dj:${dj.id}`;
    if (!seenTrackedNames.has(key)) {
      seenTrackedNames.add(key);
      combinedTracked.push({ name: canon, mbid: djMbid });
    }
    let aliases: string[] = [];
    try {
      aliases = JSON.parse(dj.aliases_json || '[]') as string[];
    } catch {
      aliases = [];
    }
    for (const rawAlias of aliases) {
      const alias = rawAlias.trim();
      const aliasKey = alias.toLowerCase();
      if (alias.length >= 4 && !seenTrackedNames.has(aliasKey)) {
        seenTrackedNames.add(aliasKey);
        aliasToCanonical.set(aliasKey, canon);
        combinedTracked.push({ name: alias, mbid: djMbid });
      }
    }
  }

  const tmKey = tmRow || '';

  // Fetch a single NZ/AU batch well under Cloudflare Workers Free's 50-subrequest limit.
  // If a central concerts feed URL is configured, fetch the pre-scraped JSON in 1 request first
  // (falling back seamlessly to the built-in scrapers if unavailable or stale).
  const batchCountry: 'NZ' | 'AU' = batch.startsWith('concerts_au_') ? 'AU' : 'NZ';
  let allScraped: ScrapedConcert[] = [];
  const festivalLineups: Array<{ slugMatch: string; cityMatch?: string; lineup: string }> = [];

  const isPrimaryAggregatorBatch =
    batch === 'concerts_nz_aggregators' || batch === 'concerts_au_aggregators';
  const configuredFeedUrl =
    (await getSettingValue(env.DB, 'concerts_feed_url')) || env.CONCERTS_FEED_URL || '';
  const centralFeedConcerts =
    isPrimaryAggregatorBatch && configuredFeedUrl.trim()
      ? await fetchCentralConcertsFeed(configuredFeedUrl, batchCountry)
      : null;

  if (centralFeedConcerts && centralFeedConcerts.length > 0) {
    allScraped = centralFeedConcerts;
  } else if (batch === 'concerts_nz_aggregators') {
    const [utrAkl, utrWlg, utrChc, utrDun, utrWai, utrBop, utrAll, mosh1, mosh2, mosh3, mosh4, tmEvents, ...flicketLists] =
      await Promise.all([
        fetchText('https://www.undertheradar.co.nz/panels/shows/showPanelListAjax.php?regionID=1&limit=200&offset=0'),
        fetchText('https://www.undertheradar.co.nz/panels/shows/showPanelListAjax.php?regionID=18&limit=200&offset=0'),
        fetchText('https://www.undertheradar.co.nz/panels/shows/showPanelListAjax.php?regionID=3&limit=200&offset=0'),
        fetchText('https://www.undertheradar.co.nz/panels/shows/showPanelListAjax.php?regionID=11&limit=200&offset=0'),
        fetchText('https://www.undertheradar.co.nz/panels/shows/showPanelListAjax.php?regionID=16&limit=200&offset=0'),
        fetchText('https://www.undertheradar.co.nz/panels/shows/showPanelListAjax.php?regionID=2&limit=200&offset=0'),
        fetchText('https://www.undertheradar.co.nz/panels/shows/showPanelListAjax.php?regionID=&limit=200&offset=0'),
        fetchText('https://www.moshtix.co.nz/v2/search?country=NZ&category=music&Page=1'),
        fetchText('https://www.moshtix.co.nz/v2/search?country=NZ&category=music&Page=2'),
        fetchText('https://www.moshtix.co.nz/v2/search?country=NZ&category=music&Page=3'),
        fetchText('https://www.moshtix.co.nz/v2/search?country=NZ&category=music&Page=4'),
        fetchTicketmasterNz(tmKey),
        ...FLICKET_NZ_ORGS.map((org) => fetchFlicketOrgEvents(org.slug, org.orgId)),
      ]);
    allScraped = [
      ...parseUtrHtml(utrAkl),
      ...parseUtrHtml(utrWlg),
      ...parseUtrHtml(utrChc),
      ...parseUtrHtml(utrDun),
      ...parseUtrHtml(utrWai),
      ...parseUtrHtml(utrBop),
      ...parseUtrHtml(utrAll),
      ...extractJsonLdEvents(mosh1, 'moshtix', 'NZ Venue', 'Auckland', 'https://www.moshtix.co.nz'),
      ...extractJsonLdEvents(mosh2, 'moshtix', 'NZ Venue', 'Auckland', 'https://www.moshtix.co.nz'),
      ...extractJsonLdEvents(mosh3, 'moshtix', 'NZ Venue', 'Auckland', 'https://www.moshtix.co.nz'),
      ...extractJsonLdEvents(mosh4, 'moshtix', 'NZ Venue', 'Auckland', 'https://www.moshtix.co.nz'),
      ...tmEvents,
      ...flicketLists.flat(),
    ];
  } else if (batch === 'concerts_nz_eventfinda') {
    const [
      efAkl1,
      efAkl2,
      efWlg1,
      efWlg2,
      efCan,
      efOta,
      efWai,
      efBop,
      efHbg,
      efTar,
      efStudio,
      efTsbArena,
      efWolfbrook,
      efValhalla,
      efWhammy,
      efNeckOfTheWoods,
      efDingDong,
      efBigFan,
      efMothership,
      efMeow,
      efDarkroom,
      efLastPlace,
      efCrownHotel,
      efAklDomain,
      efAklTownHall,
      efTheCivic,
      efMichaelFowler,
    ] = await Promise.all([
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/auckland'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/auckland/page/2'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/wellington'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/wellington/page/2'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/canterbury'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/otago'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/waikato'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/bay-of-plenty'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/hawkes-bay-gisborne'),
      fetchText('https://www.eventfinda.co.nz/concerts-gig-guide/events/taranaki'),
      fetchText('https://www.eventfinda.co.nz/venue/studio'),
      fetchText('https://www.eventfinda.co.nz/venue/tsb-bank-arena-wellington'),
      fetchText('https://www.eventfinda.co.nz/venue/wolfbrook-arena-christchurch'),
      fetchText('https://www.eventfinda.co.nz/venue/valhalla-wellington'),
      fetchText('https://www.eventfinda.co.nz/venue/auckland-whammy'),
      fetchText('https://www.eventfinda.co.nz/venue/neck-of-the-woods-auckland'),
      fetchText('https://www.eventfinda.co.nz/venue/ding-dong-lounge-auckland'),
      fetchText('https://www.eventfinda.co.nz/venue/big-fan-auckland'),
      fetchText('https://www.eventfinda.co.nz/venue/the-mothership-auckland'),
      fetchText('https://www.eventfinda.co.nz/venue/meow-wellington'),
      fetchText('https://www.eventfinda.co.nz/venue/darkroom-christchurch'),
      fetchText('https://www.eventfinda.co.nz/venue/last-place-hamilton'),
      fetchText('https://www.eventfinda.co.nz/venue/crown-hotel-dunedin'),
      fetchText('https://www.eventfinda.co.nz/whatson/events/auckland-domain'),
      fetchText('https://www.eventfinda.co.nz/venue/auckland-town-hall'),
      fetchText('https://www.eventfinda.co.nz/venue/the-civic-auckland'),
      fetchText('https://www.eventfinda.co.nz/venue/michael-fowler-centre-wellington'),
    ]);
    allScraped = [
      ...parseEventfindaHtml(efAkl1, 'Auckland'),
      ...parseEventfindaHtml(efAkl2, 'Auckland'),
      ...parseEventfindaHtml(efWlg1, 'Wellington'),
      ...parseEventfindaHtml(efWlg2, 'Wellington'),
      ...parseEventfindaHtml(efCan, 'Christchurch'),
      ...parseEventfindaHtml(efOta, 'Dunedin'),
      ...parseEventfindaHtml(efWai, 'Hamilton'),
      ...parseEventfindaHtml(efBop, 'Tauranga'),
      ...parseEventfindaHtml(efHbg, 'Napier'),
      ...parseEventfindaHtml(efTar, 'New Plymouth'),
      ...parseEventfindaHtml(efStudio, 'Auckland'),
      ...parseEventfindaHtml(efTsbArena, 'Wellington'),
      ...parseEventfindaHtml(efWolfbrook, 'Christchurch'),
      ...parseEventfindaHtml(efValhalla, 'Wellington'),
      ...parseEventfindaHtml(efWhammy, 'Auckland'),
      ...parseEventfindaHtml(efNeckOfTheWoods, 'Auckland'),
      ...parseEventfindaHtml(efDingDong, 'Auckland'),
      ...parseEventfindaHtml(efBigFan, 'Auckland'),
      ...parseEventfindaHtml(efMothership, 'Auckland'),
      ...parseEventfindaHtml(efMeow, 'Wellington'),
      ...parseEventfindaHtml(efDarkroom, 'Christchurch'),
      ...parseEventfindaHtml(efLastPlace, 'Hamilton'),
      ...parseEventfindaHtml(efCrownHotel, 'Dunedin'),
      ...parseEventfindaHtml(efAklDomain, 'Auckland'),
      ...parseEventfindaHtml(efAklTownHall, 'Auckland'),
      ...parseEventfindaHtml(efTheCivic, 'Auckland'),
      ...parseEventfindaHtml(efMichaelFowler, 'Wellington'),
    ];
  } else if (batch === 'concerts_au_aggregators') {
    // 20 fetches total (all live-verified HTTP 200; well under Workers Free's 50-subrequest limit)
    const [
      mosh1,
      mosh2,
      mosh3,
      mosh4,
      mosh5,
      mosh6,
      moshFest1,
      moshFest2,
      moshFest3,
      moshFest4,
      moshFestShort,
      tmEvents,
      efSyd1,
      efSyd2,
      efMel1,
      efMel2,
      efBne,
      efPer,
      efAdl,
      efGc,
      frontierAuHtml,
    ] = await Promise.all([
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&Page=1'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&Page=2'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&Page=3'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&Page=4'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&Page=5'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&Page=6'),
      fetchText('https://www.moshtix.com.au/v2/search?query=festival&country=AU&Page=1'),
      fetchText('https://www.moshtix.com.au/v2/search?query=festival&country=AU&Page=2'),
      fetchText('https://www.moshtix.com.au/v2/search?query=festival&country=AU&Page=3'),
      fetchText('https://www.moshtix.com.au/v2/search?query=festival&country=AU&Page=4'),
      fetchText('https://www.moshtix.com.au/v2/search?query=fest&country=AU&Page=1'),
      fetchTicketmasterEvents(tmKey, 'AU'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/sydney'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/sydney/page/2'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/melbourne'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/melbourne/page/2'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/brisbane'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/perth'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/adelaide'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/gold-coast'),
      fetchText('https://www.frontiertouring.com/search/tours?fields.tourType=current&orderBy=fields.startDate'),
    ]);
    allScraped = [
      ...parseFrontierTouringHtml(frontierAuHtml, 'AU'),
      ...extractJsonLdEvents(mosh1, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(mosh2, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(mosh3, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(mosh4, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(mosh5, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(mosh6, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshFest1, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshFest2, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshFest3, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshFest4, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshFestShort, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...tmEvents,
      ...parseEventfindaHtml(efSyd1, 'Sydney', 'AU'),
      ...parseEventfindaHtml(efSyd2, 'Sydney', 'AU'),
      ...parseEventfindaHtml(efMel1, 'Melbourne', 'AU'),
      ...parseEventfindaHtml(efMel2, 'Melbourne', 'AU'),
      ...parseEventfindaHtml(efBne, 'Brisbane', 'AU'),
      ...parseEventfindaHtml(efPer, 'Perth', 'AU'),
      ...parseEventfindaHtml(efAdl, 'Adelaide', 'AU'),
      ...parseEventfindaHtml(efGc, 'Gold Coast', 'AU'),
    ];
  } else if (batch === 'concerts_au_venues_east') {
    // 22 fetches total (Live Nation AU, Tivoli, 5x Forum dateFrom windows, Enmore, Metro, Eventfinda AU venues, and Moshtix AU cities)
    const nowMs = Date.now();
    const forumDates = [0, 30, 60, 100, 140].map((offsetDays) =>
      new Date(nowMs + offsetDays * 86400000).toISOString().slice(0, 10),
    );
    const [
      palaisHtml,
      festivalHallHtml,
      fortitudeHtml,
      anitasHtml,
      tivoliHtml,
      forumHtmls,
      enmoreHtml,
      metroHtml,
      efEnmore,
      efMetro,
      efHordern,
      efForum,
      efAstor,
      moshSyd,
      moshMel,
      moshBne,
      moshPer,
      moshAdl,
    ] = await Promise.all([
      fetchText('https://www.palaistheatre.com.au/'),
      fetchText('https://www.festivalhall.com.au/'),
      fetchText('https://www.thefortitude.com.au/'),
      fetchText('https://www.anitastheatre.com.au/'),
      fetchText('https://thetivoli.com.au/events'),
      Promise.all(forumDates.map((d) => fetchText(`https://forummelbourne.com.au/shows?dateFrom=${d}`))),
      fetchText('https://www.enmoretheatre.com.au/'),
      fetchText('https://www.metrotheatre.com.au/'),
      fetchText('https://www.eventfinda.com.au/venue/enmore-theatre-newtown'),
      fetchText('https://www.eventfinda.com.au/venue/metro-theatre-sydney'),
      fetchText('https://www.eventfinda.com.au/venue/hordern-pavilion-sydney'),
      fetchText('https://www.eventfinda.com.au/venue/forum-melbourne-melbourne'),
      fetchText('https://www.eventfinda.com.au/venue/astor-theatre-mount-lawley'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&query=sydney&Page=1'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&query=melbourne&Page=1'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&query=brisbane&Page=1'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&query=perth&Page=1'),
      fetchText('https://www.moshtix.com.au/v2/search?country=AU&category=music&query=adelaide&Page=1'),
    ]);
    allScraped = [
      ...parseLiveNationVenueHtml(palaisHtml, 'palaistheatre', 'Palais Theatre', 'Melbourne', 'https://www.palaistheatre.com.au', 'AU'),
      ...parseLiveNationVenueHtml(festivalHallHtml, 'festivalhall', 'Festival Hall', 'Melbourne', 'https://www.festivalhall.com.au', 'AU'),
      ...parseLiveNationVenueHtml(fortitudeHtml, 'fortitudemusichall', 'The Fortitude Music Hall', 'Brisbane', 'https://www.thefortitude.com.au', 'AU'),
      ...parseLiveNationVenueHtml(anitasHtml, 'anitastheatre', "Anita's Theatre", 'Wollongong', 'https://www.anitastheatre.com.au', 'AU'),
      ...parseTivoliHtml(tivoliHtml),
      ...forumHtmls.flatMap((h) => parseForumMelbourneHtml(h)),
      ...parseCenturyVenueHtml(enmoreHtml, 'enmoretheatre', 'Enmore Theatre', 'Sydney', 'https://www.enmoretheatre.com.au'),
      ...parseCenturyVenueHtml(metroHtml, 'metrotheatre', 'Metro Theatre', 'Sydney', 'https://www.metrotheatre.com.au'),
      ...parseEventfindaHtml(efEnmore, 'Sydney', 'AU'),
      ...parseEventfindaHtml(efMetro, 'Sydney', 'AU'),
      ...parseEventfindaHtml(efHordern, 'Sydney', 'AU'),
      ...parseEventfindaHtml(efForum, 'Melbourne', 'AU'),
      ...parseEventfindaHtml(efAstor, 'Perth', 'AU'),
      ...extractJsonLdEvents(moshSyd, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshMel, 'moshtix', 'AU Venue', 'Melbourne', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshBne, 'moshtix', 'AU Venue', 'Brisbane', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshPer, 'moshtix', 'AU Venue', 'Perth', 'https://www.moshtix.com.au', 'AU'),
      ...extractJsonLdEvents(moshAdl, 'moshtix', 'AU Venue', 'Adelaide', 'https://www.moshtix.com.au', 'AU'),
    ];
  } else if (batch === 'concerts_au_venues_other') {
    // 24 fetches total (Music Festivals AU 6 months + Eventfinda AU festivals/regionals + 10 official AU festival lineups)
    const now = new Date();
    const mfaMonths: string[] = [];
    for (let mOffset = 0; mOffset < 6; mOffset++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + mOffset, 1));
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      mfaMonths.push(`${mm}-${d.getUTCFullYear()}`);
    }
    const [
      efFestAu1,
      efFestAu2,
      efFestVic,
      efFestQld,
      efHobart,
      efCanberra,
      efNewcastle,
      efDarwin,
      tmrwHtml,
      metroCityHtml,
      metropolisHtml,
      astorHtml,
      mfaPayloads,
      festivalHtmls,
    ] = await Promise.all([
      fetchText('https://www.eventfinda.com.au/music-festivals/events/australia'),
      fetchText('https://www.eventfinda.com.au/music-festivals/events/australia/page/2'),
      fetchText('https://www.eventfinda.com.au/music-festivals/events/victoria'),
      fetchText('https://www.eventfinda.com.au/music-festivals/events/queensland'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/hobart'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/canberra'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/newcastle'),
      fetchText('https://www.eventfinda.com.au/concerts-gig-guide/events/darwin'),
      fetchText('https://tmrw.com.au/events/'),
      fetchText('https://metroconcertclub.com/events/'),
      fetchText('https://metropolistouring.com/tours/'),
      fetchText('https://www.astortheatreperth.com/'),
      Promise.all(
        mfaMonths.map((month) =>
          fetchJson(`https://musicfestivalsaustralia.com/api/open/GetItemsByMonth?month=${month}&collectionId=${MFA_COLLECTION_ID}`),
        ),
      ),
      Promise.all(AU_FESTIVAL_LINEUP_SOURCES.map((f) => fetchText(f.url))),
    ]);
    const officialAuFestivals: ScrapedConcert[] = [];
    AU_FESTIVAL_LINEUP_SOURCES.forEach((src, i) => {
      const html = festivalHtmls[i];
      if (!html) return;
      const names = src.parser(html);
      if (names.length >= 3) {
        festivalLineups.push({
          slugMatch: src.slugMatch,
          cityMatch: src.cityMatch,
          lineup: names.join(', ').slice(0, 2000),
        });
      }
      if (src.slugMatch === 'laneway' && src.cityMatch) {
        const capCity = src.cityMatch.charAt(0).toUpperCase() + src.cityMatch.slice(1);
        const festCard = parseLanewayOfficialPageHtml(html, capCity, src.url, 'AU');
        if (festCard) officialAuFestivals.push(festCard);
      }
    });
    allScraped = [
      ...officialAuFestivals,
      ...parseTmrwEventsHtml(tmrwHtml),
      ...parseMetroCityPerthHtml(metroCityHtml),
      ...parseMetropolisTouringHtml(metropolisHtml, 'AU'),
      ...parseAstorTheatreHtml(astorHtml),
      ...mfaPayloads.flatMap((p) => parseMusicFestivalsAustraliaJson(p)),
      ...parseEventfindaHtml(efFestAu1, 'Sydney', 'AU'),
      ...parseEventfindaHtml(efFestAu2, 'Sydney', 'AU'),
      ...parseEventfindaHtml(efFestVic, 'Melbourne', 'AU'),
      ...parseEventfindaHtml(efFestQld, 'Brisbane', 'AU'),
      ...parseEventfindaHtml(efHobart, 'Hobart', 'AU'),
      ...parseEventfindaHtml(efCanberra, 'Canberra', 'AU'),
      ...parseEventfindaHtml(efNewcastle, 'Newcastle', 'AU'),
      ...parseEventfindaHtml(efDarwin, 'Darwin', 'AU'),
    ];
  } else if (batch === 'concerts_au_promoters' || batch === 'concerts_au_promoters_2') {
    // Part 1: Untitled Group (1) + DAL index (1) + DAL tours [0..35) = 37 fetches (< 50)
    // Part 2: DAL index (1) + DAL tours [35..75) = up to 41 fetches (< 50)
    const isPart2 = batch === 'concerts_au_promoters_2';
    const [untitledHtml, indexHtml] = await Promise.all([
      isPart2 ? Promise.resolve('') : fetchText('https://www.untitledgroup.com.au/events'),
      fetchText('https://www.destroyalllines.com/tours'),
    ]);
    const allTours = parseDestroyAllLinesIndexHtml(indexHtml);
    const todayDateIso = new Date().toISOString().slice(0, 10);
    const windowStartIso = new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10);
    const eligibleTours = allTours
      .filter((t) => t.startDate >= windowStartIso)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    const matchedTours: DestroyAllLinesTour[] = [];
    const otherTours: DestroyAllLinesTour[] = [];
    for (const t of eligibleTours) {
      const hits = matchTrackedArtistsForConcert(
        { title: t.title, lineup_text: t.title },
        combinedTracked,
        bl.artistNames,
      );
      if (hits.length > 0) matchedTours.push(t);
      else otherTours.push(t);
    }

    const orderedTours = [...matchedTours, ...otherTours];
    const toFetch = isPart2 ? orderedTours.slice(35, 75) : orderedTours.slice(0, 35);
    const detailHtmls = await Promise.all(toFetch.map((t) => fetchText(t.url)));

    const scraped: ScrapedConcert[] = isPart2 ? [] : [...parseUntitledGroupHtml(untitledHtml)];
    toFetch.forEach((tour, i) => {
      const shows = parseDestroyAllLinesTourHtml(detailHtmls[i] || '', tour, 'AU');
      if (shows.length > 0) {
        scraped.push(...shows);
      } else if (tour.startDate >= todayDateIso) {
        scraped.push({
          id: concertDedupeId(tour.startDate, 'Australian Tour', tour.title),
          title: tour.title,
          lineup_text: tour.title,
          venue: 'Australian Tour',
          city: 'Australia',
          region: 'AU',
          event_date: tour.startDate,
          event_time: null,
          ticket_url: tour.url,
          source: 'destroyalllines',
          image_url: tour.imageUrl,
          country: 'AU',
        });
      }
    });

    if (isPart2) {
      for (const tour of orderedTours.slice(75)) {
        if (tour.startDate < todayDateIso) continue;
        scraped.push({
          id: concertDedupeId(tour.startDate, 'Australian Tour', tour.title),
          title: tour.title,
          lineup_text: tour.title,
          venue: 'Australian Tour',
          city: 'Australia',
          region: 'AU',
          event_date: tour.startDate,
          event_time: null,
          ticket_url: tour.url,
          source: 'destroyalllines',
          image_url: tour.imageUrl,
          country: 'AU',
        });
      }
    }

    allScraped = scraped;
  } else if (batch === 'concerts_nz_promoters') {
    const [swdPair, nzCorePair, idxPair, officialFestHtmls] = await Promise.all([
      Promise.all([
        fetchText('https://swdpresents.com/blogs/news.atom'),
        fetchText('https://swdpresents.com/'),
      ]),
      Promise.all([
        fetchText('https://www.frontiertouring.com/search/tours?fields.tourType=current&orderBy=fields.startDate'),
        fetchJson('https://www.goodvibespromotions.com/tours?format=json'),
      ]),
      Promise.all([
        fetchText('https://thephoenix.au/'),
        fetchText('https://yourmatebookings.com/tours/'),
      ]),
      Promise.all(OFFICIAL_NZ_FESTIVAL_SOURCES.map((s) => fetchText(s.url))),
    ]);
    const phNzUrls = parsePhoenixIndexHtml(idxPair[0]).slice(0, 6);
    const ymNzUrls = parseYourMateIndexHtml(idxPair[1]).slice(0, 6);
    const [phNzHtmls, ymNzHtmls] = await Promise.all([
      Promise.all(phNzUrls.map((u) => fetchText(u))),
      Promise.all(ymNzUrls.map((u) => fetchText(u))),
    ]);
    const todayIsoLocal = new Date().toISOString().slice(0, 10);
    const officialNzFestivals: ScrapedConcert[] = [];
    OFFICIAL_NZ_FESTIVAL_SOURCES.forEach((spec, idx) => {
      const html = officialFestHtmls[idx] || '';
      const card = parseOfficialNzFestivalPageHtml(html, spec, todayIsoLocal);
      if (card) officialNzFestivals.push(card);
      if (spec.parser && html) {
        const names = spec.parser(html.length > 350_000 ? html.slice(0, 350_000) : html);
        if (names.length >= 3) {
          festivalLineups.push({
            slugMatch: spec.slugMatch,
            lineup: names.join(', ').slice(0, 2000),
          });
        }
      }
    });
    allScraped = [
      ...officialNzFestivals,
      ...parseSwdPresentsAtom(swdPair[0], swdPair[1], 'NZ'),
      ...parseFrontierTouringHtml(nzCorePair[0], 'NZ'),
      ...parseSquarespaceEventsJson(nzCorePair[1], 'goodvibes', 'NZ Venue', 'Auckland', 'https://www.goodvibespromotions.com', 'NZ'),
      ...phNzUrls.flatMap((u, i) => parsePhoenixTourHtml(phNzHtmls[i] || '', u, 'NZ')),
      ...ymNzUrls.flatMap((u, i) => parseYourMateTourHtml(ymNzHtmls[i] || '', u, 'NZ')),
    ];
  } else if (batch === 'concerts_au_promoters_indie') {
    const [swdPair, idxPair] = await Promise.all([
      Promise.all([
        fetchText('https://swdpresents.com/blogs/news.atom'),
        fetchText('https://swdpresents.com/'),
      ]),
      Promise.all([
        fetchText('https://thephoenix.au/'),
        fetchText('https://yourmatebookings.com/tours/'),
      ]),
    ]);
    const phAuUrls = parsePhoenixIndexHtml(idxPair[0]).slice(0, 8);
    const ymAuUrls = parseYourMateIndexHtml(idxPair[1]).slice(0, 8);
    const [phAuHtmls, ymAuHtmls] = await Promise.all([
      Promise.all(phAuUrls.map((u) => fetchText(u))),
      Promise.all(ymAuUrls.map((u) => fetchText(u))),
    ]);
    allScraped = [
      ...parseSwdPresentsAtom(swdPair[0], swdPair[1], 'AU'),
      ...phAuUrls.flatMap((u, i) => parsePhoenixTourHtml(phAuHtmls[i] || '', u, 'AU')),
      ...ymAuUrls.flatMap((u, i) => parseYourMateTourHtml(ymAuHtmls[i] || '', u, 'AU')),
    ];
  } else {
    const [
      psHtml,
      galHtml,
      sparkDirectHtml,
      tuningForkHtml,
      edenParkHtml,
      aklStadiumsHtml,
      trustsHtml,
      skyStadiumHtml,
      meowNui1,
      meowNui2,
      meowNui3,
      totaraHtml,
      dunedinHtml,
      valhallaJson,
      notwJson,
      studioHtml,
      bigFanHtml,
      ...festivalHtmls
    ] = await Promise.all([
      fetchText('https://www.powerstation.net.nz/shows/coming'),
      fetchText('https://galatos.co.nz/'),
      fetchText('https://www.sparkarena.co.nz/'),
      fetchText('https://www.tuningfork.co.nz/'),
      fetchText('https://edenpark.co.nz/whats-on/'),
      fetchText('https://www.aucklandstadiums.co.nz/whats-on'),
      fetchText('https://www.thetrustsarena.co.nz/events/'),
      fetchText('https://www.hnrystadium.co.nz/events'),
      fetchMuzeekProfile('59440', 0),
      fetchMuzeekProfile('59440', 12),
      fetchMuzeekProfile('59440', 24),
      fetchText('https://totarastreet.co.nz/events'),
      fetchText('https://dunedinvenues.co.nz/events'),
      fetchJson('https://www.valhallatavern.com/events-1?format=json'),
      fetchJson('https://www.neckofthewoods.co.nz/events?format=json'),
      fetchText('https://studiovenue.co.nz/events-calendar/'),
      fetchText('https://www.bigfan.co.nz/events'),
      ...NZ_FESTIVAL_LINEUP_SOURCES.map((f) => fetchText(f.url)),
    ]);
    NZ_FESTIVAL_LINEUP_SOURCES.forEach((src, i) => {
      const html = festivalHtmls[i];
      if (!html) return;
      const names = src.parser(html);
      if (names.length >= 3) {
        festivalLineups.push({
          slugMatch: src.slugMatch,
          cityMatch: src.cityMatch,
          lineup: names.join(', ').slice(0, 2000),
        });
      }
    });
    allScraped = [
      ...parsePowerstationHtml(psHtml),
      ...extractJsonLdEvents(galHtml, 'galatos', 'Galatos', 'Auckland', 'https://galatos.co.nz/'),
      ...parseSparkArenaHtml(sparkDirectHtml),
      ...parseLiveNationVenueHtml(tuningForkHtml, 'tuningfork', 'The Tuning Fork', 'Auckland', 'https://www.tuningfork.co.nz'),
      ...parseEdenParkHtml(edenParkHtml),
      ...parseAucklandStadiumsHtml(aklStadiumsHtml),
      ...parseTrustsArenaHtml(trustsHtml),
      ...parseSkyStadiumHtml(skyStadiumHtml),
      ...parseMuzeekEvents(meowNui1, 'Meow Nui', 'Wellington', 'meownui', 'https://www.meownui.com/'),
      ...parseMuzeekEvents(meowNui2, 'Meow Nui', 'Wellington', 'meownui', 'https://www.meownui.com/'),
      ...parseMuzeekEvents(meowNui3, 'Meow Nui', 'Wellington', 'meownui', 'https://www.meownui.com/'),
      ...parseTotaraStreetHtml(totaraHtml),
      ...parseDunedinVenuesHtml(dunedinHtml),
      ...parseSquarespaceEventsJson(valhallaJson, 'valhalla', 'Valhalla', 'Wellington', 'https://www.valhallatavern.com'),
      ...parseSquarespaceEventsJson(notwJson, 'neckofthewoods', 'Neck of the Woods', 'Auckland', 'https://www.neckofthewoods.co.nz'),
      ...parseStudioVenueHtml(studioHtml),
      ...parseBigFanHtml(bigFanHtml),
    ];
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  const KEY_VENUE_SOURCES = new Set([
    'undertheradar',
    'powerstation',
    'galatos',
    'sparkarena',
    'edenpark',
    'aucklandstadiums',
    'trustsarena',
    'skystadium',
    'eventfinda',
    'ticketmaster',
    'moshtix',
    'meownui',
    'tuningfork',
    'totarastreet',
    'dunedinvenues',
    'valhalla',
    'neckofthewoods',
    'studio',
    'bigfan',
    'flicket',
    'oztix',
    'thetivoli',
    'fortitudemusichall',
    'thetriffid',
    'crowbar',
    'forummelbourne',
    'cornerhotel',
    'northcotetheatre',
    'thecroxton',
    '170russell',
    'palaistheatre',
    'enmoretheatre',
    'metrotheatre',
    'oxfordartfactory',
    'hordernpavilion',
    'roundhouse',
    'astortheatre',
    'freosocial',
    'metrocity',
    'thegov',
    'hindleystmh',
    'odeontheatre',
    'thebaso',
    'festivalhall',
    'anitastheatre',
    'destroyalllines',
    'laneway',
    'musicfestivalsaustralia',
    'untitledgroup',
    'tmrw',
    'metropolistouring',
    'swdpresents',
    'frontiertouring',
    'goodvibes',
    'thephoenix',
    'yourmate',
    'tegdainty',
    'trademarklive',
    'officialfestival',
  ]);
  const candidates: MatchedConcert[] = [];
  for (const c of allScraped) {
    if (c.event_date < todayIso) continue;
    if (isNonConcertEvent(c.title, c.source)) continue;
    const rawMatched = matchTrackedArtistsForConcert(c, combinedTracked, bl.artistNames);
    const matchedArtists = [
      ...new Set(rawMatched.map((m) => aliasToCanonical.get(m.trim().toLowerCase()) || m)),
    ];
    // Keep all tracked-artist matches PLUS key Auckland/Wellington venue schedules for discovery
    if (matchedArtists.length === 0 && !KEY_VENUE_SOURCES.has(c.source)) continue;
    candidates.push({ ...c, matchedArtists });
  }
  const matchedById = dedupeAndMergeConcerts(candidates);

  // Enrich matching festival cards (both newly scraped and existing DB rows from other batches)
  // with full official lineups and re-run tracked-artist matching.
  if (festivalLineups.length > 0) {
    const matchFestLineup = (id: string, title: string, city: string) => {
      const hay = `${id} ${normalizedText(title)}`;
      const cityNorm = normalizedText(city);
      return festivalLineups.find(
        (fl) =>
          (hay.includes(fl.slugMatch) || hay.includes(fl.slugMatch.replace(/-/g, ' '))) &&
          (!fl.cityMatch || cityNorm.includes(fl.cityMatch)),
      );
    };

    for (const c of matchedById.values()) {
      if (!c.id.startsWith('festival:')) continue;
      const hit = matchFestLineup(c.id, c.title, c.city);
      if (!hit) continue;
      const baseLineup = normalizedText(c.lineup_text) === normalizedText(c.title) ? '' : c.lineup_text;
      c.lineup_text = stripTitleFromLineup(mergeLineupText(baseLineup, hit.lineup), c.title) || hit.lineup;
      const rawMatched = matchTrackedArtistsForConcert(c, combinedTracked, bl.artistNames);
      const enrichedMatched = rawMatched.map((m) => aliasToCanonical.get(m.trim().toLowerCase()) || m);
      c.matchedArtists = [...new Set([...c.matchedArtists, ...enrichedMatched])].sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' }),
      );
    }

    const dbFestivals = await env.DB.prepare(
      "SELECT id, title, matched_artists_json, lineup_text, venue, city, region, event_date, event_time, ticket_url, source, image_url, genre, locked_fields_json FROM concerts WHERE hidden = 0 AND country = ? AND event_date >= ? AND id LIKE 'festival:%'",
    )
      .bind(batchCountry, todayIso)
      .all<ExistingConcertRow>()
      .catch(() => ({ results: [] as ExistingConcertRow[] }));

    for (const row of dbFestivals.results) {
      if (matchedById.has(row.id)) continue;
      const hit = matchFestLineup(row.id, row.title, row.city);
      if (!hit) continue;
      const existingLineup = normalizedText(row.lineup_text || '') === normalizedText(row.title) ? '' : row.lineup_text || '';
      const mergedLineup = stripTitleFromLineup(mergeLineupText(existingLineup, hit.lineup), row.title) || hit.lineup;
      const rawMatched = matchTrackedArtistsForConcert(
        { title: row.title, lineup_text: mergedLineup },
        combinedTracked,
        bl.artistNames,
      );
      const matchedArtists = [
        ...new Set(rawMatched.map((m) => aliasToCanonical.get(m.trim().toLowerCase()) || m)),
      ].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
      matchedById.set(row.id, {
        id: row.id,
        title: row.title,
        lineup_text: mergedLineup,
        venue: row.venue,
        city: row.city,
        region: row.region,
        event_date: row.event_date,
        event_time: row.event_time,
        ticket_url: row.ticket_url,
        source: row.source as ScrapedConcert['source'],
        image_url: row.image_url,
        matchedArtists,
      });
    }
  }

  // Batch-lookup MusicBrainz genre tags in 1 single request for any matched concert artists missing a genre!
  const resolvedGenreByName = new Map<string, string>();
  const artistByName = new Map<string, { mbid: string; name: string }>();
  for (const a of artistsRes.results) {
    const key = a.name.trim().toLowerCase();
    artistByName.set(key, { mbid: a.mbid, name: a.name.trim() });
    if (a.genre && a.genre !== 'Other') {
      resolvedGenreByName.set(key, a.genre);
    }
  }
  for (const key of djNamesLower) {
    if (!resolvedGenreByName.has(key)) {
      resolvedGenreByName.set(key, 'Electronic / DnB');
    }
  }

  const missingGenreArtists = new Map<string, { mbid: string; name: string }>();
  for (const c of matchedById.values()) {
    for (const name of c.matchedArtists) {
      const key = name.trim().toLowerCase();
      const rec = artistByName.get(key);
      if (rec && !rec.mbid.startsWith('dj:') && !resolvedGenreByName.has(key)) {
        missingGenreArtists.set(rec.mbid, rec);
      }
    }
  }

  if (missingGenreArtists.size > 0) {
    const contact = env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
    const mbids = [...missingGenreArtists.keys()].slice(0, 25);
    try {
      const q = mbids.map((id) => `arid:${id}`).join(' OR ');
      const data = await mbFetchJson<{
        artists?: Array<{ id: string; tags?: Array<{ name?: string; count?: number }> }>;
      }>('artist', { query: q, limit: '100' }, contact, 3);
      const genreUpdates: D1PreparedStatement[] = [];
      for (const mbArtist of data.artists || []) {
        const g = classifyGenreFromTags(mbArtist.tags || []);
        if (!g) continue;
        const local = missingGenreArtists.get(mbArtist.id);
        if (local) {
          resolvedGenreByName.set(local.name.toLowerCase(), g);
          genreUpdates.push(env.DB.prepare('UPDATE artists SET genre = ? WHERE mbid = ?').bind(g, mbArtist.id));
        }
      }
      if (genreUpdates.length > 0) await env.DB.batch(genreUpdates);
    } catch (err) {
      console.error('Concert artist genre lookup failed:', err);
    }
  }

  // Cross-batch merge: load existing rows in chunks of 80 so separate daily batches
  // accumulate all tracked artists and lineup details onto one card (especially festivals).
  const existingById = new Map<string, ExistingConcertRow>();
  const allKeys = [...matchedById.keys()];
  for (let i = 0; i < allKeys.length; i += 80) {
    const chunk = allKeys.slice(i, i + 80);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT id, title, matched_artists_json, lineup_text, venue, city, region, event_date, event_time, ticket_url, source, image_url, genre, locked_fields_json FROM concerts WHERE id IN (${placeholders})`,
    )
      .bind(...chunk)
      .all<ExistingConcertRow>();
    for (const row of res.results) {
      existingById.set(row.id, row);
    }
  }

  // Also index existing non-festival tracked concerts by (event_date, matched artist)
  // so cross-batch listings merge even when an opener sorts before the headliner.
  const existingByArtistDate = new Map<string, ExistingConcertRow>();
  const existingByTitleCityDate = new Map<string, ExistingConcertRow>();
  const nonFestDates = [
    ...new Set(
      [...matchedById.values()]
        .filter((c) => !c.id.startsWith('festival:'))
        .map((c) => c.event_date),
    ),
  ];
  for (let i = 0; i < nonFestDates.length; i += 80) {
    const chunk = nonFestDates.slice(i, i + 80);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT id, title, matched_artists_json, lineup_text, venue, city, region, event_date, event_time, ticket_url, source, image_url, genre, locked_fields_json FROM concerts WHERE country = ? AND event_date IN (${placeholders}) AND id NOT LIKE 'festival:%'`,
    )
      .bind(batchCountry, ...chunk)
      .all<ExistingConcertRow>();
    for (const row of res.results) {
      if (!existingById.has(row.id)) existingById.set(row.id, row);
      let matched: string[] = [];
      try {
        matched = JSON.parse(row.matched_artists_json || '[]') as string[];
      } catch {
        matched = [];
      }
      for (const a of matched) {
        existingByArtistDate.set(`${row.event_date}:${normalizedText(a)}`, row);
      }
      const tk = concertTitleKey(row.title);
      if (tk) existingByTitleCityDate.set(`${row.event_date}:${normalizedText(row.city)}:${tk}`, row);
    }
  }

  // Also index existing festival rows by (seasonYear, slug, exact event_date)
  // so cross-batch listings with regional city-name mismatches merge safely
  // without collapsing touring festivals that play different cities on different dates.
  const existingByFestSlugDate = new Map<string, ExistingConcertRow>();
  const festDates = [
    ...new Set(
      [...matchedById.values()]
        .filter((c) => c.id.startsWith('festival:'))
        .map((c) => c.event_date),
    ),
  ];
  for (let i = 0; i < festDates.length; i += 80) {
    const chunk = festDates.slice(i, i + 80);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT id, title, matched_artists_json, lineup_text, venue, city, region, event_date, event_time, ticket_url, source, image_url, genre, locked_fields_json FROM concerts WHERE country = ? AND event_date IN (${placeholders}) AND id LIKE 'festival:%'`,
    )
      .bind(batchCountry, ...chunk)
      .all<ExistingConcertRow>();
    for (const row of res.results) {
      if (!existingById.has(row.id)) existingById.set(row.id, row);
      const parts = row.id.split(':');
      if (parts.length >= 4) {
        const slugDateKey = `${parts[1]}:${parts.slice(3).join(':')}:${row.event_date}`;
        existingByFestSlugDate.set(slugDateKey, row);
      }
    }
  }

  let newlyFound = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const c of matchedById.values()) {
    const isFestival = c.id.startsWith('festival:');
    let existing = existingById.get(c.id);
    if (!existing && isFestival) {
      const parts = c.id.split(':');
      if (parts.length >= 4) {
        const slugDateKey = `${parts[1]}:${parts.slice(3).join(':')}:${c.event_date}`;
        existing = existingByFestSlugDate.get(slugDateKey);
      }
    }
    if (!existing && !isFestival) {
      for (const a of c.matchedArtists) {
        const hit = existingByArtistDate.get(`${c.event_date}:${normalizedText(a)}`);
        if (hit) {
          existing = hit;
          break;
        }
      }
      if (!existing) {
        const tk = concertTitleKey(c.title);
        if (tk) existing = existingByTitleCityDate.get(`${c.event_date}:${normalizedText(c.city)}:${tk}`);
      }
    }
    const targetId = existing ? existing.id : c.id;

    let prevMatched: string[] = [];
    if (existing?.matched_artists_json) {
      try {
        prevMatched = JSON.parse(existing.matched_artists_json) as string[];
      } catch {
        prevMatched = [];
      }
    }
    const prevMatchedKept = prevMatched.filter((name) => {
      const k = name.trim().toLowerCase();
      return seenTrackedNames.has(k) || [...aliasToCanonical.values()].some((v) => v.toLowerCase() === k);
    });
    const prevSet = new Set(prevMatchedKept.map((n) => n.trim().toLowerCase()));
    const mergedMatched = [...new Set([...prevMatchedKept, ...c.matchedArtists])].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    );
    const gainedNewArtist = mergedMatched.some((n) => !prevSet.has(n.trim().toLowerCase()));

    if ((!existing && mergedMatched.length > 0) || (existing && gainedNewArtist)) {
      newlyFound++;
    }

    const title = existing
      ? isFestival
        ? preferCleanerFestivalTitle(existing.title, c.title)
        : preferRicherConcertTitle(existing.title, c.title)
      : c.title;
    const lineup = existing
      ? isFestival
        ? stripTitleFromLineup(mergeLineupText(existing.lineup_text || '', c.lineup_text), title) || c.lineup_text
        : mergeNormalConcertLineup(
            existing.lineup_text || '',
            existing.title,
            c.lineup_text,
            c.title,
            title,
          )
      : c.lineup_text.slice(0, 2000);
    const eventDate =
      isFestival && existing && existing.event_date >= todayIso && existing.event_date < c.event_date
        ? existing.event_date
        : c.event_date;

    const artistGenre = mergedMatched
      .map((name) => resolvedGenreByName.get(name.trim().toLowerCase()))
      .find((g) => g && g !== 'Other');
    const genre = inferConcertGenre(title, c.category, artistGenre || null);

    const incoming: ConcertResolvedFields = {
      title,
      venue: c.venue,
      city: c.city,
      region: c.region,
      event_date: eventDate,
      event_time: c.event_time,
      ticket_url: c.ticket_url,
      lineup_text: lineup,
      matchedArtists: mergedMatched,
      genre,
      image_url:
        c.image_url ||
        (existing?.image_url && !existing.image_url.endsWith('/') ? existing.image_url : null),
    };
    const resolved = existing ? applyConcertFieldLocks(existing, incoming) : incoming;

    stmts.push(
      env.DB.prepare(
        `INSERT INTO concerts (
          id, title, matched_artists_json, lineup_text, venue, city, region,
          event_date, event_time, ticket_url, source, image_url, genre, country
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          matched_artists_json = excluded.matched_artists_json,
          lineup_text = excluded.lineup_text,
          venue = excluded.venue,
          city = excluded.city,
          region = excluded.region,
          event_date = excluded.event_date,
          event_time = excluded.event_time,
          ticket_url = excluded.ticket_url,
          image_url = COALESCE(NULLIF(excluded.image_url, ''), concerts.image_url),
          genre = COALESCE(NULLIF(excluded.genre, 'Other'), concerts.genre),
          country = excluded.country`,
      ).bind(
        targetId,
        resolved.title,
        JSON.stringify(resolved.matchedArtists),
        resolved.lineup_text.slice(0, 2000),
        resolved.venue,
        resolved.city,
        resolved.region,
        resolved.event_date,
        resolved.event_time,
        resolved.ticket_url,
        c.source,
        resolved.image_url,
        resolved.genre,
        c.country || batchCountry,
      ),
    );
  }

  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  return { processed: allScraped.length, found: newlyFound };
}
