import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../server/rate-limit';

describe('createRateLimiter', () => {
  it('allows 30 calls in a window and denies the 31st with a positive retry delay', () => {
    let time = 1_000;
    const limit = createRateLimiter({ windowMs: 60_000, max: 30, now: () => time });

    for (let call = 0; call < 30; call += 1) {
      expect(limit('203.0.113.7')).toEqual({ allowed: true, retryAfterMs: 0 });
    }

    const denied = limit('203.0.113.7');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(60_000);
  });

  it('allows the key again once the window has fully passed', () => {
    let time = 0;
    const limit = createRateLimiter({ windowMs: 60_000, max: 30, now: () => time });

    for (let call = 0; call < 30; call += 1) limit('key');
    expect(limit('key').allowed).toBe(false);

    time += 59_999;
    expect(limit('key').allowed).toBe(false);

    time += 1;
    expect(limit('key').allowed).toBe(true);
  });

  it('keeps different keys independent', () => {
    const limit = createRateLimiter({ windowMs: 60_000, max: 2, now: () => 0 });

    expect(limit('a').allowed).toBe(true);
    expect(limit('a').allowed).toBe(true);
    expect(limit('a').allowed).toBe(false);

    expect(limit('b').allowed).toBe(true);
    expect(limit('b').allowed).toBe(true);
    expect(limit('b').allowed).toBe(false);
  });

  it('slides the window so the oldest call expires before newer ones', () => {
    let time = 0;
    const limit = createRateLimiter({ windowMs: 1_000, max: 2, now: () => time });

    expect(limit('key').allowed).toBe(true); // t=0
    time = 600;
    expect(limit('key').allowed).toBe(true); // t=600
    const denied = limit('key');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(400); // the t=0 call expires at t=1000

    time = 1_000;
    expect(limit('key').allowed).toBe(true);
  });
});
