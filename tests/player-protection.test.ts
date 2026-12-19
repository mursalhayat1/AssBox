import { describe, expect, it } from 'vitest';
import { getPlayerProtection } from '../src/lib/player-protection';

const SANDBOX = 'allow-scripts allow-same-origin allow-presentation';

describe('getPlayerProtection', () => {
  it.each([
    ['https://nxsha.space/embed/movie/550?color=%23aab4c0', 'no-referrer'],
    ['https://screenscape.me/embed?tmdb=550&type=movie', 'origin'],
  ])('protects the exact provider origin %s', (url, referrerPolicy) => {
    const protection = getPlayerProtection(url);
    expect(protection).not.toBeNull();
    expect(protection?.sandbox).toBe(SANDBOX);
    expect(protection?.referrerPolicy).toBe(referrerPolicy);
  });

  it.each([
    'https://player.nxsha.space/embed/movie/550',
    'https://cdn.screenscape.me/embed?tmdb=550',
    'https://NXSHA.Space/embed/movie/550',
  ])('protects legitimate subdomains and case variants: %s', url => {
    expect(getPlayerProtection(url)).not.toBeNull();
  });

  it.each([
    'https://nxsha.space.evil.com/embed/movie/550',
    'https://evilnxsha.space/embed/movie/550',
    'https://nxsha-space.com/embed/movie/550',
    'https://notscreenscape.me/embed',
    'https://screenscape.me.example.org/embed',
    'https://user:pass@nxsha.space/embed/movie/550',
    'http://nxsha.space/embed/movie/550',
    'not a url',
    '',
  ])('does not protect lookalikes, credentialed, non-https or invalid URLs: %s', url => {
    expect(getPlayerProtection(url)).toBeNull();
  });

  it.each([
    'https://vidbolt.pro/movie/550',
    'https://cinextream.cc/api/embed/movie/550',
    'https://player.vidgold.net/embed/movie/550',
    'https://embed.vidrift.net/embed/movie/550',
    'https://player.vidmario.net/embed/movie/550',
    'https://vidqueen.st/embed/movie/550',
  ])('leaves other providers unprotected: %s', url => {
    expect(getPlayerProtection(url)).toBeNull();
  });

  it('denies ad-capable sandbox tokens and keeps playback permissions', () => {
    const protection = getPlayerProtection('https://nxsha.space/embed/movie/550');
    expect(protection).not.toBeNull();
    const sandbox = protection!.sandbox;
    for (const denied of [
      'allow-popups',
      'allow-popups-to-escape-sandbox',
      'allow-top-navigation',
      'allow-modals',
      'allow-downloads',
      'allow-forms',
      'allow-pointer-lock',
      'allow-storage-access-by-user-activation',
    ]) {
      expect(sandbox).not.toContain(denied);
    }
    expect(protection!.allow).toBe('autoplay; fullscreen; picture-in-picture; encrypted-media');
    expect(protection!.allow).not.toContain('fullscreen *');
  });
});
