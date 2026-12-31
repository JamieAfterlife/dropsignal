import { extractOgImage } from './sync/concerts';

export function isSafeExternalPosterUrl(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '[::1]' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const NOISE_RE =
  /\b(?:logo|icon|favicon|avatar|sprite|badge|sponsor|footer|header|nav|payment|visa|mastercard|afterpay|facebook|instagram|twitter|tiktok|youtube|placeholder|pixel|tracking)\b/i;

const POSTER_HINT_RE = /\b(?:poster|flyer|lineup|line-up|tour-poster|artwork)\b/i;
const BANNER_HINT_RE = /\b(?:banner|hero|landscape|wide|og-image|thumb)\b/i;
const SKIP_EXT_RE = /\.(?:svg|ico|gif)(?:[?#]|$)/i;

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  const val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
  return val || null;
}

function parseMetaNumber(html: string, property: string): number | null {
  const re = new RegExp(
    `<meta[^>]*property=["']${property}["'][^>]*content=["'](\\d+)["']|<meta[^>]*content=["'](\\d+)["'][^>]*property=["']${property}["']`,
    'i',
  );
  const m = re.exec(html);
  const n = m ? Number(m[1] || m[2]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractTwitterImage(html: string): string | null {
  if (!html) return null;
  const m =
    /<meta[^>]*name=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["']|<meta[^>]*content=["']([^"']+)["'][^>]*name=["']twitter:image(?::src)?["']/i.exec(
      html,
    );
  const url = (m?.[1] || m?.[2] || '').trim();
  return url || null;
}

function resolveHttpUrl(raw: string | null, baseUrl: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^data:/i.test(trimmed)) return null;
  try {
    const resolved = new URL(trimmed, baseUrl).toString();
    if (!isSafeExternalPosterUrl(resolved) || resolved.endsWith('/')) return null;
    if (SKIP_EXT_RE.test(resolved)) return null;
    return resolved;
  } catch {
    return null;
  }
}

function pickBestSrcset(srcset: string): { url: string; maxWidth: number } | null {
  let bestUrl = '';
  let bestWidth = -1;
  for (const part of srcset.split(',')) {
    const tokens = part.trim().split(/\s+/);
    const url = tokens[0];
    if (!url) continue;
    const desc = tokens[1] || '';
    const wMatch = /^(\d+)w$/i.exec(desc);
    const width = wMatch ? Number(wMatch[1]) : 0;
    if (width > bestWidth || (width === bestWidth && !bestUrl)) {
      bestWidth = width;
      bestUrl = url;
    }
  }
  return bestUrl ? { url: bestUrl, maxWidth: Math.max(0, bestWidth) } : null;
}

export function extractBestPosterFromHtml(
  html: string,
  baseUrl: string,
  options?: { preferPortrait?: boolean },
): { url: string; isPortrait: boolean } | null {
  if (!html) return null;

  let bestImg: { url: string; score: number; isPortrait: boolean; confirmedLandscape: boolean } | null = null;

  const imgTagRe = /<img\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = imgTagRe.exec(html)) !== null) {
    const tag = match[0];
    const srcsetRaw = getAttr(tag, 'srcset') || getAttr(tag, 'data-srcset');
    const srcsetPick = srcsetRaw ? pickBestSrcset(srcsetRaw) : null;
    const rawCandidate =
      srcsetPick?.url ||
      getAttr(tag, 'data-src') ||
      getAttr(tag, 'data-lazy-src') ||
      getAttr(tag, 'src');

    const url = resolveHttpUrl(rawCandidate, baseUrl);
    if (!url) continue;

    const alt = getAttr(tag, 'alt') || '';
    const cls = getAttr(tag, 'class') || '';
    const signalText = `${url} ${alt} ${cls}`;
    if (NOISE_RE.test(signalText)) continue;

    const widthAttr = Number(getAttr(tag, 'width') || '');
    const heightAttr = Number(getAttr(tag, 'height') || '');
    const hasWidth = Number.isFinite(widthAttr) && widthAttr > 0;
    const hasHeight = Number.isFinite(heightAttr) && heightAttr > 0;

    if ((hasWidth && widthAttr < 250) || (hasHeight && heightAttr < 250)) {
      continue;
    }

    const aspectRatio = hasWidth && hasHeight ? heightAttr / widthAttr : null;
    const confirmedPortrait =
      aspectRatio !== null && aspectRatio > 1.05 && aspectRatio <= 2.2 && heightAttr >= 400;
    const confirmedLandscape = aspectRatio !== null && widthAttr > heightAttr * 1.25;

    let score = 0;
    if (confirmedPortrait) score += 100;
    if (POSTER_HINT_RE.test(signalText)) score += 50;
    if ((srcsetPick && srcsetPick.maxWidth >= 800) || (hasHeight && heightAttr >= 800)) score += 25;
    if (confirmedLandscape) score -= 40;
    if (BANNER_HINT_RE.test(signalText)) score -= 30;

    if (score >= 40 && (!bestImg || score > bestImg.score)) {
      bestImg = {
        url,
        score,
        isPortrait: confirmedPortrait || (!confirmedLandscape && POSTER_HINT_RE.test(signalText) && score >= 50),
        confirmedLandscape,
      };
    }
  }

  if (bestImg && bestImg.isPortrait && !bestImg.confirmedLandscape) {
    return { url: bestImg.url, isPortrait: true };
  }

  const ogImg = resolveHttpUrl(extractOgImage(html), baseUrl);
  const ogWidth = parseMetaNumber(html, 'og:image:width');
  const ogHeight = parseMetaNumber(html, 'og:image:height');
  const ogIsPortrait =
    ogImg !== null && ogWidth !== null && ogHeight !== null && ogHeight > ogWidth * 1.05;

  if (options?.preferPortrait) {
    if (ogImg && ogIsPortrait) {
      return { url: ogImg, isPortrait: true };
    }
    return null;
  }

  const twitterImg = resolveHttpUrl(extractTwitterImage(html), baseUrl);
  const fallback = ogImg || twitterImg;
  if (fallback) {
    return { url: fallback, isPortrait: fallback === ogImg && ogIsPortrait };
  }

  return null;
}
