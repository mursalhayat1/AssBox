/**
 * TMDB display-resolution helpers for the recommendations feature.
 *
 * The recommendation source (Trakt) decides what to recommend; TMDB only
 * resolves an item to display metadata (title, year, poster, overview, rating)
 * and a detail route. The API key stays server-side and is never included in
 * errors or responses.
 */

export type TmdbMediaType = 'movie' | 'tv';

export interface TmdbCandidate {
  id: number;
  mediaType: TmdbMediaType;
  title: string;
  year?: number;
  posterPath?: string | null;
  overview?: string;
  voteAverage?: number;
}

export interface TmdbDisplayTitle {
  title: string;
  year?: number;
}

interface TmdbRequestOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
/** Every TMDB request is bounded so a hung socket cannot hold the function. */
const TMDB_TIMEOUT_MS = 8000;

/** An 8s timeout, composed with the caller's signal when one was provided. */
function requestSignal(caller?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TMDB_TIMEOUT_MS);
  return caller ? AbortSignal.any([caller, timeout]) : timeout;
}

/**
 * Repairs UTF-8 text that upstream data decoded as Latin-1 (for example
 * "AmÃ©lie" -> "Amélie"). Only applied when every code unit fits in a byte and
 * the sequence is valid UTF-8, so genuine Latin-1 text is left untouched.
 */
function repairMojibake(value: string): string {
  if (!/[\u0080-\u00ff]/.test(value)) return value;
  for (const char of value) {
    if (char.charCodeAt(0) > 0xff) return value;
  }
  try {
    const bytes = Uint8Array.from(value, (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return value;
  }
}

/**
 * Folds a title to a comparable form: accents and punctuation removed,
 * lowercase, `&` read as "and", a leading "the" dropped.
 */
export function normalizeTitle(title: string): string {
  return repairMojibake(title)
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

/**
 * Picks the single TMDB candidate that matches the wanted media type and
 * normalized title, preferring an exact year and then a year within one.
 * Anything ambiguous yields null rather than the wrong title.
 */
export function pickUnambiguousMatch(
  candidates: TmdbCandidate[],
  want: { title: string; year?: number; mediaType: TmdbMediaType },
): TmdbCandidate | null {
  const wanted = normalizeTitle(want.title);
  const pool = candidates.filter(
    (candidate) => candidate.mediaType === want.mediaType && normalizeTitle(candidate.title) === wanted,
  );
  if (pool.length === 0) return null;

  const year = want.year;
  if (pool.length === 1) {
    const only = pool[0];
    if (year === undefined || only.year === undefined) return only;
    return Math.abs(only.year - year) <= 1 ? only : null;
  }
  if (year === undefined) return null;

  const exact = pool.filter((candidate) => candidate.year === year);
  if (exact.length > 0) return exact.length === 1 ? exact[0] : null;

  const near = pool.filter(
    (candidate) => candidate.year !== undefined && Math.abs(candidate.year - year) <= 1,
  );
  return near.length === 1 ? near[0] : null;
}

function resolveApiKey(apiKey: string | undefined): string {
  const resolved = apiKey ?? process.env.TMDB_API_KEY ?? process.env.VITE_TMDB_API_KEY;
  if (!resolved || !resolved.trim()) throw new Error('TMDB API key is not configured.');
  return resolved.trim();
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

function readYear(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^\s*(\d{4})/.exec(value);
  if (!match) return undefined;
  const year = Number(match[1]);
  return year >= 1880 && year <= 2200 ? year : undefined;
}

function toCandidate(raw: unknown, knownMediaType?: TmdbMediaType): TmdbCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const mediaType = knownMediaType ?? record.media_type;
  if (mediaType !== 'movie' && mediaType !== 'tv') return null;

  const id = readNumber(record.id);
  if (id === undefined) return null;

  const title =
    readString(mediaType === 'movie' ? record.title : record.name) ??
    readString(mediaType === 'movie' ? record.original_title : record.original_name);
  if (!title) return null;

  const candidate: TmdbCandidate = {
    id,
    mediaType,
    title,
    posterPath: readString(record.poster_path) ?? null,
    overview: readString(record.overview) ?? '',
  };

  const year = readYear(mediaType === 'movie' ? record.release_date : record.first_air_date);
  if (year !== undefined) candidate.year = year;

  const voteAverage = readNumber(record.vote_average);
  if (voteAverage !== undefined) candidate.voteAverage = voteAverage;

  return candidate;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error('TMDB returned a response that is not valid JSON');
  }
}

/** Searches TMDB for movies and TV shows, dropping people and other result types. */
export async function searchTmdb(query: string, opts: TmdbRequestOptions = {}): Promise<TmdbCandidate[]> {
  const apiKey = resolveApiKey(opts.apiKey);
  const fetchImpl = opts.fetchImpl ?? fetch;

  const url = new URL(`${TMDB_BASE_URL}/search/multi`);
  url.searchParams.set('query', query);
  url.searchParams.set('api_key', apiKey);

  const response = await fetchImpl(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: requestSignal(opts.signal),
  });
  if (!response.ok) throw new Error(`TMDB request failed with status ${response.status}`);

  const payload = await readJson(response);
  if (!payload || typeof payload !== 'object') return [];
  const results = (payload as Record<string, unknown>).results;
  if (!Array.isArray(results)) return [];

  const candidates: TmdbCandidate[] = [];
  for (const raw of results) {
    const candidate = toCandidate(raw);
    if (candidate) candidates.push(candidate);
  }
  return candidates;
}

/** Resolves a TMDB id to its display title and year, or null when it no longer exists. */
export async function getTmdbTitle(
  tmdbId: number,
  mediaType: TmdbMediaType,
  opts: TmdbRequestOptions = {},
): Promise<TmdbDisplayTitle | null> {
  const apiKey = resolveApiKey(opts.apiKey);
  const fetchImpl = opts.fetchImpl ?? fetch;

  const url = new URL(`${TMDB_BASE_URL}/${mediaType}/${tmdbId}`);
  url.searchParams.set('api_key', apiKey);

  const response = await fetchImpl(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: requestSignal(opts.signal),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`TMDB request failed with status ${response.status}`);

  const payload = await readJson(response);
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;

  const title = readString(mediaType === 'movie' ? record.title : record.name);
  if (!title) return null;

  const year = readYear(mediaType === 'movie' ? record.release_date : record.first_air_date);
  return year === undefined ? { title } : { title, year };
}

/**
 * Resolves a TMDB id to the full display candidate (title, year, poster,
 * overview, rating) that search results also carry, or null when it no longer
 * exists. The media type is known by the caller, so no search is involved.
 */
export async function getTmdbDetails(
  tmdbId: number,
  mediaType: TmdbMediaType,
  opts: TmdbRequestOptions = {},
): Promise<TmdbCandidate | null> {
  const apiKey = resolveApiKey(opts.apiKey);
  const fetchImpl = opts.fetchImpl ?? fetch;

  const url = new URL(`${TMDB_BASE_URL}/${mediaType}/${tmdbId}`);
  url.searchParams.set('api_key', apiKey);

  const response = await fetchImpl(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: requestSignal(opts.signal),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`TMDB request failed with status ${response.status}`);

  const payload = await readJson(response);
  return toCandidate(payload, mediaType);
}
