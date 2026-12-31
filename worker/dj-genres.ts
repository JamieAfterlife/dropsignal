import type { DjChannelFilterMode } from './types';

export const DJ_GENRE_TAXONOMY: Record<string, string[]> = {
  House: [
    'Progressive House',
    'Electro House',
    'Tech House',
    'Deep House',
    'Afro House',
    'Bass House',
    'Melodic House',
    'Future House',
    'Acid House',
    'Organic House',
    'House',
  ],
  Techno: [
    'Melodic Techno',
    'Hard Techno',
    'Peak-Time Techno',
    'Acid Techno',
    'Minimal Techno',
    'Industrial Techno',
    'Hypnotic Techno',
    'Schranz',
    'Psy-Techno',
    'Techno',
  ],
  Trance: [
    'Uplifting Trance',
    'Psytrance',
    'Progressive Trance',
    'Hard Trance',
    'Vocal Trance',
    'Tech Trance',
    'Trance',
  ],
  'Drum & Bass': [
    'Liquid DnB',
    'Neurofunk',
    'Jump Up',
    'Dancefloor DnB',
    'Jungle',
    'Drum & Bass',
  ],
  'Dubstep & Bass': [
    'Dubstep',
    'Riddim',
    'Melodic Dubstep',
    'Midtempo Bass',
    'Experimental Bass',
    'Trap',
    'Future Bass',
  ],
  'UK Garage & Breaks': ['UK Garage', 'Breakbeat', 'Speed Garage', '2-Step'],
  'Hard Dance': ['Hardstyle', 'Rawstyle', 'Hardcore', 'Uptempo', 'Happy Hardcore', 'Hard Bounce'],
  'Hyperpop & Club': ['Hyperpop', 'Electropop', 'Indie Dance', 'Nu-Disco', 'Jersey Club', 'Hypertechno'],
  'Ambient & Downtempo': ['Ambient', 'Downtempo', 'Electronica', 'IDM'],
};

const SUBGENRE_TO_PARENT = new Map<string, string>();
for (const [parent, subs] of Object.entries(DJ_GENRE_TAXONOMY)) {
  SUBGENRE_TO_PARENT.set(parent.toLowerCase(), parent);
  for (const sub of subs) {
    SUBGENRE_TO_PARENT.set(sub.toLowerCase(), parent);
  }
}

export function subgenreToParent(subgenre: string): string {
  return SUBGENRE_TO_PARENT.get(subgenre.trim().toLowerCase()) || subgenre;
}

export function parentGenresFor(subgenres: string[]): string[] {
  const parents = new Set<string>();
  for (const s of subgenres) {
    const p = subgenreToParent(s);
    if (p) parents.add(p);
  }
  return [...parents];
}

// Generic umbrella words that must NEVER override a DJ's specific subgenres
const UMBRELLA_WORDS = new Set([
  'electronic',
  'electronica music',
  'edm',
  'dance',
  'dance music',
  'festival',
  'club',
  'rave',
  'music',
  'dj',
  'dj set',
  'live',
  'live set',
  'full set',
  'set',
  'mix',
  'tomorrowland',
  'coachella',
  'ultra',
  'edc',
]);

interface GenrePattern {
  label: string;
  parent: string;
  isBareParent: boolean;
  re: RegExp;
}

// Order specific subgenres BEFORE bare parent genres so e.g. "Progressive House" suppresses bare "House".
const GENRE_PATTERNS: GenrePattern[] = [
  // House subgenres
  { label: 'Progressive House', parent: 'House', isBareParent: false, re: /\bprog(?:ressive)?[\s-]+house\b/i },
  { label: 'Electro House', parent: 'House', isBareParent: false, re: /\belectro[\s-]+house\b/i },
  { label: 'Tech House', parent: 'House', isBareParent: false, re: /\btech[\s-]+house\b/i },
  { label: 'Deep House', parent: 'House', isBareParent: false, re: /\bdeep[\s-]+house\b/i },
  { label: 'Afro House', parent: 'House', isBareParent: false, re: /\bafro[\s-]+house\b/i },
  { label: 'Bass House', parent: 'House', isBareParent: false, re: /\bbass[\s-]+house\b/i },
  { label: 'Melodic House', parent: 'House', isBareParent: false, re: /\bmelodic[\s-]+house\b/i },
  { label: 'Future House', parent: 'House', isBareParent: false, re: /\bfuture[\s-]+house\b/i },
  { label: 'Acid House', parent: 'House', isBareParent: false, re: /\bacid[\s-]+house\b/i },
  { label: 'Organic House', parent: 'House', isBareParent: false, re: /\borganic[\s-]+house\b/i },

  // Techno subgenres
  { label: 'Melodic Techno', parent: 'Techno', isBareParent: false, re: /\bmelodic[\s-]+techno\b/i },
  { label: 'Hard Techno', parent: 'Techno', isBareParent: false, re: /\bhard[\s-]+techno\b/i },
  { label: 'Peak-Time Techno', parent: 'Techno', isBareParent: false, re: /\bpeak[\s-]*time[\s-]+techno\b/i },
  { label: 'Acid Techno', parent: 'Techno', isBareParent: false, re: /\bacid[\s-]+techno\b/i },
  { label: 'Minimal Techno', parent: 'Techno', isBareParent: false, re: /\bminimal[\s-]+techno\b/i },
  { label: 'Industrial Techno', parent: 'Techno', isBareParent: false, re: /\bindustrial[\s-]+techno\b/i },
  { label: 'Hypnotic Techno', parent: 'Techno', isBareParent: false, re: /\bhypnotic[\s-]+techno\b/i },
  { label: 'Schranz', parent: 'Techno', isBareParent: false, re: /\bschranz\b/i },
  { label: 'Psy-Techno', parent: 'Techno', isBareParent: false, re: /\bpsy[\s-]?techno\b/i },

  // Trance subgenres
  { label: 'Uplifting Trance', parent: 'Trance', isBareParent: false, re: /\buplifting[\s-]+trance\b/i },
  { label: 'Psytrance', parent: 'Trance', isBareParent: false, re: /\bpsy[\s-]?trance\b/i },
  { label: 'Progressive Trance', parent: 'Trance', isBareParent: false, re: /\bprog(?:ressive)?[\s-]+trance\b/i },
  { label: 'Hard Trance', parent: 'Trance', isBareParent: false, re: /\bhard[\s-]+trance\b/i },
  { label: 'Vocal Trance', parent: 'Trance', isBareParent: false, re: /\bvocal[\s-]+trance\b/i },
  { label: 'Tech Trance', parent: 'Trance', isBareParent: false, re: /\btech[\s-]+trance\b/i },

  // Drum & Bass subgenres
  { label: 'Liquid DnB', parent: 'Drum & Bass', isBareParent: false, re: /\bliquid[\s-]+(?:dnb|d&b|drum\s*(?:&|and|n)\s*bass)\b/i },
  { label: 'Neurofunk', parent: 'Drum & Bass', isBareParent: false, re: /\bneurofunk\b/i },
  { label: 'Jump Up', parent: 'Drum & Bass', isBareParent: false, re: /\bjump[\s-]+up\b/i },
  { label: 'Dancefloor DnB', parent: 'Drum & Bass', isBareParent: false, re: /\bdancefloor[\s-]+(?:dnb|d&b|drum\s*(?:&|and|n)\s*bass)\b/i },
  { label: 'Jungle', parent: 'Drum & Bass', isBareParent: false, re: /\bjungle\b/i },

  // Dubstep & Bass subgenres
  { label: 'Melodic Dubstep', parent: 'Dubstep & Bass', isBareParent: false, re: /\bmelodic[\s-]+dubstep\b/i },
  { label: 'Riddim', parent: 'Dubstep & Bass', isBareParent: false, re: /\briddim\b/i },
  { label: 'Midtempo Bass', parent: 'Dubstep & Bass', isBareParent: false, re: /\bmidtempo(?:\s+bass)?\b/i },
  { label: 'Experimental Bass', parent: 'Dubstep & Bass', isBareParent: false, re: /\bexperimental[\s-]+bass\b/i },
  { label: 'Future Bass', parent: 'Dubstep & Bass', isBareParent: false, re: /\bfuture[\s-]+bass\b/i },
  { label: 'Dubstep', parent: 'Dubstep & Bass', isBareParent: false, re: /\bdubstep\b/i },
  { label: 'Trap', parent: 'Dubstep & Bass', isBareParent: false, re: /\btrap\b/i },

  // UK Garage & Breaks
  { label: 'Speed Garage', parent: 'UK Garage & Breaks', isBareParent: false, re: /\bspeed[\s-]+garage\b/i },
  { label: 'UK Garage', parent: 'UK Garage & Breaks', isBareParent: false, re: /\b(?:uk[\s-]+garage|ukg)\b/i },
  { label: 'Breakbeat', parent: 'UK Garage & Breaks', isBareParent: false, re: /\bbreakbeat\b/i },
  { label: '2-Step', parent: 'UK Garage & Breaks', isBareParent: false, re: /\b2[\s-]?step\b/i },

  // Hard Dance
  { label: 'Happy Hardcore', parent: 'Hard Dance', isBareParent: false, re: /\bhappy[\s-]+hardcore\b/i },
  { label: 'Hardstyle', parent: 'Hard Dance', isBareParent: false, re: /\bhardstyle\b/i },
  { label: 'Rawstyle', parent: 'Hard Dance', isBareParent: false, re: /\brawstyle\b/i },
  { label: 'Uptempo', parent: 'Hard Dance', isBareParent: false, re: /\buptempo\b/i },
  { label: 'Hard Bounce', parent: 'Hard Dance', isBareParent: false, re: /\bhard[\s-]+bounce\b/i },
  { label: 'Hardcore', parent: 'Hard Dance', isBareParent: false, re: /\bhardcore\b/i },

  // Hyperpop & Club
  { label: 'Hyperpop', parent: 'Hyperpop & Club', isBareParent: false, re: /\bhyper[\s-]?pop\b/i },
  { label: 'Electropop', parent: 'Hyperpop & Club', isBareParent: false, re: /\belectro[\s-]?pop\b/i },
  { label: 'Indie Dance', parent: 'Hyperpop & Club', isBareParent: false, re: /\bindie[\s-]+dance\b/i },
  { label: 'Nu-Disco', parent: 'Hyperpop & Club', isBareParent: false, re: /\bnu[\s-]?disco\b/i },
  { label: 'Jersey Club', parent: 'Hyperpop & Club', isBareParent: false, re: /\bjersey[\s-]+club\b/i },
  { label: 'Hypertechno', parent: 'Hyperpop & Club', isBareParent: false, re: /\bhyper[\s-]?techno\b/i },

  // Ambient & Downtempo
  { label: 'Downtempo', parent: 'Ambient & Downtempo', isBareParent: false, re: /\bdowntempo\b/i },
  { label: 'Ambient', parent: 'Ambient & Downtempo', isBareParent: false, re: /\bambient\b/i },
  { label: 'Electronica', parent: 'Ambient & Downtempo', isBareParent: false, re: /\belectronica\b/i },
  { label: 'IDM', parent: 'Ambient & Downtempo', isBareParent: false, re: /\bidm\b/i },

  // Bare parent genres (checked last, suppressed if a specific subgenre of the same parent matched)
  { label: 'Drum & Bass', parent: 'Drum & Bass', isBareParent: true, re: /\b(?:drum\s*(?:&|and|n)\s*bass|dnb|d&b)\b/i },
  { label: 'House', parent: 'House', isBareParent: true, re: /\bhouse\b/i },
  { label: 'Techno', parent: 'Techno', isBareParent: true, re: /\btechno\b/i },
  { label: 'Trance', parent: 'Trance', isBareParent: true, re: /\btrance\b/i },
];

export function extractDjGenresFromText(text: string): string[] {
  if (!text) return [];
  // Normalize hashtags and punctuation separators so "#melodictechno" or "#progressive_house" or "tech-house" match cleanly.
  const cleaned = text
    .replace(/#melodictechno\b/gi, 'melodic techno')
    .replace(/#hardtechno\b/gi, 'hard techno')
    .replace(/#progressivehouse\b/gi, 'progressive house')
    .replace(/#electrohouse\b/gi, 'electro house')
    .replace(/#techhouse\b/gi, 'tech house')
    .replace(/#deephouse\b/gi, 'deep house')
    .replace(/#afrohouse\b/gi, 'afro house')
    .replace(/#basshouse\b/gi, 'bass house')
    .replace(/#melodichouse\b/gi, 'melodic house')
    .replace(/#futurehouse\b/gi, 'future house')
    .replace(/#acidhouse\b/gi, 'acid house')
    .replace(/#acidtechno\b/gi, 'acid techno')
    .replace(/#minimaltechno\b/gi, 'minimal techno')
    .replace(/#upliftingtrance\b/gi, 'uplifting trance')
    .replace(/#progressivetrance\b/gi, 'progressive trance')
    .replace(/#melodicdubstep\b/gi, 'melodic dubstep')
    .replace(/#futurebass\b/gi, 'future bass')
    .replace(/#ukgarage\b/gi, 'uk garage')
    .replace(/#liquiddnb\b/gi, 'liquid dnb')
    .replace(/#drumandbass\b/gi, 'drum and bass')
    .replace(/#([a-z0-9_]+)/gi, (_, tag: string) => tag.replace(/_/g, ' '));

  const specificMatchedParents = new Set<string>();
  const matched: string[] = [];
  const seen = new Set<string>();

  for (const p of GENRE_PATTERNS) {
    if (!p.re.test(cleaned)) continue;
    if (p.isBareParent && specificMatchedParents.has(p.parent)) continue;
    if (!p.isBareParent) specificMatchedParents.add(p.parent);
    if (!seen.has(p.label)) {
      seen.add(p.label);
      matched.push(p.label);
    }
  }
  return matched;
}

export function stripTracklistFromDescription(description: string): string {
  if (!description) return '';
  const lines = description.split(/\r?\n/);
  const kept: string[] = [];
  const extraHashtags: string[] = [];
  let inTracklist = false;

  const tracklistHeaderRe = /^\s*(?:#*\s*)?(?:track\s*list|set\s*list|id\s*list|timestamps?|chapters?)\b/i;
  const timestampLineRe = /^\s*(?:\[?\d{1,2}:\d{2}(?::\d{2})?\]?)\s+/;

  for (const line of lines) {
    if (!inTracklist && (tracklistHeaderRe.test(line) || timestampLineRe.test(line))) {
      inTracklist = true;
      continue;
    }
    if (inTracklist) {
      // Preserve standalone hashtag footer lines if they appear after a tracklist (skip track lines)
      const trimmed = line.trim();
      if (trimmed.startsWith('#') && !/\d{1,2}:\d{2}/.test(trimmed)) {
        const tags = trimmed.match(/#[a-z0-9_]+/gi);
        if (tags) extraHashtags.push(...tags);
      }
      continue;
    }
    kept.push(line);
  }

  const header = kept.join('\n').slice(0, 600);
  if (extraHashtags.length > 0) {
    return `${header}\n${extraHashtags.join(' ')}`;
  }
  return header;
}

export function resolveDjSetGenres(params: {
  title: string;
  description?: string | null;
  tags?: string[];
  fallbackGenres?: string[];
}): {
  genres: string[];
  parentGenres: string[];
  source: 'title' | 'description' | 'artist_fallback' | 'unknown';
} {
  const fromTitle = extractDjGenresFromText(params.title);
  if (fromTitle.length > 0) {
    return { genres: fromTitle, parentGenres: parentGenresFor(fromTitle), source: 'title' };
  }

  const safeDesc = stripTracklistFromDescription(params.description || '');
  const filteredTags = (params.tags || [])
    .map((t) => t.trim())
    .filter((t) => t && !UMBRELLA_WORDS.has(t.toLowerCase().replace(/^#/, '')));
  const descAndTags = [safeDesc, filteredTags.join(' ')].filter(Boolean).join(' ');
  const fromDesc = extractDjGenresFromText(descAndTags);
  if (fromDesc.length > 0) {
    return { genres: fromDesc, parentGenres: parentGenresFor(fromDesc), source: 'description' };
  }

  const fallback = [...new Set((params.fallbackGenres || []).map((g) => g.trim()).filter(Boolean))];
  if (fallback.length > 0) {
    return { genres: fallback, parentGenres: parentGenresFor(fallback), source: 'artist_fallback' };
  }

  return { genres: [], parentGenres: [], source: 'unknown' };
}

const DJ_SET_EXCLUDE_RE =
  /\b(?:official\s+music\s+video|official\s+video|official\s+audio|audio[\s-]+only|visuali[sz]er|lyrics?\s+video|after[\s-]?movie|trailers?|teasers?|previews?|sneak\s+peek|recap|highlights?|interview|podcast|documentary|docuseries|vlog|tour\s+diary|day\s+in\s+the\s+life|studio\s+tour|gear\s+tour|q\s*&\s*a|full\s+album|album\s+stream|behind[\s-]+the[\s-]+scenes|making\s+of|unboxing|reaction|tutorial|how\s+to|tickets?\s+on\s+sale|lineup\s+announcement|announcement|promo)\b|#(short|shorts|vertical|fyp|foryou|tiktok|reels)\b/i;

const DJ_SET_VLOG_QUESTION_RE =
  /(?:\?\s*$|^\s*(?:is\s+this|why\s+i|how\s+i|what\s+happened)\b)/i;

const DJ_SET_POSITIVE_CUE_RE =
  /\b(?:full\s+set|live\s+set|dj\s+set|full\s+dj\s+set|full\s+live\s+set|b2b|back\s+to\s+back|f2f|face\s+to\s+face|boiler\s+room|cercle|essential\s+mix|live\s+@|live\s+at|live\s+from|recorded\s+live|mix\s+20\d{2}|set\s+20\d{2})\b/i;

const DJ_SET_SINGLE_TRACK_RE =
  /\([^)]*\b(?:remix|edit|bootleg|flip|rework)\b[^)]*\)|\b(?:clip|snippet)\b/i;

export function isObviouslyExcludedDjVideo(title: string): boolean {
  if (DJ_SET_EXCLUDE_RE.test(title)) return true;
  if (DJ_SET_VLOG_QUESTION_RE.test(title) && !DJ_SET_POSITIVE_CUE_RE.test(title) && !title.includes('|')) {
    return true;
  }
  return false;
}

export function isDjFullSetCandidate(
  title: string,
  durationSeconds: number | null,
  tags: string[],
  minDurationSeconds = 1200,
  isKnownDjOrFestivalChannel = false,
): boolean {
  if (DJ_SET_EXCLUDE_RE.test(title)) return false;
  if (DJ_SET_VLOG_QUESTION_RE.test(title) && !DJ_SET_POSITIVE_CUE_RE.test(title) && !title.includes('|')) {
    return false;
  }
  const badTags = new Set(['short', 'shorts', 'vertical', 'verticalvideo', 'fyp', 'tiktok', 'reels']);
  if (tags.some((t) => badTags.has(t.toLowerCase().trim().replace(/^#/, '')))) return false;

  if (durationSeconds !== null && durationSeconds !== undefined) {
    return durationSeconds >= minDurationSeconds;
  }

  // Reject single-track remixes/edits/clips when duration is unknown
  if (DJ_SET_SINGLE_TRACK_RE.test(title)) return false;

  // No duration available (e.g. no YouTube API key): require strong full-set cue or known "<Artist> | <Event>" format.
  if (DJ_SET_POSITIVE_CUE_RE.test(title)) return true;
  if (isKnownDjOrFestivalChannel && /\s*\|\s*/.test(title)) return true;
  return false;
}

// Known DJ duos/groups containing "&" so we don't split them as collaborations
const KNOWN_AMPERSAND_ACTS = [
  'Above & Beyond',
  'Chase & Status',
  'Solardo',
  'Dimitri Vegas & Like Mike',
  'Daft Punk',
  'Simian Mobile Disco',
  'Tchami & Malaa',
  'Camo & Krooked',
  'Koven',
  'Eli & Fur',
  'Prospa',
  'Sasha & John Digweed',
  'Adam Beyer & Cirez D',
  'Klangkuenstler',
  'Gorgon City',
  'Bicep',
  'Pola & Bryson',
  'A.M.C',
  'Sigma',
  'Delta Heavy',
  'Nero',
  'Galantis',
  'Krewella',
  'Adventure Club',
  'Zeds Dead',
  'Odesza',
  'Disclosure',
  'RÜFÜS DU SOL',
];

const KNOWN_FESTIVAL_BRANDS: Array<{ brand: string; re: RegExp }> = [
  { brand: 'Tomorrowland', re: /\btomorrowland\b/i },
  { brand: 'Coachella', re: /\bcoachella\b/i },
  { brand: 'Ultra', re: /\b(?:ultra\s+music\s+festival|ultra\s+miami|ultra\s+europe|ultra\s+japan|ultra\s+korea|umf|ultra)\b/i },
  { brand: 'EDC', re: /\b(?:electric\s+daisy\s+carnival|edc\s+las\s+vegas|edc\s+orlando|edc\s+mexico|edc)\b/i },
  { brand: 'Lost Lands', re: /\blost\s+lands\b/i },
  { brand: 'Boiler Room', re: /\bboiler\s+room\b/i },
  { brand: 'Cercle', re: /\bcercle\b/i },
  { brand: 'Defqon.1', re: /\bdefqon\.?\s*1\b/i },
  { brand: 'A State of Trance', re: /\b(?:a\s+state\s+of\s+trance|asot)\b/i },
  { brand: 'Awakenings', re: /\bawakenings\b/i },
  { brand: 'Time Warp', re: /\btime\s+warp\b/i },
  { brand: 'Creamfields', re: /\bcreamfields\b/i },
  { brand: 'Parookaville', re: /\bparookaville\b/i },
  { brand: 'Mysteryland', re: /\bmysteryland\b/i },
  { brand: 'Shambhala', re: /\bshambhala\b/i },
  { brand: 'Bass Canyon', re: /\bbass\s+canyon\b/i },
  { brand: 'Rampage', re: /\brampage\b/i },
  { brand: 'HÖR Berlin', re: /\bh[öo]r\b/i },
  { brand: 'Mixmag', re: /\bmixmag\b/i },
  { brand: 'Printworks', re: /\bprintworks\b/i },
  { brand: 'DGTL', re: /\bdgtl\b/i },
  { brand: 'Sónar', re: /\bs[óo]nar\b/i },
  { brand: 'Movement', re: /\bmovement\s+(?:detroit|festival)\b/i },
  { brand: 'Electric Forest', re: /\belectric\s+forest\b/i },
  { brand: 'Hard Summer', re: /\bhard\s+summer\b/i },
  { brand: 'Lollapalooza', re: /\blollapalooza\b/i },
  { brand: 'Glastonbury', re: /\bglastonbury\b/i },
  { brand: 'KFINITY', re: /\bkfinity\b/i },
  { brand: 'Dekmantel', re: /\bdekmantel\b/i },
  { brand: 'Kappa FuturFestival', re: /\bkappa\s+futur(?:festival)?\b/i },
  { brand: 'Sonus', re: /\bsonus\b/i },
  { brand: 'Resistance', re: /\bresistance\b/i },
  { brand: 'Beyond Wonderland', re: /\bbeyond\s+wonderland\b/i },
  { brand: 'Dreamstate', re: /\bdreamstate\b/i },
  { brand: 'Escape Halloween', re: /\bescape\s+(?:halloween|psycho\s+circus)\b/i },
  { brand: 'Nocturnal Wonderland', re: /\bnocturnal\s+wonderland\b/i },
  { brand: 'Verknipt', re: /\bverknipt\b/i },
  { brand: 'ADE', re: /\bade\s+20\d{2}\b|\bamsterdam\s+dance\s+event\b/i },
  { brand: 'Rhythm & Vines', re: /\brhythm\s*(?:&|and)\s*vines\b/i },
  { brand: 'Northern Bass', re: /\bnorthern\s+bass\b/i },
  { brand: 'Gotec Club', re: /\bgotec(?:\s+club)?\b/i },
  { brand: 'Bootshaus', re: /\bbootshaus\b/i },
  { brand: 'Wasteland', re: /\bwasteland\b/i },
  { brand: 'HTID', re: /\bhtid\b/i },
  { brand: 'Hive Festival', re: /\bhive\s+festival\b/i },
  { brand: 'Veld', re: /\bveld\b/i },
  { brand: 'S2O', re: /\bs2o\b/i },
  { brand: 'Watera', re: /\bwatera\b/i },
  { brand: 'Red Rocks', re: /\bred\s+rocks\b/i },
  { brand: '1001Tracklists', re: /\b1001tracklists\b/i },
  { brand: 'triple j', re: /\btriple\s*j\b/i },
];

const STAGE_PATTERNS: RegExp[] = [
  /\b(main\s*stage)\b/i,
  /\b(freedom\s+stage)\b/i,
  /\b(core\s+stage)\b/i,
  /\b(atmosphere(?:\s+stage)?)\b/i,
  /\b(prehistoric\s+(?:stage|paradox))\b/i,
  /\b(wompy\s+woods)\b/i,
  /\b(sahara(?:\s+tent)?)\b/i,
  /\b(yuma(?:\s+tent)?)\b/i,
  /\b(do\s*lab)\b/i,
  /\b(quasar(?:\s+stage)?)\b/i,
  /\b(circuit\s+grounds)\b/i,
  /\b(kinetic\s+field)\b/i,
  /\b(cosmic\s+meadow)\b/i,
  /\b(neon\s+garden)\b/i,
  /\b(bass\s*pod)\b/i,
  /\b(megastructure)\b/i,
  /\b(worldwide\s+stage)\b/i,
  /\b(library\s+stage)\b/i,
  /\b(crystal\s+garden)\b/i,
  /\b(planaxis)\b/i,
  /\b(rose\s+garden)\b/i,
  /\b(crater)\b/i,
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function cleanArtistToken(raw: string): string {
  return raw
    .replace(/#[a-z0-9_]+/gi, '')
    .replace(/\b(?:official|full\s+set|live\s+set|dj\s+set|live|recorded|4k|hd|set)\b/gi, '')
    .replace(/\b(?:we|wk|w)\s*[1-3]\b/gi, '')
    .replace(/\b(?:weekend|day)\s*[1-4]\b/gi, '')
    .replace(/\b(?:part|pt\.?|vol\.?)\s*\d+\b/gi, '')
    .replace(/\b\d+\s*(?:h|hr|hrs|hour|hours|min|mins|minute|minutes)\s+cut\b/gi, '')
    .replace(
      /\b(?:main\s*stage|freedom\s+stage|atmosphere(?:\s+stage)?|crystal\s+garden|core\s+stage|library\s+stage|sahara(?:\s+tent)?|yuma(?:\s+tent)?|do\s*lab|prehistoric(?:\s+stage)?|wompy\s+woods|kinetic\s+field|circuit\s+grounds|neon\s+garden)\b/gi,
      '',
    )
    .replace(/\b20\d{2}\b/g, '')
    .replace(/[()[\]]/g, '')
    .replace(/^[\s–—\-:,]+|[\s–—\-:,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeEventTitle(raw: string): string {
  const cleaned = raw
    .replace(/#[a-z0-9_]+/gi, '')
    .replace(/\b(?:4k|hd|full\s+set|live\s+set|dj\s+set|official|set)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  // If mostly ALL CAPS (e.g. "KFINITY MALAYSIA 2026"), gently title-case non-acronym words after the first brand token
  const letters = cleaned.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 6 && letters === letters.toUpperCase()) {
    return cleaned
      .split(/\s+/)
      .map((word, idx) => {
        if (idx === 0 || word.length <= 3 || /^(?:II|III|IV|NZ|UK|US|USA|EU|EDC|UMF|ASOT)$/i.test(word)) {
          return word;
        }
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(' ');
  }
  return cleaned;
}

export function extractStage(text: string): string | null {
  for (const re of STAGE_PATTERNS) {
    const m = re.exec(text);
    if (m?.[1]) {
      return m[1]
        .replace(/\s+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
    }
  }
  const generic = /\bstage\s*[:\-]\s*([A-Za-z0-9 '&-]{3,35})/i.exec(text);
  if (generic?.[1]) return generic[1].trim();
  return null;
}

export function extractFestivalAndEvent(
  title: string,
  channelName: string,
  channelFestivalBrand?: string | null,
  eventSegment?: string | null,
): { festival: string | null; eventTitle: string | null } {
  const haystack = `${eventSegment || ''} ${title} ${channelName}`;

  for (const entry of KNOWN_FESTIVAL_BRANDS) {
    if (entry.re.test(haystack)) {
      const eventTitle = eventSegment ? normalizeEventTitle(eventSegment) : entry.brand;
      return {
        festival: entry.brand,
        eventTitle: eventTitle || entry.brand,
      };
    }
  }

  if (channelFestivalBrand && channelFestivalBrand.trim()) {
    const brand = channelFestivalBrand.trim();
    const eventTitle = eventSegment ? normalizeEventTitle(eventSegment) : brand;
    return { festival: brand, eventTitle: eventTitle || brand };
  }

  // Only set `festival` when it's explicitly a "<Name> Festival" / "<Name> Fest" event,
  // so generic subtitles like "Melodic House Rooftop Mix", "The Torch", "Full Liveset", or "from Toulouse"
  // never pollute the Festivals filter dropdown.
  if (eventSegment) {
    const eventTitle = normalizeEventTitle(eventSegment);
    if (eventTitle) {
      const explicitFest = /\b([A-Za-z0-9][A-Za-z0-9 '&.-]{1,28}\s+(?:Festival|Fest))\b/i.exec(eventTitle);
      if (explicitFest?.[1]) {
        const festName = explicitFest[1]
          .replace(/^[([{\s]+|[)\]}\s]+$/g, '')
          .replace(/^(?:at|from|for|the|live\s+at|live\s+from)\s+/i, '')
          .trim();
        return { festival: festName || null, eventTitle };
      }
      return { festival: null, eventTitle };
    }
  }

  return { festival: null, eventTitle: null };
}

const NON_ARTIST_X_PARTNER_RE =
  /\b(?:studio|estudio|festival|fest|club|radio|stage|sessions?|records|recordings|warehouse|boiler|bpm|hard\s+bounce|hard\s+dance|hard\s+techno|techno|house|trance|dnb|dubstep)\b|\//i;

function splitArtistSegment(
  segment: string,
  preservedNames: string[],
): { artists: string[]; isB2b: boolean; xEventSuffix?: string | null } {
  let working = segment.trim();
  if (!working) return { artists: [], isB2b: false, xEventSuffix: null };

  // Strip trailing genre descriptors like "– TECHNO LIVE SET"
  working = working.replace(/\s*[–—-]\s*(?:[a-z]+\s+){0,3}(?:live\s+set|dj\s+set|full\s+set|set|mix)\b.*$/i, '').trim();

  // Protect known "&" names AND tracked names containing/ending with "X" (e.g. "HANNAH X", "KIRA X")
  const placeholders = new Map<string, string>();
  let idx = 0;
  for (const name of [...preservedNames].sort((a, b) => b.length - a.length)) {
    if (!name.includes('&') && !/\bx\b/i.test(name)) continue;
    const re = new RegExp(`\\b${escapeRe(name)}\\b`, 'i');
    if (re.test(working)) {
      const token = `__PRESERVED_${idx++}__`;
      placeholders.set(token, name);
      working = working.replace(re, token);
    }
  }

  // If a protected name like "HANNAH X" is immediately followed by an event/festival string
  // (e.g. "__PRESERVED_0__ HYPERFREEDOM FESTIVAL / HARD BOUNCE..."), peel the remainder off as an event suffix.
  let xEventSuffix: string | null = null;
  const strongB2bCue = /\b(?:b2b|back\s+to\s+back|f2f|face\s+to\s+face|vs\.?)\b/i.test(working);
  const hasXSeparator = /\s+x\s+/i.test(working);

  if (!strongB2bCue && hasXSeparator) {
    const xParts = working.split(/\s+x\s+/i);
    if (xParts.length === 2 && NON_ARTIST_X_PARTNER_RE.test(xParts[1])) {
      working = xParts[0].trim();
      xEventSuffix = xParts[1].trim();
    }
  } else if (!strongB2bCue && /^__PRESERVED_\d+__\s+/.test(working)) {
    const pm = /^(__PRESERVED_\d+__)\s+(.+)$/.exec(working);
    if (pm?.[2] && NON_ARTIST_X_PARTNER_RE.test(pm[2])) {
      working = pm[1];
      xEventSuffix = pm[2].trim();
    }
  }

  const b2bCue = /\b(?:b2b|back\s+to\s+back|f2f|face\s+to\s+face|vs\.?)\b|\s+x\s+/i.test(working);

  const parts = b2bCue
    ? working.split(/\s+(?:b2b|back\s+to\s+back|f2f|face\s+to\s+face|vs\.?|x)\s+/i)
    : [working];

  const artists: string[] = [];
  const seen = new Set<string>();
  for (const raw of parts) {
    let restored = raw;
    for (const [token, orig] of placeholders.entries()) {
      restored = restored.replace(token, orig);
    }
    const cleaned = cleanArtistToken(restored);
    if (!cleaned || cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      artists.push(cleaned);
    }
  }

  return { artists, isB2b: b2bCue && artists.length >= 2, xEventSuffix };
}

const NON_MUSIC_TALK_RE =
  /\b(?:talks?|neutrality|geopolitics|taiwan|china|strategy|magnolia\s+network|renovation|mini\s+reni|bathroom|backyard|patio|sunroom|designs?\s+her|dr\.\s+[a-z]+|podcast|interview|lecture|news|teleexpressu|korespondentk[ęe])\b/i;

const MUSIC_DJ_CONTEXT_RE =
  /\b(?:dj|full\s+set|live\s+set|dj\s+set|b2b|f2f|h[öo]r|boiler\s+room|cercle|tomorrowland|coachella|ultra|umf|edc|lost\s+lands|club|rave|tracklist|soundcloud|resident\s+advisor|mix|festival|sets?|electronic)\b/i;

export function hasMusicOrDjContext(params: {
  title: string;
  description?: string | null;
  tags?: string[];
  channelName?: string | null;
  categoryId?: string | null;
}): boolean {
  const title = params.title || '';
  const ch = params.channelName || '';
  if (NON_MUSIC_TALK_RE.test(title) || NON_MUSIC_TALK_RE.test(ch)) return false;
  if (params.categoryId === '10') return true;

  const combined = `${title} ${ch} ${(params.tags || []).join(' ')} ${(params.description || '').slice(0, 500)}`;
  if (extractDjGenresFromText(combined).length > 0) return true;
  if (MUSIC_DJ_CONTEXT_RE.test(combined)) return true;
  return false;
}

const FAN_COMPILATION_TITLE_RE =
  /\b(?:\d+\s*(?:hours?|hrs?|mins?|minutes?)\s+of\b|\d+\s*min(?:ute)?\s+[a-z]+\s+(?:set|mix)\b|mix\s*#?\d*\s+by\b|mixed\s+by\b|set\s+by\b|showcase\s+vol\b|best\s+of\b|megamix\b|tribute\s+mix\b|compilation\b|playlist\s+mix\b)/i;

const FAN_REUPLOAD_DESC_RE =
  /\b(?:i\s+don'?t\s+own|do\s+not\s+own|not\s+making\s+money\s+with\s+this\s+video|want\s+me\s+to\s+remove|copyright\s+informations?|credit\s+goes\s+to\s+all|all\s+rights\s+belong\s+to|fan\s*cam|crowd\s+view)\b/i;

export function isFanCompilationOrReupload(title: string, description?: string | null): boolean {
  if (FAN_COMPILATION_TITLE_RE.test(title)) return true;
  // Comma-separated list of 3+ artists in a title is almost always a compilation/bedroom mix
  if (/[^,|]+,\s*[^,|]+,\s*[^,|]+/.test(title)) return true;
  const descHead = (description || '').slice(0, 800);
  if (descHead && FAN_REUPLOAD_DESC_RE.test(descHead)) return true;
  return false;
}

const SAFE_FOLLOWING_WORDS_RE =
  /^(?:at|from|in|live|b2b|f2f|vs|x|presents?|set|mix|official|dj|full|we[1-3]|weekend|day|mainstage|music|radio|club|the|on|for|with|by)$/i;

function hasSurnameCollision(rawTitle: string, singleWordName: string, multiWordAliases: string[]): boolean {
  if (multiWordAliases.length === 0) return false;
  const escaped = escapeRe(singleWordName);
  const re = new RegExp(`\\b${escaped}\\s+([A-Z][a-z]+)\\b`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawTitle)) !== null) {
    const nextWord = m[1];
    if (!nextWord || !/^[A-Z][a-z]+$/.test(nextWord) || SAFE_FOLLOWING_WORDS_RE.test(nextWord)) continue;
    const matchesAlias = multiWordAliases.some((a) =>
      a.toLowerCase().includes(`${singleWordName.toLowerCase()} ${nextWord.toLowerCase()}`),
    );
    if (!matchesAlias) return true;
  }
  return false;
}

function titleMentionsDjName(haystackNorm: string, name: string): boolean {
  const needle = normalizeForMatch(name);
  if (!needle) return false;
  return new RegExp(`(?:^|\\s)${escapeRe(needle)}(?:\\s|$)`).test(haystackNorm);
}

export function parseDjSetMetadata(params: {
  title: string;
  channelName: string;
  channelFestivalBrand?: string | null;
  description?: string | null;
  trackedDjs: Array<{ name: string; aliases: string[]; defaultGenres: string[] }>;
  channelOwnerDjName?: string | null;
}): {
  matchedDjs: string[];
  allArtists: string[];
  isB2b: boolean;
  festival: string | null;
  eventTitle: string | null;
  stage: string | null;
  fallbackGenres: string[];
} {
  const { title, channelName, channelFestivalBrand, description, trackedDjs, channelOwnerDjName } = params;
  const cleanTitle = title.replace(/#[a-z0-9_]+/gi, '').replace(/\s+/g, ' ').trim();

  // Helper to detect genre/set descriptor segments like "Hard Trance, Bounce & Techno Set" or "Hard Techno + Schranz Set"
  const isGenreDescriptorSegment = (seg: string): boolean => {
    const s = seg.trim();
    if (!s) return true;
    const hasGenre = extractDjGenresFromText(s).length > 0;
    const hasSetWord = /\b(?:set|mix|live|session|sessions|podcast|radio|vol\.?\s*\d+|episode|ep\.?\s*\d+)\b/i.test(s);
    if (hasGenre && hasSetWord) return true;
    if (hasGenre && /[,&/+]/.test(s)) return true;
    if (
      /^(?:\d+(?:\s*1\/2|\.\d+)?\s*(?:h|hr|hrs|hour|hours|m|min|mins|minute|minutes)(?:\s+(?:cut|set|mix|version|edition|live))?|(?:full|extended|uncut)\s+(?:cut|set|mix|version))$/i.test(
        s,
      )
    ) {
      return true;
    }
    return false;
  };

  // Helper to detect location/event segments like "Live from Toulouse" or "Live from a Berlin house party"
  const isLocationOrEventSegment = (seg: string): boolean => {
    const s = seg.trim();
    if (!s) return true;
    if (/^(?:live\s+(?:from|at|in)|recorded\s+(?:live|at|in)|@)\b/i.test(s)) return true;
    if (KNOWN_FESTIVAL_BRANDS.some((b) => b.re.test(s))) return true;
    return false;
  };

  // Split "<Artist> | <Event>" or "<Genre Set> | <Artist> | <Location>"
  let artistSegment = cleanTitle;
  let eventSegment: string | null = null;

  const hasExplicitEvent = cleanTitle.includes('|');
  if (hasExplicitEvent) {
    const pipeSegs = cleanTitle
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (pipeSegs.length >= 2) {
      const firstIsNonArtist = isGenreDescriptorSegment(pipeSegs[0]) || isLocationOrEventSegment(pipeSegs[0]);
      if (firstIsNonArtist) {
        const artistIdx = pipeSegs.findIndex(
          (s) => !isGenreDescriptorSegment(s) && !isLocationOrEventSegment(s),
        );
        if (artistIdx !== -1) {
          artistSegment = pipeSegs[artistIdx];
          eventSegment = pipeSegs.filter((_, i) => i !== artistIdx).join(' | ') || null;
        } else {
          artistSegment = pipeSegs[0];
          eventSegment = pipeSegs.slice(1).join(' | ') || null;
        }
      } else {
        artistSegment = pipeSegs[0];
        eventSegment = pipeSegs.slice(1).join(' | ') || null;
      }
    }
  }

  // Move parenthetical/bracketed tags like "(Acid Techno DJ Set)" into eventSegment before splitting artist
  const parenParts: string[] = [];
  artistSegment = artistSegment
    .replace(/\s*[([]([^)\]]+)[)\]]/g, (_, inner: string) => {
      parenParts.push(inner.trim());
      return '';
    })
    .replace(/\s+/g, ' ')
    .trim();
  if (parenParts.length > 0) {
    eventSegment = [eventSegment, ...parenParts].filter(Boolean).join(' | ');
  }

  const liveAtMatch = /^(.*?)\s+(?:live\s+)?(?:at|from|@)\s+(.+)$/i.exec(artistSegment);
  if (liveAtMatch) {
    artistSegment = liveAtMatch[1].trim();
    eventSegment = eventSegment ? `${liveAtMatch[2].trim()} | ${eventSegment}` : liveAtMatch[2].trim();
  }

  const cleanChName = channelName
    .replace(/\s*(?:official|music|dj)\s*$/i, '')
    .trim();

  // Multi-segment spaced separators inside artistSegment (runs even after "@ Venue" is peeled off!)
  // e.g. "Hard Trance, Bounce & Techno Set - Charleen Herzig - Fastway2Move" -> artist "Charleen Herzig", event "Fastway2Move"
  if (!hasExplicitEvent && /\s+(?:[-–—•·]|\/\/)\s+/.test(artistSegment)) {
    const segs = artistSegment
      .split(/\s+(?:[-–—•·]|\/\/)\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (segs.length >= 2) {
      const chNorm = cleanChName.toLowerCase();
      const eventSegs: string[] = [];
      const candidateSegs: string[] = [];
      for (const seg of segs) {
        if (isGenreDescriptorSegment(seg) || KNOWN_FESTIVAL_BRANDS.some((b) => b.re.test(seg))) {
          eventSegs.push(seg);
        } else if (segs.length >= 3 && chNorm.length >= 2 && seg.toLowerCase() === chNorm) {
          eventSegs.push(seg);
        } else {
          candidateSegs.push(seg);
        }
      }
      if (candidateSegs.length >= 1) {
        artistSegment = candidateSegs[0];
        const extras = [...eventSegs, ...candidateSegs.slice(1)];
        if (extras.length > 0) {
          eventSegment = eventSegment ? `${extras.join(' | ')} | ${eventSegment}` : extras.join(' | ');
        }
      }
    }
  } else if (!hasExplicitEvent && !liveAtMatch) {
    // Fallback: if no separator exists at all but a known festival brand appears inside artistSegment, split before it
    for (const entry of KNOWN_FESTIVAL_BRANDS) {
      const m = entry.re.exec(artistSegment);
      if (m && m.index > 1) {
        const left = artistSegment.slice(0, m.index).trim();
        const right = artistSegment.slice(m.index).trim();
        if (left.length >= 2) {
          artistSegment = left;
          eventSegment = eventSegment ? `${right} | ${eventSegment}` : right;
          break;
        }
      }
    }
  }

  // If the title isn't a B2B and starts with the uploading channel's own name followed by a space
  // (e.g. "S3RL Post-Ultimately Presents..." on channel "S3RL"), use the channel name as the artist.
  if (
    cleanChName.length >= 2 &&
    !/\b(?:b2b|back\s+to\s+back|f2f|face\s+to\s+face|vs\.?)\b/i.test(artistSegment) &&
    artistSegment.toLowerCase().startsWith(`${cleanChName.toLowerCase()} `)
  ) {
    const remainder = artistSegment.slice(cleanChName.length).trim();
    artistSegment = cleanChName;
    if (!eventSegment && remainder) {
      eventSegment = remainder;
    }
  }

  const preservedNames = [
    ...KNOWN_AMPERSAND_ACTS,
    ...trackedDjs.map((d) => d.name),
    ...trackedDjs.flatMap((d) => d.aliases),
  ];

  const { artists: parsedArtists, isB2b: segmentIsB2b, xEventSuffix } = splitArtistSegment(
    artistSegment,
    preservedNames,
  );
  if (xEventSuffix) {
    eventSegment = eventSegment ? `${xEventSuffix} | ${eventSegment}` : xEventSuffix;
  }
  const titleNorm = normalizeForMatch(cleanTitle);

  const matchedDjs: string[] = [];
  const matchedSet = new Set<string>();
  const fallbackGenres: string[] = [];
  const fallbackSeen = new Set<string>();

  for (const dj of trackedDjs) {
    const names = [dj.name, ...dj.aliases].filter(Boolean);
    const multiWordAliases = names
      .map((n) => n.replace(/[^a-zA-Z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((n) => n.split(/\s+/).length >= 2);
    const matches =
      (channelOwnerDjName && channelOwnerDjName.toLowerCase() === dj.name.toLowerCase()) ||
      names.some((n) => {
        if (!titleMentionsDjName(titleNorm, n)) return false;
        const cleanN = n.replace(/[^a-zA-Z0-9\s]+/g, ' ').trim();
        if (cleanN.split(/\s+/).length === 1 && multiWordAliases.length > 0) {
          if (hasSurnameCollision(cleanTitle, cleanN, multiWordAliases)) return false;
        }
        return true;
      });
    if (matches && !matchedSet.has(dj.name)) {
      matchedSet.add(dj.name);
      matchedDjs.push(dj.name);
      for (const g of dj.defaultGenres || []) {
        const key = g.trim().toLowerCase();
        if (key && !fallbackSeen.has(key)) {
          fallbackSeen.add(key);
          fallbackGenres.push(g.trim());
        }
      }
    }
  }

  // Deduplicate with tracked DJs FIRST so canonical casing (e.g. "Schnoxine" vs "SCHNOXINE") always wins.
  const allArtists: string[] = [];
  const allSeen = new Set<string>();
  for (const a of [...matchedDjs, ...parsedArtists]) {
    const key = normalizeForMatch(a);
    if (!key || allSeen.has(key)) continue;
    allSeen.add(key);
    allArtists.push(a);
  }
  if (channelOwnerDjName && allArtists.length === 0) {
    allArtists.push(channelOwnerDjName);
  }

  const isB2b =
    segmentIsB2b ||
    (/\b(?:b2b|back\s+to\s+back|f2f|face\s+to\s+face)\b/i.test(cleanTitle) && allArtists.length >= 2);

  // On a solo tracked DJ's own channel OR a non-B2B set that already matched tracked DJ(s),
  // use the canonical matched DJ(s) so random channel/radio names (e.g. "SLAM!") don't pollute the Artists list.
  const finalArtists =
    channelOwnerDjName && !isB2b
      ? [channelOwnerDjName]
      : matchedDjs.length > 0 && !isB2b
        ? [...matchedDjs]
        : allArtists;

  const { festival, eventTitle } = extractFestivalAndEvent(
    cleanTitle,
    channelName,
    channelFestivalBrand,
    eventSegment,
  );
  const stage = extractStage(`${cleanTitle} ${stripTracklistFromDescription(description || '')}`);

  return {
    matchedDjs,
    allArtists: finalArtists,
    isB2b,
    festival,
    eventTitle,
    stage,
    fallbackGenres,
  };
}

export function matchesChannelFilter(params: {
  filterMode: DjChannelFilterMode;
  allowedGenres: string[];
  matchedDjs: string[];
  titleOrDescGenres: string[];
  titleOrDescParentGenres: string[];
}): boolean {
  const { filterMode, allowedGenres, matchedDjs, titleOrDescGenres, titleOrDescParentGenres } = params;
  if (filterMode === 'all') return true;
  if (matchedDjs.length > 0) return true;
  if (filterMode === 'tracked_djs') return false;

  // tracked_or_genres
  const allowed = new Set(allowedGenres.map((g) => g.trim().toLowerCase()).filter(Boolean));
  if (allowed.size === 0) return false;
  return [...titleOrDescGenres, ...titleOrDescParentGenres].some((g) => allowed.has(g.toLowerCase()));
}
