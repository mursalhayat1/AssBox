/**
 * Covers the auth-aware module cache in useForYouRecommendations: a user's
 * personalized sections must never survive sign-out or an account switch, and
 * a mounted hook must refetch when the signed-in user changes.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeSession {
  access_token: string;
  user: { id: string };
}

// Module-level auth event bus standing in for the Supabase client.
const auth = vi.hoisted(() => {
  const listeners = new Set<(event: string, session: FakeSession | null) => void>();
  const state: { session: FakeSession | null } = { session: null };
  return {
    listeners,
    state,
    getSession: vi.fn(async () => ({ data: { session: state.session }, error: null })),
    onAuthStateChange: vi.fn((callback: (event: string, session: FakeSession | null) => void) => {
      listeners.add(callback);
      return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
    }),
    emit(event: string, session: FakeSession | null) {
      state.session = session;
      for (const listener of [...listeners]) listener(event, session);
    },
  };
});

vi.mock('@/lib/supabase', () => ({ supabase: { auth } }));

const API_SECTIONS_A = [
  { id: 'recommended', title: 'Recommended for You', items: [{ id: 101, mediaType: 'movie', title: 'A title' }] },
];
const SECTIONS_A = [
  { id: 'recommended', title: 'Recommended for You', items: [{ tmdbId: 101, mediaType: 'movie', title: 'A title' }] },
];
const API_SECTIONS_B = [
  { id: 'recommended', title: 'Recommended for You', items: [{ id: 202, mediaType: 'tv', title: 'B title' }] },
];
const SECTIONS_B = [
  { id: 'recommended', title: 'Recommended for You', items: [{ tmdbId: 202, mediaType: 'tv', title: 'B title' }] },
];

function sessionFor(token: string, userId: string): FakeSession {
  return { access_token: token, user: { id: userId } };
}

/** Minimal Response stand-in - the service only reads ok/status/json(). */
function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

const fetchMock = vi.fn(
  async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> =>
    jsonResponse({ sections: API_SECTIONS_A }),
);

async function importForYouHook() {
  const { useForYouRecommendations } = await import('@/hooks/useRecommendations');
  return useForYouRecommendations;
}

describe('useForYouRecommendations auth-aware cache', () => {
  beforeEach(() => {
    // Fresh module instance per test so the module cache starts empty.
    vi.resetModules();
    auth.state.session = null;
    auth.getSession.mockClear();
    auth.onAuthStateChange.mockClear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(
      async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> =>
        jsonResponse({ sections: API_SECTIONS_A }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('drops the previous user’s cached sections when the account changes', async () => {
    const useForYouRecommendations = await importForYouHook();
    act(() => auth.emit('INITIAL_SESSION', sessionFor('token-a', 'user-a')));

    fetchMock.mockImplementation(async (_input, init) => {
      const authorization = new Headers(init?.headers).get('Authorization');
      return authorization === 'Bearer token-b'
        ? jsonResponse({ sections: API_SECTIONS_B })
        : jsonResponse({ sections: API_SECTIONS_A });
    });

    const { result, unmount } = renderHook(() => useForYouRecommendations());
    await waitFor(() => expect(result.current.sections).toEqual(SECTIONS_A));

    // Sign out: A's sections must disappear now, not after the 5 minute TTL.
    act(() => auth.emit('SIGNED_OUT', null));
    await waitFor(() => expect(result.current.sections).toEqual([]));
    await waitFor(() => expect(result.current.error).toMatch(/sign in/i));

    // Sign in as B: the hook refetches instead of keeping the stale 401 error.
    act(() => auth.emit('SIGNED_IN', sessionFor('token-b', 'user-b')));
    await waitFor(() => expect(result.current.sections).toEqual(SECTIONS_B));
    expect(result.current.error).toBeNull();

    // A fresh mount as B reads B's cache entry, never A's.
    unmount();
    const remount = renderHook(() => useForYouRecommendations());
    expect(remount.result.current.sections).toEqual(SECTIONS_B);
    // Only A's and B's requests hit the network; signing out made no request.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('discards a response that resolves after the user changed', async () => {
    const useForYouRecommendations = await importForYouHook();
    act(() => auth.emit('INITIAL_SESSION', sessionFor('token-a', 'user-a')));

    let resolveFirst: ((response: Response) => void) | undefined;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => { resolveFirst = resolve; }),
    );

    const { result } = renderHook(() => useForYouRecommendations());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // The account changes while A's request is still in flight.
    act(() => auth.emit('SIGNED_OUT', null));
    await waitFor(() => expect(result.current.error).toMatch(/sign in/i));

    // A's late response must not populate the hook or the cache.
    act(() => { resolveFirst?.(jsonResponse({ sections: API_SECTIONS_A })); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.sections).toEqual([]);

    // Signing in as B refetches and renders B's sections.
    fetchMock.mockImplementation(async () => jsonResponse({ sections: API_SECTIONS_B }));
    act(() => auth.emit('SIGNED_IN', sessionFor('token-b', 'user-b')));
    await waitFor(() => expect(result.current.sections).toEqual(SECTIONS_B));
  });

  it('shows cached sections instantly and revalidates once the cache has expired', async () => {
    const useForYouRecommendations = await importForYouHook();
    act(() => auth.emit('INITIAL_SESSION', sessionFor('token-a', 'user-a')));

    const first = renderHook(() => useForYouRecommendations());
    await waitFor(() => expect(first.result.current.sections).toEqual(SECTIONS_A));
    first.unmount();

    // Age the module cache entry past its five minute TTL.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);

    let resolveRevalidate: ((response: Response) => void) | undefined;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => { resolveRevalidate = resolve; }),
    );

    const second = renderHook(() => useForYouRecommendations());
    // The stale sections render immediately instead of a loading state...
    expect(second.result.current.sections).toEqual(SECTIONS_A);
    expect(second.result.current.loading).toBe(false);
    vi.useRealTimers();

    // ...while a background refetch replaces them when it resolves.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    act(() => { resolveRevalidate?.(jsonResponse({ sections: API_SECTIONS_B })); });
    await waitFor(() => expect(second.result.current.sections).toEqual(SECTIONS_B));
  });

  it('refresh() skips the client cache and asks the server to bypass its cache', async () => {
    const useForYouRecommendations = await importForYouHook();
    act(() => auth.emit('INITIAL_SESSION', sessionFor('token-a', 'user-a')));

    const { result } = renderHook(() => useForYouRecommendations());
    await waitFor(() => expect(result.current.sections).toEqual(SECTIONS_A));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('refresh=1');

    fetchMock.mockImplementationOnce(async () => jsonResponse({ sections: API_SECTIONS_B }));
    act(() => result.current.refresh());

    await waitFor(() => expect(result.current.sections).toEqual(SECTIONS_B));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('refresh=1');
  });
});
