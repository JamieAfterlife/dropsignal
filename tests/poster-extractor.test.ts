import { describe, expect, it } from 'vitest';
import { extractBestPosterFromHtml, isSafeExternalPosterUrl } from '../worker/poster';

describe('isSafeExternalPosterUrl', () => {
  it('allows valid external http/https URLs and blocks private/local hosts', () => {
    expect(isSafeExternalPosterUrl('https://cdn.example.com/poster.jpg')).toBe(true);
    expect(isSafeExternalPosterUrl('http://example.com/flyer.png')).toBe(true);
    expect(isSafeExternalPosterUrl('http://localhost:8787/test.jpg')).toBe(false);
    expect(isSafeExternalPosterUrl('http://127.0.0.1/test.jpg')).toBe(false);
    expect(isSafeExternalPosterUrl('http://192.168.1.5/test.jpg')).toBe(false);
    expect(isSafeExternalPosterUrl('ftp://example.com/poster.jpg')).toBe(false);
    expect(isSafeExternalPosterUrl('')).toBe(false);
  });
});

describe('extractBestPosterFromHtml', () => {
  const baseUrl = 'https://example.co.nz/events/gig-night';

  it('prefers an embedded portrait flyer img over a landscape og:image', () => {
    const html = `
      <html>
        <head>
          <meta property="og:image" content="https://cdn.example.co.nz/og-banner.jpg" />
          <meta property="og:image:width" content="1200" />
          <meta property="og:image:height" content="630" />
        </head>
        <body>
          <img src="https://cdn.example.co.nz/logo.png" width="300" height="400" alt="Site logo" />
          <img src="https://cdn.example.co.nz/event-flyer.jpg" width="800" height="1000" alt="Tour poster" />
        </body>
      </html>
    `;
    expect(extractBestPosterFromHtml(html, baseUrl, { preferPortrait: true })).toEqual({
      url: 'https://cdn.example.co.nz/event-flyer.jpg',
      isPortrait: true,
    });
  });

  it('picks the largest URL from srcset on a portrait poster img', () => {
    const html = `
      <img
        src="https://cdn.example.co.nz/poster-400.jpg"
        srcset="https://cdn.example.co.nz/poster-400.jpg 400w, https://cdn.example.co.nz/poster-1200.jpg 1200w"
        width="800"
        height="1100"
        alt="Event poster"
      />
    `;
    expect(extractBestPosterFromHtml(html, baseUrl, { preferPortrait: true })).toEqual({
      url: 'https://cdn.example.co.nz/poster-1200.jpg',
      isPortrait: true,
    });
  });

  it('ignores logos, icons, SVGs, sponsors, and tiny images', () => {
    const html = `
      <img src="https://cdn.example.co.nz/poster.svg" width="800" height="1000" alt="poster" />
      <img src="https://cdn.example.co.nz/sponsor-poster.jpg" width="800" height="1000" alt="sponsor" />
      <img src="https://cdn.example.co.nz/tiny-poster.jpg" width="120" height="180" alt="poster" />
      <img src="https://cdn.example.co.nz/icon.png" width="800" height="1000" class="header-icon" />
    `;
    expect(extractBestPosterFromHtml(html, baseUrl, { preferPortrait: true })).toBeNull();
  });

  it('resolves relative src paths against baseUrl', () => {
    const html = `<img src="/uploads/poster.jpg" width="700" height="1000" alt="Official flyer" />`;
    expect(extractBestPosterFromHtml(html, baseUrl, { preferPortrait: true })).toEqual({
      url: 'https://example.co.nz/uploads/poster.jpg',
      isPortrait: true,
    });
  });

  it('returns null for landscape-only og:image when preferPortrait is true', () => {
    const html = `
      <head>
        <meta property="og:image" content="https://cdn.example.co.nz/wide.jpg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
      </head>
    `;
    expect(extractBestPosterFromHtml(html, baseUrl, { preferPortrait: true })).toBeNull();
  });

  it('falls back to landscape og:image when preferPortrait is false', () => {
    const html = `
      <head>
        <meta property="og:image" content="https://cdn.example.co.nz/wide.jpg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
      </head>
    `;
    expect(extractBestPosterFromHtml(html, baseUrl, { preferPortrait: false })).toEqual({
      url: 'https://cdn.example.co.nz/wide.jpg',
      isPortrait: false,
    });
  });
});
