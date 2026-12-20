import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isIncognito, setIncognitoEnabled, subscribeIncognito } from '@/lib/incognito';

beforeEach(() => { setIncognitoEnabled(false); sessionStorage.clear(); });

describe('incognito store', () => {
  it('toggles and persists to sessionStorage', () => {
    setIncognitoEnabled(true);
    expect(isIncognito()).toBe(true);
    expect(sessionStorage.getItem('assbox_incognito')).toBe('1');
    setIncognitoEnabled(false);
    expect(isIncognito()).toBe(false);
    expect(sessionStorage.getItem('assbox_incognito')).toBeNull();
  });

  it('notifies subscribers only on change and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeIncognito(listener);
    setIncognitoEnabled(true);
    setIncognitoEnabled(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setIncognitoEnabled(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
