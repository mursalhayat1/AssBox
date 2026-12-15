import { describe, expect, it } from 'vitest';
import {
  PROVIDERS,
  buildEmbedUrl,
  getProviderConfig,
  isEmbedProvider,
  type EmbedProvider,
} from '../src/lib/embed-providers';
import { validateProviderUrl } from '../src/lib/navigation-security';

const URL_CASES: Array<[
  EmbedProvider, 'movie' | 'tv', number, number, number, string,
]> = [
  ['nxsha', 'movie', 550, 1, 1, 'https://nxsha.space/embed/movie/550?color=%23aab4c0'],
  ['nxsha', 'tv', 1399, 2, 5, 'https://nxsha.space/embed/tv/1399/2/5?color=%23aab4c0'],
  ['screenscape', 'movie', 550, 1, 1, 'https://screenscape.me/embed?tmdb=550&type=movie'],
  ['screenscape', 'tv', 1399, 2, 5, 'https://screenscape.me/embed?tmdb=1399&type=tv&s=2&e=5'],
  ['cinextream', 'movie', 550, 1, 1, 'https://cinextream.cc/api/embed/movie/550'],
  ['cinextream', 'tv', 1399, 2, 5, 'https://cinextream.cc/api/embed/tv/1399/2/5'],
  ['vidbolt', 'movie', 550, 1, 1, 'https://vidbolt.pro/movie/550?theme=aab4c0'],
  ['vidbolt', 'tv', 1399, 2, 5, 'https://vidbolt.pro/tv/1399/2/5?theme=aab4c0&nextEpisodeButton=false&episodesButton=false'],
  ['vidgold', 'movie', 550, 1, 1, 'https://player.vidgold.net/embed/movie/550?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff'],
  ['vidgold', 'tv', 1399, 2, 5, 'https://player.vidgold.net/embed/tv/1399/2/5?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff&showNextEpisode=false&hideepisodelist=true'],
  ['vidrift', 'movie', 550, 1, 1, 'https://embed.vidrift.net/embed/movie/550?brandColor=aab4c0&font=Inter&caps=0'],
  ['vidrift', 'tv', 1399, 2, 5, 'https://embed.vidrift.net/embed/tv/1399/2/5?brandColor=aab4c0&font=Inter&caps=0&autonext=0&hide=next%2Cepisodes'],
  ['vidmario', 'movie', 550, 1, 1, 'https://player.vidmario.net/embed/movie/550?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff'],
  ['vidmario', 'tv', 1399, 2, 5, 'https://player.vidmario.net/embed/tv/1399/2/5?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff&showNextEpisode=false&hideepisodelist=true'],
  ['vidqueen', 'movie', 550, 1, 1, 'https://vidqueen.st/embed/movie/550?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff'],
  ['vidqueen', 'tv', 1399, 2, 5, 'https://vidqueen.st/embed/tv/1399/2/5?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff&showNextEpisode=false&hideepisodelist=true'],
];

describe('provider catalog', () => {
  it('lists every provider in switcher order with its label', () => {
    expect(PROVIDERS.map(p => p.id)).toEqual([
      'nxsha', 'screenscape', 'cinextream', 'vidbolt',
      'vidgold', 'vidrift', 'vidmario', 'vidqueen',
    ]);
    expect(PROVIDERS.map(p => p.label)).toEqual([
      'NxSha', 'ScreenScape', 'Cinextream', 'VidBolt',
      'VidGold', 'VidRift', 'VidMario', 'VidQueen',
    ]);
  });

  it('maps each provider to its tracking bridge', () => {
    expect(getProviderConfig('vidgold')).toMatchObject({
      origin: 'https://player.vidgold.net',
      bridge: 'player-event',
    });
    expect(getProviderConfig('vidrift')).toMatchObject({
      origin: 'https://embed.vidrift.net',
      bridge: 'vidrift',
    });
    expect(getProviderConfig('vidbolt')).toMatchObject({
      origin: 'https://vidbolt.pro',
      bridge: 'vidbolt',
    });
    expect(getProviderConfig('nxsha').bridge).toBeUndefined();
  });

  it('recognizes saved provider ids and rejects anything else', () => {
    for (const provider of PROVIDERS) expect(isEmbedProvider(provider.id)).toBe(true);
    expect(isEmbedProvider('unknown')).toBe(false);
    expect(isEmbedProvider(null)).toBe(false);
    expect(isEmbedProvider(42)).toBe(false);
  });
});

describe('buildEmbedUrl', () => {
  it.each(URL_CASES)('builds the %s %s URL', (provider, mediaType, tmdbId, season, episode, expected) => {
    expect(buildEmbedUrl(provider, mediaType, tmdbId, season, episode)).toBe(expected);
  });
});

describe('provider URL validation', () => {
  it('accepts each approved player origin', () => {
    expect(validateProviderUrl('https://player.vidgold.net/embed/movie/550'))
      .toBe('https://player.vidgold.net/embed/movie/550');
    expect(validateProviderUrl('https://embed.vidrift.net/embed/movie/550'))
      .toBe('https://embed.vidrift.net/embed/movie/550');
    expect(validateProviderUrl('https://player.vidmario.net/embed/movie/550'))
      .toBe('https://player.vidmario.net/embed/movie/550');
    expect(validateProviderUrl('https://vidqueen.st/embed/movie/550'))
      .toBe('https://vidqueen.st/embed/movie/550');
  });

  it('rejects lookalike and insecure origins', () => {
    expect(validateProviderUrl('https://player.vidgold.net.attacker.example/embed/movie/550')).toBeNull();
    expect(validateProviderUrl('http://vidqueen.st/embed/movie/550')).toBeNull();
    expect(validateProviderUrl('javascript:alert(1)')).toBeNull();
    expect(validateProviderUrl('http://nxsha.space/embed/movie/550')).toBeNull();
  });
});
