/**
 * Build an ordered list of candidate image URLs for viewing a concert poster
 * at high resolution, best candidate first and original URL last as fallback.
 */
export function getHighResPosterCandidates(url: string | null | undefined): string[] {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed) return [];

  const candidates: string[] = [];
  const pushUnique = (value: string) => {
    if (value && !candidates.includes(value)) {
      candidates.push(value);
    }
  };

  try {
    const parsed = new URL(trimmed);

    // Live Nation CDN: bump ?width=480&quality=80 -> ?width=1600&quality=92
    if (/(?:dynamicmedia|networksites)\.livenationinternational\.com$/i.test(parsed.hostname)) {
      const upgraded = new URL(parsed.toString());
      upgraded.searchParams.set('width', '1600');
      upgraded.searchParams.set('quality', '92');
      upgraded.searchParams.delete('height');
      pushUnique(upgraded.toString());
    }

    // Webflow CDN: strip responsive resize suffixes like -p-500, -p-800, -p-1080
    if (/(?:cdn\.prod|assets-global)\.website-files\.com$/i.test(parsed.hostname)) {
      const nextPath = parsed.pathname.replace(/-p-(?:500|800|1080)(\.(?:avif|webp|jpe?g|png))$/i, '$1');
      if (nextPath !== parsed.pathname) {
        const upgraded = new URL(parsed.toString());
        upgraded.pathname = nextPath;
        pushUnique(upgraded.toString());
      }
    }

    // WordPress thumbnails: /wp-content/uploads/.../poster-300x300.jpg -> poster.jpg
    if (/\/wp-content\/uploads\//i.test(parsed.pathname)) {
      const nextPath = parsed.pathname.replace(/-\d{2,4}x\d{2,4}(\.(?:jpe?g|png|webp|avif))$/i, '$1');
      if (nextPath !== parsed.pathname) {
        const upgraded = new URL(parsed.toString());
        upgraded.pathname = nextPath;
        pushUnique(upgraded.toString());
      }
    }

    // Squarespace CDN: ensure format=1500w when missing or smaller than 1500w
    if (/images\.squarespace-cdn\.com$/i.test(parsed.hostname)) {
      const currentFormat = parsed.searchParams.get('format');
      const formatMatch = currentFormat ? /^(\d+)w$/i.exec(currentFormat.trim()) : null;
      const currentWidth = formatMatch ? Number(formatMatch[1]) : 0;
      if (!currentFormat || (formatMatch && currentWidth < 1500)) {
        const upgraded = new URL(parsed.toString());
        upgraded.searchParams.set('format', '1500w');
        pushUnique(upgraded.toString());
      }
    }
  } catch {
    // Non-absolute or malformed URL: fall through to returning original.
  }

  pushUnique(trimmed);
  return candidates;
}

/**
 * Build a Google Images search URL pre-filtered to Large + Tall (portrait)
 * images so the user can quickly locate an official printable poster.
 */
export function buildPosterSearchUrl(
  title: string,
  date?: string | null,
  city?: string | null,
): string {
  const cleanTitle = title.replace(/"/g, '').replace(/\s+/g, ' ').trim();
  const cleanCity = (city || '').replace(/"/g, '').replace(/\s+/g, ' ').trim();
  const isGenericCountry = /^(?:nz|au|new zealand|australia)$/i.test(cleanCity);
  const cityPart =
    cleanCity &&
    !isGenericCountry &&
    !cleanTitle.toLowerCase().includes(cleanCity.toLowerCase())
      ? ` ${cleanCity}`
      : '';
  const yearMatch = date ? /^(\d{4})/.exec(date.trim()) : null;
  const year = yearMatch ? yearMatch[1] : null;
  const yearPart = year && !cleanTitle.includes(year) ? ` ${year}` : '';
  const query = `"${cleanTitle}"${cityPart}${yearPart} poster`;
  return `https://www.google.com/search?tbm=isch&tbs=isz:l,iar:t&q=${encodeURIComponent(query)}`;
}
