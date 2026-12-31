/**
 * Returns standard https:// link props for YouTube URLs.
 * On mobile, converts watch URLs to https://youtu.be/<id> so OS App Links
 * hand off cleanly to the YouTube app without triggering ERR_UNKNOWN_URL_SCHEME.
 */
export function getYoutubeLinkProps(url: string): {
  href: string;
  target: '_blank';
  rel: string;
} {
  let href = url;
  if (typeof navigator !== 'undefined' && /android|iphone|ipad|ipod/i.test(navigator.userAgent)) {
    const watchMatch = /^https?:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([a-zA-Z0-9_-]{6,})/i.exec(url);
    if (watchMatch) {
      href = `https://youtu.be/${watchMatch[1]}`;
    } else if (/^https?:\/\/m\.youtube\.com\//i.test(url)) {
      href = url.replace(/^https?:\/\/m\.youtube\.com\//i, 'https://www.youtube.com/');
    }
  }
  return {
    href,
    target: '_blank',
    rel: 'noopener noreferrer',
  };
}
