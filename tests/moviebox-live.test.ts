/**
 * Live integration test against the real MovieBox upstream and TMDB.
 *
 * Skipped by default: set MOVIEBOX_LIVE=1 to run it. It performs real network
 * calls (anonymous guest bootstrap, search, recommend, TMDB resolution) and
 * never logs guest tokens or cookies - failures only surface HTTP status codes
 * or upstream-provided text through the client's error messages.
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createMovieboxClient, type MovieboxItem } from '../server/moviebox';
import { createRecommendationService } from '../server/recommendations';
import { getTmdbTitle, searchTmdb } from '../server/tmdb';

const LIVE = process.env.MOVIEBOX_LIVE === '1';
const TEST_TIMEOUT_MS = 120_000;

/**
 * TMDB needs a server-side API key. Locally it lives in .env (same approach as
 * server/dev.ts); in CI it is expected in the process environment.
 */
function loadLocalEnv(): void {
  if (process.env.TMDB_API_KEY) return;
  if (!existsSync('.env')) return;
  try {
    process.loadEnvFile('.env');
  } catch {
    // Leave it unset; the TMDB call reports a missing key itself.
  }
}

function isMediaItem(item: MovieboxItem): boolean {
  return item.subjectType === 1 || item.subjectType === 2;
}

describe.skipIf(!LIVE)('MovieBox live integration', () => {
  it(
    'boots a real guest session, searches a known title and recommends from it',
    async () => {
      const client = createMovieboxClient();

      const results = await client.search('Inception');
      expect(results.length).toBeGreaterThan(0);

      const seed = results.find(isMediaItem);
      if (!seed) throw new Error('MovieBox search returned no movie/TV item for "Inception"');

      const items = await client.recommend(seed.subjectId);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.subjectId).toBeTruthy();
        expect(item.title).toBeTruthy();
      }
      expect(items.some(isMediaItem)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'similar() resolves at least one TMDB candidate for a well-known movie',
    async () => {
      loadLocalEnv();
      const moviebox = createMovieboxClient();
      const service = createRecommendationService({
        moviebox,
        tmdb: { searchTmdb, getTmdbTitle },
      });

      // Inception (2010) - a movie that exists both upstream and on TMDB.
      const items = await service.similar(27205, 'movie');

      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.id).toBeGreaterThan(0);
        expect(item.title).toBeTruthy();
      }
      // The seed itself is excluded by media type + id, not id alone.
      expect(items.find((item) => item.mediaType === 'movie' && item.id === 27205)).toBeUndefined();
    },
    TEST_TIMEOUT_MS,
  );
});
