import { validateProviderUrl } from './navigation-security';

export type EmbedProvider = 'nxsha' | 'screenscape' | 'cinextream' | 'vidbolt'
  | 'vidgold' | 'vidrift' | 'vidmario' | 'vidqueen';

export type ProviderBridge = 'vidbolt' | 'player-event' | 'vidrift';

export interface ProviderConfig {
  id: EmbedProvider;
  label: string;
  origin: string;
  bridge?: ProviderBridge;
}

export const PROVIDERS: ProviderConfig[] = [
  { id: 'nxsha', label: 'NxSha', origin: 'https://nxsha.space' },
  { id: 'screenscape', label: 'ScreenScape', origin: 'https://screenscape.me' },
  { id: 'cinextream', label: 'Cinextream', origin: 'https://cinextream.cc' },
  { id: 'vidbolt', label: 'VidBolt', origin: 'https://vidbolt.pro', bridge: 'vidbolt' },
  { id: 'vidgold', label: 'VidGold', origin: 'https://player.vidgold.net', bridge: 'player-event' },
  { id: 'vidrift', label: 'VidRift', origin: 'https://embed.vidrift.net', bridge: 'vidrift' },
  { id: 'vidmario', label: 'VidMario', origin: 'https://player.vidmario.net', bridge: 'player-event' },
  { id: 'vidqueen', label: 'VidQueen', origin: 'https://vidqueen.st', bridge: 'player-event' },
];

export function isEmbedProvider(value: unknown): value is EmbedProvider {
  return PROVIDERS.some(provider => provider.id === value);
}

export function getProviderConfig(provider: EmbedProvider): ProviderConfig {
  const config = PROVIDERS.find(candidate => candidate.id === provider);
  if (!config) throw new Error(`Unknown embed provider: ${provider}`);
  return config;
}

function approvedEmbedUrl(url: string): string {
  const validatedUrl = validateProviderUrl(url);
  if (!validatedUrl) throw new Error('Embed provider URL is not from an approved HTTPS origin.');
  return validatedUrl;
}

export function buildEmbedUrl(
  provider: EmbedProvider,
  mediaType: 'movie' | 'tv',
  tmdbId: number,
  season = 1,
  episode = 1,
): string {
  if (provider === 'screenscape') {
    const params = new URLSearchParams({ tmdb: String(tmdbId), type: mediaType });
    if (mediaType === 'tv') {
      params.set('s', String(season));
      params.set('e', String(episode));
    }
    return approvedEmbedUrl(`https://screenscape.me/embed?${params.toString()}`);
  }

  if (provider === 'cinextream') {
    if (mediaType === 'tv') {
      return approvedEmbedUrl(`https://cinextream.cc/api/embed/tv/${tmdbId}/${season}/${episode}`);
    }
    return approvedEmbedUrl(`https://cinextream.cc/api/embed/movie/${tmdbId}`);
  }

  if (provider === 'vidbolt') {
    const suffix = mediaType === 'tv'
      ? `?theme=aab4c0&nextEpisodeButton=false&episodesButton=false`
      : '?theme=aab4c0';
    if (mediaType === 'tv') {
      return approvedEmbedUrl(`https://vidbolt.pro/tv/${tmdbId}/${season}/${episode}${suffix}`);
    }
    return approvedEmbedUrl(`https://vidbolt.pro/movie/${tmdbId}${suffix}`);
  }

  if (provider === 'vidrift') {
    const params = new URLSearchParams({
      brandColor: 'aab4c0',
      font: 'Inter',
      caps: '0',
    });
    if (mediaType === 'tv') {
      params.set('autonext', '0');
      params.set('hide', 'next,episodes');
    }
    const path = mediaType === 'tv'
      ? `/embed/tv/${tmdbId}/${season}/${episode}`
      : `/embed/movie/${tmdbId}`;
    return approvedEmbedUrl(`https://embed.vidrift.net${path}?${params.toString()}`);
  }

  if (provider === 'vidgold' || provider === 'vidmario' || provider === 'vidqueen') {
    const base = getProviderConfig(provider).origin;
    const path = mediaType === 'tv'
      ? `/embed/tv/${tmdbId}/${season}/${episode}`
      : `/embed/movie/${tmdbId}`;
    const controls = mediaType === 'tv' ? '&showNextEpisode=false&hideepisodelist=true' : '';
    return approvedEmbedUrl(`${base}${path}?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff${controls}`);
  }

  const color = encodeURIComponent('#aab4c0');
  if (mediaType === 'tv') {
    return approvedEmbedUrl(`https://nxsha.space/embed/tv/${tmdbId}/${season}/${episode}?color=${color}`);
  }
  return approvedEmbedUrl(`https://nxsha.space/embed/movie/${tmdbId}?color=${color}`);
}
