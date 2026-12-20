import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MediaPlayerModal from '../src/components/movie/MediaPlayerModal';
import {
  getMovieProgress, getTVProgress, saveMovieProgress, saveTVProgress,
} from '../src/hooks/usePlaybackProgress';
import { setIncognitoEnabled } from '../src/lib/incognito';

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
  motion: { div: 'div' },
}));

vi.mock('../src/services/tmdb', () => ({
  getTVSeason: vi.fn(async () => ({
    episodes: Array.from({ length: 10 }, (_, i) => ({ episode_number: i + 1 })),
  })),
}));

describe('MediaPlayerModal provider playback', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('localStorage', {
      clear: () => storage.clear(),
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    storage.set('watchbox_embed_provider', 'vidbolt');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses ScreenScape when no provider preference is saved', () => {
    storage.delete('watchbox_embed_provider');
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('https://screenscape.me/embed?tmdb=550&type=movie');
  });

  it.each([
    ['nxsha', 'no-referrer'],
    ['screenscape', 'origin'],
  ] as const)(
    'applies the centralized protection config to the %s player',
    (provider, referrerPolicy) => {
      storage.set('watchbox_embed_provider', provider);
      render(
        <MediaPlayerModal
          open
          onClose={vi.fn()}
          tmdbId={550}
          mediaType="movie"
          title="Test movie"
        />,
      );

      const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
      expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-presentation');
      expect(iframe.getAttribute('allow')).toBe('autoplay; fullscreen; picture-in-picture; encrypted-media');
      expect(iframe.getAttribute('referrerpolicy')).toBe(referrerPolicy);
      expect(iframe.hasAttribute('allowfullscreen')).toBe(true);
    },
  );

  it.each([
    'cinextream', 'vidbolt', 'vidgold', 'vidrift', 'vidmario', 'vidqueen',
  ])(
    'keeps the %s player iframe unrestricted with playback permissions',
    provider => {
      storage.set('watchbox_embed_provider', provider);
      render(
        <MediaPlayerModal
          open
          onClose={vi.fn()}
          tmdbId={550}
          mediaType="movie"
          title="Test movie"
        />,
      );

      const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
      expect(iframe.hasAttribute('sandbox')).toBe(false);
      expect(iframe.getAttribute('allow')).toBe('autoplay; fullscreen *; picture-in-picture; encrypted-media');
      expect(iframe.hasAttribute('allowfullscreen')).toBe(true);
    },
  );

  it('uses a saved valid provider', () => {
    storage.set('watchbox_embed_provider', 'vidgold');
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe(
      'https://player.vidgold.net/embed/movie/550?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff',
    );
  });

  it('falls back to ScreenScape when the saved provider is unknown', () => {
    storage.set('watchbox_embed_provider', 'bogus');
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('https://screenscape.me/embed?tmdb=550&type=movie');
  });

  it('switches providers without restricting the selected iframe', () => {
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch embed provider' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cinextream' }));

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('https://cinextream.cc/api/embed/movie/550');
    expect(iframe.hasAttribute('sandbox')).toBe(false);
    expect(storage.get('watchbox_embed_provider')).toBe('cinextream');
  });

  it('shows the Incognito badge only while incognito is on', () => {
    setIncognitoEnabled(true);
    const view = render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );
    expect(screen.getByText('Incognito')).toBeInTheDocument();
    view.unmount();

    setIncognitoEnabled(false);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );
    expect(screen.queryByText('Incognito')).toBeNull();
  });

  it('seeks to saved progress when VidBolt is ready and saves playback events', () => {
    saveMovieProgress(550, 90, 300);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage');
    fireEvent.load(iframe);
    fireEvent.click(screen.getByRole('button', { name: /Resume/ }));
    expect(postMessage).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://vidbolt.pro',
        source: iframe.contentWindow,
        data: { type: 'ready' },
      }));
    });

    expect(postMessage).toHaveBeenNthCalledWith(
      1,
      { type: 'seek', time: 90 },
      'https://vidbolt.pro',
    );
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      { type: 'play' },
      'https://vidbolt.pro',
    );

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://untrusted.example',
        source: iframe.contentWindow,
        data: { type: 'timeupdate', time: 999 },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://vidbolt.pro',
        source: iframe.contentWindow,
        data: { type: 'timeupdate', time: 90 },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://vidbolt.pro',
        source: iframe.contentWindow,
        data: { type: 'timeupdate', time: 123 },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://vidbolt.pro',
        source: iframe.contentWindow,
        data: { type: 'durationchange', duration: 360 },
      }));
    });

    expect(getMovieProgress(550)).toMatchObject({
      positionSecs: 123,
      durationSecs: 360,
    });
  });

  it('resumes VidGold, ignores startup zero frames, and saves absolute progress', () => {
    storage.set('watchbox_embed_provider', 'vidgold');
    saveMovieProgress(550, 90, 300);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe(
      'https://player.vidgold.net/embed/movie/550?primarycolor=aab4c0&secondarycolor=0a0b0d&iconcolor=ffffff',
    );
    const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage');
    fireEvent.load(iframe);
    fireEvent.click(screen.getByRole('button', { name: /Resume/ }));
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'SET_TIME', time: 90 },
      'https://player.vidgold.net',
    );

    act(() => {
      // Wrong origin: ignored.
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://untrusted.example',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 999, duration: 300 } },
      }));
      // Correct origin, wrong source: ignored.
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: window,
        data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 888, duration: 300 } },
      }));
      // Startup frame before the seek lands: must not overwrite 90.
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 0, duration: 300 } },
      }));
    });
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 90, durationSecs: 300 });

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'seeked', currentTime: 90, duration: 300 } },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'pause', currentTime: 123, duration: 360 } },
      }));
    });
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 123, durationSecs: 360 });
  });

  it('accepts playback samples after the resume seek guard expires', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    storage.set('watchbox_embed_provider', 'vidgold');
    saveMovieProgress(550, 90, 300);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    fireEvent.load(iframe);
    fireEvent.click(screen.getByRole('button', { name: /Resume/ }));

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 0, duration: 300 } },
      }));
    });
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 90 });

    now.mockReturnValue(1_010_000);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 50, duration: 300 } },
      }));
    });
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 50, durationSecs: 300 });
  });

  it('resumes VidRift, requests state, and saves playback progress', () => {
    storage.set('watchbox_embed_provider', 'vidrift');
    saveMovieProgress(550, 90, 300);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe(
      'https://embed.vidrift.net/embed/movie/550?brandColor=aab4c0&font=Inter&caps=0',
    );
    const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage');
    fireEvent.load(iframe);
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'vidrift:get-state' },
      'https://embed.vidrift.net',
    );

    fireEvent.click(screen.getByRole('button', { name: /Resume/ }));
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'vidrift:resume', currentTime: 90 },
      'https://embed.vidrift.net',
    );

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://embed.vidrift.net',
        source: iframe.contentWindow,
        data: { type: 'vidrift:state', currentTime: 90, duration: 300 },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://embed.vidrift.net',
        source: iframe.contentWindow,
        data: { type: 'vidrift:paused', currentTime: 123, duration: 360 },
      }));
    });
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 123, durationSecs: 360 });
  });

  it('starts over from the beginning on a newly tracked provider', () => {
    storage.set('watchbox_embed_provider', 'vidgold');
    saveMovieProgress(550, 90, 300);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage');
    fireEvent.load(iframe);
    fireEvent.click(screen.getByRole('button', { name: /Start over/ }));

    expect(postMessage).toHaveBeenCalledWith(
      { type: 'SET_TIME', time: 0 },
      'https://player.vidgold.net',
    );
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 0, durationSecs: 0 });
  });

  it('keeps saved progress when a bridged provider never emits a sample', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    storage.set('watchbox_embed_provider', 'vidgold');
    saveMovieProgress(550, 10, 1000);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    fireEvent.load(iframe);
    now.mockReturnValue(1_030_000);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 40, durationSecs: 1000 });
  });

  it('uses the VidRift referrer policy without a sandbox', () => {
    storage.set('watchbox_embed_provider', 'vidrift');
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(iframe.hasAttribute('sandbox')).toBe(false);
  });

  it('carries the current position when switching providers mid-playback', () => {
    storage.set('watchbox_embed_provider', 'vidgold');
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    fireEvent.load(iframe);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 120, duration: 300 } },
      }));
    });
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 120, durationSecs: 300 });

    fireEvent.click(screen.getByRole('button', { name: 'Switch embed provider' }));
    fireEvent.click(screen.getByRole('button', { name: 'VidRift' }));

    const switched = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    const postMessage = vi.spyOn(switched.contentWindow!, 'postMessage');
    fireEvent.load(switched);

    expect(postMessage).toHaveBeenNthCalledWith(
      1,
      { type: 'vidrift:resume', currentTime: 120 },
      'https://embed.vidrift.net',
    );
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      { type: 'vidrift:get-state' },
      'https://embed.vidrift.net',
    );
    expect(getMovieProgress(550)).toMatchObject({ positionSecs: 120, durationSecs: 300 });
  });

  it('keeps the resume overlay when switching providers before deciding', () => {
    storage.set('watchbox_embed_provider', 'vidbolt');
    saveMovieProgress(550, 90, 300);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    fireEvent.load(iframe);
    expect(screen.getByRole('button', { name: /Resume/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Switch embed provider' }));
    fireEvent.click(screen.getByRole('button', { name: 'VidGold' }));

    const switched = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    const postMessage = vi.spyOn(switched.contentWindow!, 'postMessage');
    fireEvent.load(switched);
    expect(postMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Resume/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Resume/ }));
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'SET_TIME', time: 90 },
      'https://player.vidgold.net',
    );
  });

  it('tracks the next episode when the resume prompt is left undecided', async () => {
    storage.set('watchbox_embed_provider', 'vidgold');
    saveTVProgress(1399, 2, 5, 120, 300);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={1399}
        mediaType="tv"
        title="Test show"
        totalSeasons={2}
        initialSeason={2}
        initialEpisode={5}
      />,
    );

    await waitFor(() => {
      const next = screen.getByRole('button', { name: 'Next episode' }) as HTMLButtonElement;
      expect(next.disabled).toBe(false);
    });

    const iframe = screen.getByTitle('Test show player') as HTMLIFrameElement;
    fireEvent.load(iframe);
    expect(screen.getByRole('button', { name: /Resume/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Next episode' }));

    const nextIframe = screen.getByTitle('Test show player') as HTMLIFrameElement;
    fireEvent.load(nextIframe);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: nextIframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 200, duration: 300 } },
      }));
    });

    expect(getTVProgress(1399)).toMatchObject({
      season: 2,
      episode: 6,
      positionSecs: 200,
      durationSecs: 300,
    });
  });

  it('marks a TV episode once when ended and does not double-mark it on Next', async () => {
    storage.set('watchbox_embed_provider', 'vidgold');
    const onEpisodeLeft = vi.fn();
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        onEpisodeLeft={onEpisodeLeft}
        tmdbId={1399}
        mediaType="tv"
        title="Test show"
        totalSeasons={2}
        initialSeason={2}
        initialEpisode={5}
      />,
    );

    await waitFor(() => {
      const next = screen.getByRole('button', { name: 'Next episode' }) as HTMLButtonElement;
      expect(next.disabled).toBe(false);
    });

    const iframe = screen.getByTitle('Test show player') as HTMLIFrameElement;
    fireEvent.load(iframe);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'ended', currentTime: 300, duration: 300 } },
      }));
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.vidgold.net',
        source: iframe.contentWindow,
        data: { type: 'PLAYER_EVENT', data: { event: 'ended', currentTime: 300, duration: 300 } },
      }));
    });

    expect(onEpisodeLeft).toHaveBeenCalledTimes(1);
    expect(onEpisodeLeft).toHaveBeenCalledWith(2, 5);
    expect(getTVProgress(1399)).toMatchObject({
      season: 2,
      episode: 5,
      positionSecs: 300,
      durationSecs: 300,
      watchedEpisodes: expect.arrayContaining(['2-5']),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Next episode' }));
    expect(onEpisodeLeft).toHaveBeenCalledTimes(1);
  });

});
