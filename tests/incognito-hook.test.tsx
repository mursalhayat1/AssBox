import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setIncognitoEnabled } from '@/lib/incognito';
import { useIncognito } from '@/hooks/useIncognito';

beforeEach(() => setIncognitoEnabled(false));

describe('useIncognito', () => {
  it('exposes and toggles the enabled state', () => {
    const { result } = renderHook(() => useIncognito());
    expect(result.current.enabled).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.enabled).toBe(true);
    act(() => result.current.setEnabled(false));
    expect(result.current.enabled).toBe(false);
  });
});
