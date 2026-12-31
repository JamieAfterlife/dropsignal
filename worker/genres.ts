export type GenreBucket =
  | 'Metal'
  | 'Hardcore / Punk'
  | 'Rock'
  | 'Electronic / DnB'
  | 'Hip-Hop'
  | 'Indie / Pop'
  | 'Other';

const GENRE_RULES: Array<{ bucket: GenreBucket; re: RegExp }> = [
  {
    bucket: 'Metal',
    re: /\b(?:metal|metalcore|deathcore|death\s*metal|black\s*metal|thrash|doom|sludge|djent|grindcore|nu[\s-]?metal|heavy\s*metal|prog(?:ressive)?\s*metal|symphonic\s*metal|power\s*metal|groove\s*metal|folk\s*metal)\b/i,
  },
  {
    bucket: 'Hardcore / Punk',
    re: /\b(?:hardcore|post[\s-]?hardcore|punk|pop[\s-]?punk|skate\s*punk|emo|screamo|crust|beatdown|crossover)\b/i,
  },
  {
    bucket: 'Electronic / DnB',
    re: /\b(?:drum\s*(?:&|and|n)\s*bass|dnb|d&b|dubstep|electronic|edm|techno|house|trance|synthwave|industrial|electro|rave|bass\s*music|ukg|garage|breakbeat|ambient)\b/i,
  },
  {
    bucket: 'Hip-Hop',
    re: /\b(?:hip[\s-]?hop|rap|trap|grime|boom\s*bap|drill)\b/i,
  },
  {
    bucket: 'Rock',
    re: /\b(?:rock|alt(?:ernative)?\s*rock|hard\s*rock|grunge|stoner|shoegaze|post[\s-]?rock|psychedelic|garage\s*rock|classic\s*rock|britpop)\b/i,
  },
  {
    bucket: 'Indie / Pop',
    re: /\b(?:indie|pop|synth[\s-]?pop|dream\s*pop|r&b|rnb|soul|funk|folk|acoustic|jazz|blues|country|reggae|ska)\b/i,
  },
];

export function classifyGenreFromTags(tags: Array<{ name?: string; count?: number } | string>): GenreBucket | null {
  const ordered = [...tags]
    .map((t) => (typeof t === 'string' ? { name: t, count: 1 } : { name: t.name || '', count: t.count ?? 1 }))
    .filter((t) => t.name)
    .sort((a, b) => b.count - a.count);

  // If an artist has any strong Metal / Deathcore / Metalcore tag with positive count, prefer Metal
  const positiveTags = ordered.filter((t) => t.count > 0);
  if (positiveTags.some((t) => /\b(?:deathcore|metalcore|death\s*metal|black\s*metal|thrash|slamming)\b/i.test(t.name))) {
    return 'Metal';
  }

  for (const tag of ordered) {
    for (const rule of GENRE_RULES) {
      if (rule.re.test(tag.name)) return rule.bucket;
    }
  }
  return null;
}

export function inferConcertGenre(title: string, categoryText?: string | null, artistGenre?: string | null): GenreBucket {
  if (artistGenre && artistGenre !== 'Other') return artistGenre as GenreBucket;
  const combined = `${categoryText || ''} ${title}`;
  for (const rule of GENRE_RULES) {
    if (rule.re.test(combined)) return rule.bucket;
  }
  return 'Other';
}
