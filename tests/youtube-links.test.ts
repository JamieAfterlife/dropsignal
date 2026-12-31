import { afterEach, describe, expect, it, vi } from 'vitest';
import { getYoutubeLinkProps } from '../src/utils/youtubeLinks';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getYoutubeLinkProps', () => {
  it('keeps standard watch URL intact on desktop without intent://', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0',
    });
    const props = getYoutubeLinkProps('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(props).toEqual({
      href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      target: '_blank',
      rel: 'noopener noreferrer',
    });
  });

  it('converts watch URLs to youtu.be on Android and iOS', () => {
    for (const ua of [
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
    ]) {
      vi.stubGlobal('navigator', { userAgent: ua });
      expect(getYoutubeLinkProps('https://www.youtube.com/watch?v=abc123XYZ').href).toBe(
        'https://youtu.be/abc123XYZ',
      );
      expect(getYoutubeLinkProps('https://m.youtube.com/watch?v=abc123XYZ&t=42').href).toBe(
        'https://youtu.be/abc123XYZ',
      );
      expect(getYoutubeLinkProps('https://www.youtube.com/watch?list=PL1&v=abc123XYZ').href).toBe(
        'https://youtu.be/abc123XYZ',
      );
    }
  });

  it('normalizes m.youtube.com non-watch URLs and passes through youtu.be on mobile', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile',
    });
    expect(getYoutubeLinkProps('https://m.youtube.com/@SpiritboxOfficial').href).toBe(
      'https://www.youtube.com/@SpiritboxOfficial',
    );
    expect(getYoutubeLinkProps('https://youtu.be/xyz987').href).toBe('https://youtu.be/xyz987');
  });
});
