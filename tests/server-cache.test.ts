import { describe, expect, it, vi } from 'vitest';
import { createTtlCache } from '../server/cache';

describe('createTtlCache', () => {
  it('expires entries after ttlMs using the injected clock', () => {
    let time = 1_000;
    const cache = createTtlCache({ ttlMs: 100, now: () => time });

    cache.set('key', { value: 1 });
    expect(cache.get('key')).toEqual({ value: 1 });

    time += 99;
    expect(cache.get('key')).toEqual({ value: 1 });

    time += 1;
    expect(cache.get('key')).toBeUndefined();
  });

  it('defaults to a 10 minute ttl', () => {
    let time = 0;
    const cache = createTtlCache({ now: () => time });
    cache.set('key', 'value');
    time = 10 * 60 * 1000 - 1;
    expect(cache.get('key')).toBe('value');
    time = 10 * 60 * 1000;
    expect(cache.get('key')).toBeUndefined();
  });

  it('evicts the oldest entry once maxEntries is exceeded', () => {
    const cache = createTtlCache({ maxEntries: 2 });
    cache.set('first', 1);
    cache.set('second', 2);
    cache.set('third', 3);

    expect(cache.get('first')).toBeUndefined();
    expect(cache.get('second')).toBe(2);
    expect(cache.get('third')).toBe(3);
  });

  it('treats a re-set key as the most recent entry', () => {
    const cache = createTtlCache({ maxEntries: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('a', 3);
    cache.set('c', 4);

    expect(cache.get('a')).toBe(3);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe(4);
  });

  it('runs fn once for two concurrent calls with the same key and shares the result', async () => {
    const cache = createTtlCache();
    let resolveGate: (value: string) => void = () => undefined;
    const gate = new Promise<string>((resolve) => {
      resolveGate = resolve;
    });
    let runs = 0;
    const fn = () => {
      runs += 1;
      return gate;
    };

    const first = cache.singleFlight('key', fn);
    const second = cache.singleFlight('key', fn);
    resolveGate('shared-result');

    await expect(Promise.all([first, second])).resolves.toEqual(['shared-result', 'shared-result']);
    expect(runs).toBe(1);
  });

  it('runs different keys separately', async () => {
    const cache = createTtlCache();
    const fn = vi.fn(async (value: string) => value);

    await expect(
      Promise.all([cache.singleFlight('a', () => fn('a')), cache.singleFlight('b', () => fn('b'))]),
    ).resolves.toEqual(['a', 'b']);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('allows a retry after a failed flight instead of caching the rejection', async () => {
    const cache = createTtlCache();
    let attempts = 0;
    const failing = () => {
      attempts += 1;
      return Promise.reject(new Error('upstream down'));
    };

    await expect(cache.singleFlight('key', failing)).rejects.toThrow('upstream down');
    await expect(cache.singleFlight('key', async () => 'recovered')).resolves.toBe('recovered');
    expect(attempts).toBe(1);
  });
});
