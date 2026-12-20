/**
 * Live integration test against the real Trakt API.
 *
 * Skipped by default: set TRAKT_LIVE=1 to run it.
 *
 *   TRAKT_LIVE=1 pnpm exec vitest run tests/trakt-live.test.ts
 *   PowerShell: $env:TRAKT_LIVE=1; pnpm exec vitest run tests/trakt-live.test.ts
 *
 * It performs real network calls (TMDB id -> Trakt id, related titles) and
 * never logs the Trakt client id - failures only surface HTTP status codes
 * through the client's typed error messages.
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findTraktId, relatedTitles } from '../server/trakt';

const LIVE = process.env.TRAKT_LIVE === '1';
const TEST_TIMEOUT_MS = 120_000;

/**
 * Trakt needs a client id. Locally it lives in .env (same approach as
 * server/dev.ts); in CI it is expected in the process environment.
 */
function loadLocalEnv(): void {
  if (process.env.TRAKT_CLIENT_ID) return;
  if (!existsSync('.env')) return;
  try {
    process.loadEnvFile('.env');
  } catch {
    // Leave it unset; the Trakt call reports a missing client id itself.
  }
}

describe.skipIf(!LIVE)('Trakt live integration', () => {
  it(
    'resolves Inception (TMDB 27205) to a Trakt id and returns related titles',
    async () => {
      loadLocalEnv();

      const traktId = await findTraktId(27205, 'movie');
      expect(traktId).not.toBeNull();
      if (traktId === null) throw new Error('Trakt did not resolve TMDB 27205');

      const items = await relatedTitles(traktId, 'movie', 10);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.ids.trakt).toBeGreaterThan(0);
        expect(item.title).toBeTruthy();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
