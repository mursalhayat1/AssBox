import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AuthenticationError,
  authenticateFirstPartyRequest,
  createUserScopedSupabase,
  type FirstPartyUser,
} from '../server/auth.js';
import { createTtlCache } from '../server/cache.js';
import { loadConfig } from '../server/config.js';
import { createRateLimiter } from '../server/rate-limit.js';
import { createRecommendationService, type RecommendationSection } from '../server/recommendations.js';
import { WatchboxRepository } from '../server/repository.js';
import { sendJson } from '../server/response.js';
import { getTmdbDetails, getTmdbTitle, searchTmdb } from '../server/tmdb.js';
import { findTraktId, relatedTitles } from '../server/trakt.js';

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

const SIMILAR_WINDOW_MS = 60_000;
const SIMILAR_MAX_REQUESTS = 30;
const SIMILAR_CACHE_CONTROL = 'public, s-maxage=600, stale-while-revalidate=60';
/**
 * Assembled For You sections are expensive (Trakt + TMDB per favorite), so
 * they are cached per signed-in user for a short window. The key always
 * includes the verified user id - sections are never shared across users -
 * and the cache is bounded. `?refresh=1` (the Retry button) bypasses it.
 */
const FOR_YOU_CACHE_TTL_MS = 5 * 60 * 1000;
const FOR_YOU_CACHE_MAX_ENTRIES = 200;

const config = loadConfig();
const service = createRecommendationService({
  trakt: { findTraktId, relatedTitles },
  tmdb: { searchTmdb, getTmdbTitle, getTmdbDetails },
  cache: createTtlCache(),
});
const forYouCache = createTtlCache({ ttlMs: FOR_YOU_CACHE_TTL_MS, maxEntries: FOR_YOU_CACHE_MAX_ENTRIES });
const similarLimiter = createRateLimiter({ windowMs: SIMILAR_WINDOW_MS, max: SIMILAR_MAX_REQUESTS });

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Vercel sets `x-forwarded-for`; the socket address covers local development. */
function clientAddress(req: VercelRequest): string {
  const forwarded = headerValue(req.headers['x-forwarded-for'])?.split(',')[0]?.trim();
  return forwarded || req.socket?.remoteAddress || 'unknown';
}

function parseTmdbId(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function retryAfterSeconds(retryAfterMs: number): string {
  return String(Math.max(1, Math.ceil(retryAfterMs / 1000)));
}

async function handleForYou(req: VercelRequest, res: ServerResponse, url: URL): Promise<void> {
  let user: FirstPartyUser;
  try {
    user = await authenticateFirstPartyRequest(req, config);
  } catch (error) {
    if (!(error instanceof AuthenticationError)) console.warn('[assbox-recommendations] session verification failed');
    sendJson(res, 401, { error: 'Unauthorized', message: 'A valid AssBox session is required.' });
    return;
  }

  const cacheKey = `for-you:${user.userId}`;
  // An explicit refresh (Retry) bypasses the section cache entirely.
  const refresh = url.searchParams.get('refresh') === '1';
  if (!refresh) {
    const cached = forYouCache.get<RecommendationSection[]>(cacheKey);
    if (cached !== undefined) {
      sendJson(res, 200, { sections: cached }, { 'Cache-Control': 'no-store' });
      return;
    }
  }

  let signals;
  try {
    const supabase = createUserScopedSupabase(config, user.accessToken);
    signals = await new WatchboxRepository(supabase).getRecommendationSignals(user.userId);
  } catch {
    sendJson(res, 500, { error: 'internal_error' });
    return;
  }

  try {
    // Single-flight collapses concurrent cold requests for the same user; a
    // rejected flight is never cached, so errors always refetch next time.
    const sections = refresh
      ? await service.forYou(signals)
      : await forYouCache.singleFlight(cacheKey, async () => {
          // A parallel request may have filled the cache after our read.
          const existing = forYouCache.get<RecommendationSection[]>(cacheKey);
          if (existing !== undefined) return existing;
          const assembled = await service.forYou(signals);
          forYouCache.set(cacheKey, assembled);
          return assembled;
        });
    // A successful refresh replaces the stale entry it bypassed.
    if (refresh) forYouCache.set(cacheKey, sections);
    sendJson(res, 200, { sections }, { 'Cache-Control': 'no-store' });
  } catch {
    // Upstream details (status text, tokens, cookies) never reach the client.
    sendJson(res, 502, { error: 'upstream_unavailable' });
  }
}

async function handleSimilar(req: VercelRequest, res: ServerResponse, url: URL): Promise<void> {
  const tmdbId = parseTmdbId(url.searchParams.get('tmdbId'));
  const mediaType = url.searchParams.get('mediaType');
  if (tmdbId === null || (mediaType !== 'movie' && mediaType !== 'tv')) {
    sendJson(res, 400, { error: 'mode=similar requires tmdbId=<number> and mediaType=movie|tv.' });
    return;
  }

  const limit = similarLimiter(clientAddress(req));
  if (!limit.allowed) {
    sendJson(res, 429, { error: 'rate_limited' }, { 'Retry-After': retryAfterSeconds(limit.retryAfterMs) });
    return;
  }

  try {
    const items = await service.similar(tmdbId, mediaType);
    sendJson(res, 200, { items }, { 'Cache-Control': SIMILAR_CACHE_CONTROL });
  } catch {
    sendJson(res, 502, { error: 'upstream_unavailable' });
  }
}

export default async function handler(req: VercelRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const url = new URL(req.url ?? '/', 'http://localhost');
  const mode = url.searchParams.get('mode');
  if (mode === 'for-you') {
    await handleForYou(req, res, url);
    return;
  }
  if (mode === 'similar') {
    await handleSimilar(req, res, url);
    return;
  }

  sendJson(res, 400, { error: 'mode must be for-you or similar.' });
}
