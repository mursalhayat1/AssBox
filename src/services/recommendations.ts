/**
 * Client for the AssBox recommendations API (`/api/recommendations`).
 *
 * `mode=for-you` is authenticated with the current Supabase session and
 * returns personalized sections; `mode=similar` is public and returns titles
 * related to one movie or TV show. Upstream providers are never called from
 * the browser - this module only talks to our own API.
 */

import { supabase } from '@/lib/supabase';

export interface RecommendationItem {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year?: number;
  posterPath?: string | null;
  overview?: string;
  voteAverage?: number;
}

export interface RecommendationSectionData {
  id: string;
  title: string;
  items: RecommendationItem[];
}

/** Typed failure for a recommendations request (HTTP status plus the API error code). */
export class RecommendationsError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'RecommendationsError';
    this.status = status;
    this.code = code;
  }
}

const API_PATH = '/api/recommendations';

/** Item shape returned by the API (server `TmdbCandidate` uses `id`, not `tmdbId`). */
interface ApiRecommendationItem {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year?: number;
  posterPath?: string | null;
  overview?: string;
  voteAverage?: number;
}

interface ForYouResponse {
  sections: Array<{ id: string; title: string; items: ApiRecommendationItem[] }>;
}

interface SimilarResponse {
  items: ApiRecommendationItem[];
}

interface ApiErrorBody {
  error?: string;
  message?: string;
}

/** Keeps only items the UI can safely render (valid id, media type and title). */
function toRecommendationItem(raw: ApiRecommendationItem): RecommendationItem | null {
  if (!raw || typeof raw.id !== 'number' || !Number.isFinite(raw.id)) return null;
  if (raw.mediaType !== 'movie' && raw.mediaType !== 'tv') return null;
  if (typeof raw.title !== 'string' || raw.title.trim() === '') return null;

  const item: RecommendationItem = {
    tmdbId: raw.id,
    mediaType: raw.mediaType,
    title: raw.title,
  };
  if (typeof raw.year === 'number') item.year = raw.year;
  if (raw.posterPath !== undefined) item.posterPath = raw.posterPath;
  if (typeof raw.overview === 'string') item.overview = raw.overview;
  if (typeof raw.voteAverage === 'number') item.voteAverage = raw.voteAverage;
  return item;
}

function requestError(status: number, code?: string): RecommendationsError {
  if (status === 401) {
    return new RecommendationsError('Sign in to get personal recommendations.', status, code);
  }
  if (status === 429) {
    return new RecommendationsError('Too many requests. Please try again in a minute.', status, code);
  }
  if (status >= 500) {
    return new RecommendationsError('Recommendations are unavailable right now.', status, code);
  }
  const detail = code ? ` (${code})` : '';
  return new RecommendationsError(`Recommendations request failed${detail}.`, status, code);
}

/** Reads the current Supabase session token; throws a 401-style error when signed out. */
async function getAccessToken(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) {
    throw new RecommendationsError('Sign in to get personal recommendations.', 401);
  }
  return token;
}

async function requestRecommendations<T>(query: URLSearchParams, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_PATH}?${query.toString()}`, init);
  } catch {
    throw new RecommendationsError('Could not reach the recommendations service.', 0);
  }

  let body: (T & ApiErrorBody) | null = null;
  try {
    body = (await response.json()) as T & ApiErrorBody;
  } catch {
    body = null;
  }

  if (!response.ok) throw requestError(response.status, body?.error);
  if (!body) {
    throw new RecommendationsError('The recommendations service returned an invalid response.', response.status);
  }
  return body;
}

export interface FetchForYouOptions {
  /** Explicit refresh: ask the API to bypass its server-side section cache. */
  refresh?: boolean;
}

export async function fetchForYouRecommendations(
  options: FetchForYouOptions = {},
): Promise<RecommendationSectionData[]> {
  const token = await getAccessToken();
  const query = new URLSearchParams({ mode: 'for-you' });
  if (options.refresh) query.set('refresh', '1');
  const body = await requestRecommendations<ForYouResponse>(
    query,
    // Personalized data must never be served from a browser/shared cache.
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
  );

  if (!Array.isArray(body.sections)) {
    throw new RecommendationsError('The recommendations service returned an invalid response.', 200);
  }
  return body.sections.map((section) => ({
    id: section.id,
    title: section.title,
    items: Array.isArray(section.items)
      ? section.items
          .map(toRecommendationItem)
          .filter((item): item is RecommendationItem => item !== null)
      : [],
  }));
}

export async function fetchSimilarRecommendations(
  tmdbId: number,
  mediaType: 'movie' | 'tv',
): Promise<RecommendationItem[]> {
  const query = new URLSearchParams({
    mode: 'similar',
    tmdbId: String(tmdbId),
    mediaType,
  });
  const body = await requestRecommendations<SimilarResponse>(query);

  if (!Array.isArray(body.items)) {
    throw new RecommendationsError('The recommendations service returned an invalid response.', 200);
  }
  return body.items
    .map(toRecommendationItem)
    .filter((item): item is RecommendationItem => item !== null);
}
