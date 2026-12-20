import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('incognito store initialisation', () => {
  beforeEach(() => { vi.resetModules(); sessionStorage.clear(); });

  it('defaults to off', async () => {
    const { isIncognito } = await import('@/lib/incognito');
    expect(isIncognito()).toBe(false);
  });

  it('restores the on state from sessionStorage', async () => {
    sessionStorage.setItem('assbox_incognito', '1');
    const { isIncognito } = await import('@/lib/incognito');
    expect(isIncognito()).toBe(true);
  });
});
