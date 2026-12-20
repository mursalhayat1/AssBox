import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: vi.fn(async () => ({ data: { session: null } })) },
    from: vi.fn(),
  },
}));

vi.mock('@/lib/libraryApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/libraryApi')>();
  return {
    ...actual,
    fetchLibrary: vi.fn(async () => [{ id: 'item-1', status: 'Watching' } as never]),
    updateLibraryStatus: vi.fn(async () => {}),
  };
});

import { toast } from 'sonner';
import { updateLibraryStatus } from '@/lib/libraryApi';
import { setIncognitoEnabled } from '@/lib/incognito';
import { useLibrary } from '@/hooks/useLibrary';

beforeEach(() => {
  setIncognitoEnabled(false);
  vi.mocked(updateLibraryStatus).mockClear();
  vi.mocked(toast.info).mockClear();
});

describe('useLibrary.changeStatus while incognito', () => {
  it('does not write or update the local item, and explains why', async () => {
    setIncognitoEnabled(true);
    const { result } = renderHook(() => useLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.changeStatus('item-1', 'Completed'); });

    expect(updateLibraryStatus).not.toHaveBeenCalled();
    expect(result.current.items[0].status).toBe('Watching');
    expect(toast.info).toHaveBeenCalledWith('Incognito is on - nothing was saved');
  });

  it('updates normally when incognito is off', async () => {
    const { result } = renderHook(() => useLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.changeStatus('item-1', 'Completed'); });

    expect(updateLibraryStatus).toHaveBeenCalledWith('item-1', 'Completed');
    expect(result.current.items[0].status).toBe('Completed');
  });
});
