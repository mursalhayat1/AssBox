/**
 * Trakt API client for AssBox recommendations.
 *
 * Trakt decides what is recommended; this module only talks to Trakt's public
 * application endpoints (client-id header, no OAuth): a TMDB id is resolved to
 * a Trakt id, then that title's related titles are fetched. The OAuth-only
 * /recommendations endpoints are deliberately not used. The client id is read
 * from TRAKT_CLIENT_ID at request time and must never appear in errors.
 */

import type { TmdbMediaType } from './tmdb.js';

export type TraktMediaType = 'movie' | 'show';

export interface TraktIds {
  trakt: number;
  tmdb?: number;
  imdb?: string;
}

/** One related title: Trakt's own ids plus the display fields it returns by default. */
export interface TraktTitleItem {
  ids: TraktIds;
  title: string;
  year?: number;
}

export type TraktErrorCode = 'not_configured' | 'timeout' | 'network' | 'http' | 'invalid_response';

/** Typed Trakt failure; messages only ever carry status codes, never the client id. */
export class TraktError extends Error {
  readonly code: TraktErrorCode;
  readonly status?: number;

  constructor(code: TraktErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'TraktError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export interface TraktRequestOptions {
  clientId?: string;
  fetchImpl?: typeof fetch;
  /** Request timeout; defaults to 8s. Overridable so tests need not wait 8s. */
  timeoutMs?: number;
}

const TRAKT_BASE_URL = 'https://api.trakt.tv';
const TRAKT_API_VERSION = '2';
/** Every upstream request is bounded so a hung socket cannot hold the function. */
const UPSTREAM_TIMEOUT_MS = 8000;
// Trakt asks API clients to identify themselves; a browser UA matches the app.
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function resolveClientId(clientId: string | undefined): string {
  const resolved = clientId ?? process.env.TRAKT_CLIENT_ID;
  if (!resolved || !resolved.trim()) throw new TraktError('not_configured', 'Trakt client id is not configured.');
  return resolved.trim();
}

function requestHeaders(clientId: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
    'trakt-api-key': clientId,
    'trakt-api-version': TRAKT_API_VERSION,
  };
}

/** fetch rejects with the timeout signal's reason, so match on its name structurally. */
function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

async function requestJson(url: string, options: TraktRequestOptions): Promise<unknown> {
  const clientId = resolveClientId(options.clientId);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: requestHeaders(clientId),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (isTimeoutError(error)) throw new TraktError('timeout', 'Trakt request timed out.');
    throw new TraktError('network', 'Trakt request failed.');
  }

  if (!response.ok) {
    throw new TraktError('http', `Trakt request failed with status ${response.status}.`, response.status);
  }

  try {
    return await response.json();
  } catch {
    throw new TraktError('invalid_response', 'Trakt returned a response that is not valid JSON.');
  }
}

function readNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readIds(raw: unknown): TraktIds | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const trakt = readNumber(record.trakt);
  if (trakt === undefined) return null;

  const ids: TraktIds = { trakt };
  const tmdb = readNumber(record.tmdb);
  if (tmdb !== undefined) ids.tmdb = tmdb;
  const imdb = readString(record.imdb);
  if (imdb) ids.imdb = imdb;
  return ids;
}

function toTitleItem(raw: unknown): TraktTitleItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const ids = readIds(record.ids);
  if (!ids) return null;

  const item: TraktTitleItem = { ids, title: readString(record.title) ?? '' };
  const year = readNumber(record.year);
  if (year !== undefined) item.year = Math.trunc(year);
  return item;
}

function traktType(mediaType: TmdbMediaType): TraktMediaType {
  return mediaType === 'tv' ? 'show' : 'movie';
}

/**
 * Resolves a TMDB id to its Trakt id, or null when Trakt has no matching
 * movie/show. Only a search result whose type matches the wanted media type
 * counts, so a same-id result of the other type is never substituted.
 */
export async function findTraktId(
  tmdbId: number,
  mediaType: TmdbMediaType,
  options: TraktRequestOptions = {},
): Promise<number | null> {
  const type = traktType(mediaType);
  const url = new URL(`${TRAKT_BASE_URL}/search/tmdb/${encodeURIComponent(String(tmdbId))}`);
  url.searchParams.set('type', type);

  const payload = await requestJson(url.toString(), options);
  if (!Array.isArray(payload)) return null;
  for (const raw of payload) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    if (record.type !== type) continue;
    const subject = record[type];
    if (!subject || typeof subject !== 'object') continue;
    const ids = readIds((subject as Record<string, unknown>).ids);
    if (ids) return ids.trakt;
  }
  return null;
}

/**
 * Fetches titles related to one Trakt movie/show. `mediaType` selects the
 * /movies or /shows endpoint, so every returned item shares that media type.
 */
export async function relatedTitles(
  traktId: number,
  mediaType: TmdbMediaType,
  limit: number,
  options: TraktRequestOptions = {},
): Promise<TraktTitleItem[]> {
  const kind = mediaType === 'tv' ? 'shows' : 'movies';
  const url = new URL(`${TRAKT_BASE_URL}/${kind}/${encodeURIComponent(String(traktId))}/related`);
  // Trakt defaults to 10 when limit is absent; clamp junk to that default.
  url.searchParams.set('limit', String(Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 10));

  const payload = await requestJson(url.toString(), options);
  if (!Array.isArray(payload)) return [];

  const items: TraktTitleItem[] = [];
  for (const raw of payload) {
    const item = toTitleItem(raw);
    if (item) items.push(item);
  }
  return items;
}
