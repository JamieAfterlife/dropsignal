import { describe, expect, it } from 'vitest';
import { buildPosterSearchUrl, getHighResPosterCandidates } from '../src/utils/posterUrl';

describe('getHighResPosterCandidates', () => {
  it('returns empty array for null, undefined, or whitespace', () => {
    expect(getHighResPosterCandidates(null)).toEqual([]);
    expect(getHighResPosterCandidates(undefined)).toEqual([]);
    expect(getHighResPosterCandidates('   ')).toEqual([]);
  });

  it('upgrades Live Nation CDN width and quality with original fallback', () => {
    const original =
      'https://dynamicmedia.livenationinternational.com/a/b/c/poster.jpg?format=webp&width=480&quality=80&height=300';
    const result = getHighResPosterCandidates(original);
    expect(result).toHaveLength(2);
    expect(result[0]).toContain('width=1600');
    expect(result[0]).toContain('quality=92');
    expect(result[0]).toContain('format=webp');
    expect(result[0]).not.toContain('height=');
    expect(result[1]).toBe(original);
  });

  it('strips Webflow responsive resize suffixes (-p-500, -p-800, -p-1080)', () => {
    const p500 = 'https://cdn.prod.website-files.com/abc/poster-p-500.webp';
    expect(getHighResPosterCandidates(p500)).toEqual([
      'https://cdn.prod.website-files.com/abc/poster.webp',
      p500,
    ]);

    const p800 = 'https://assets-global.website-files.com/abc/poster-p-800.jpg';
    expect(getHighResPosterCandidates(p800)).toEqual([
      'https://assets-global.website-files.com/abc/poster.jpg',
      p800,
    ]);
  });

  it('strips WordPress upload dimension suffixes', () => {
    const original = 'https://example.co.nz/wp-content/uploads/2026/05/poster-300x300.jpg';
    expect(getHighResPosterCandidates(original)).toEqual([
      'https://example.co.nz/wp-content/uploads/2026/05/poster.jpg',
      original,
    ]);
  });

  it('adds or bumps Squarespace format parameter to 1500w', () => {
    const noFormat = 'https://images.squarespace-cdn.com/content/v1/abc/poster.png';
    expect(getHighResPosterCandidates(noFormat)).toEqual([
      'https://images.squarespace-cdn.com/content/v1/abc/poster.png?format=1500w',
      noFormat,
    ]);

    const smallFormat = 'https://images.squarespace-cdn.com/content/v1/abc/poster.png?format=500w';
    expect(getHighResPosterCandidates(smallFormat)).toEqual([
      'https://images.squarespace-cdn.com/content/v1/abc/poster.png?format=1500w',
      smallFormat,
    ]);

    const alreadyLarge = 'https://images.squarespace-cdn.com/content/v1/abc/poster.png?format=2500w';
    expect(getHighResPosterCandidates(alreadyLarge)).toEqual([alreadyLarge]);
  });

  it('returns only the original URL for unrecognized hosts without duplicates', () => {
    const original = 'https://s1.ticketm.net/dam/a/123/art.jpg';
    expect(getHighResPosterCandidates(original)).toEqual([original]);
  });
});

describe('buildPosterSearchUrl', () => {
  it('builds a Google Images Large + Tall search URL including the city and event year', () => {
    const url = buildPosterSearchUrl('Deep Hard N Funky', '2026-07-18', 'Auckland');
    expect(url).toContain('https://www.google.com/search?tbm=isch&tbs=isz:l,iar:t&q=');
    const decoded = decodeURIComponent(url.split('&q=')[1]);
    expect(decoded).toBe('"Deep Hard N Funky" Auckland 2026 poster');
  });

  it('does not duplicate the year or city if already present in the title', () => {
    const url = buildPosterSearchUrl('Laneway Festival Auckland 2026', '2026-02-05', 'auckland');
    const decoded = decodeURIComponent(url.split('&q=')[1]);
    expect(decoded).toBe('"Laneway Festival Auckland 2026" poster');
  });

  it('skips generic country placeholders as the city', () => {
    expect(decodeURIComponent(buildPosterSearchUrl('Good Things', '2026-12-04', 'Australia').split('&q=')[1])).toBe(
      '"Good Things" 2026 poster',
    );
    expect(decodeURIComponent(buildPosterSearchUrl('Northern Bass', '2026-12-29', 'NZ').split('&q=')[1])).toBe(
      '"Northern Bass" 2026 poster',
    );
  });

  it('strips double quotes and handles missing date and city', () => {
    const url = buildPosterSearchUrl('The "Live" Show');
    const decoded = decodeURIComponent(url.split('&q=')[1]);
    expect(decoded).toBe('"The Live Show" poster');
  });
});
