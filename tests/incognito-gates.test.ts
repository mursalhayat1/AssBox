import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: 'user-1' } } } })) },
    from: vi.fn(),
  },
}));

import { supabase } from '@/lib/supabase/client';
import { setIncognitoEnabled } from '@/lib/incognito';
import { getMovieProgress, saveMovieProgress } from '@/hooks/usePlaybackProgress';
import { addToLibrary } from '@/lib/supabase/library';
import { markEpisodeWatched } from '@/lib/supabase/episodeProgress';

const fromMock = vi.mocked(supabase.from);

const payload = {
  tmdb_id: 42, media_type: 'movie' as const, title: 'Fixture',
  poster_path: null, backdrop_path: null, vote_average: 7,
  release_date: '2026-01-01', status: 'Watching' as const, note: null, user_rating: null,
};

// This runtime has no working localStorage global (Node 26 experimental stub),
// so the tests provide an in-memory Storage implementation.
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => { map.delete(k); },
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  sessionStorage.clear();
  setIncognitoEnabled(false);
  fromMock.mockReset();
  fromMock.mockReturnValue({ upsert: vi.fn(async () => ({ error: null })) } as never);
});

describe('incognito gates', () => {
  it('does not persist playback progress while incognito', () => {
    setIncognitoEnabled(true);
    saveMovieProgress(42, 120, 600);
    expect(localStorage.getItem('progress_movie_42')).toBeNull();
    expect(getMovieProgress(42)).toBeNull();
  });

  it('persists playback progress when incognito is off', () => {
    saveMovieProgress(42, 120, 600);
    expect(getMovieProgress(42)).toMatchObject({ positionSecs: 120, durationSecs: 600 });
  });

  it('does not write library items while incognito', async () => {
    setIncognitoEnabled(true);
    await addToLibrary(payload);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('writes library items when incognito is off', async () => {
    await addToLibrary(payload);
    expect(fromMock).toHaveBeenCalledWith('library_items');
  });

  it('does not write episode progress while incognito', async () => {
    setIncognitoEnabled(true);
    await markEpisodeWatched(7, 1, 1);
    expect(fromMock).not.toHaveBeenCalled();
  });
});
