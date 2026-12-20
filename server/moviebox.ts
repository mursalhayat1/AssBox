/**
 * Guest-session client for the unofficial MovieBox H5 API.
 *
 * Upstream details were verified live in Task 1 (see
 * docs/superpowers/notes/moviebox-upstream-verification.md): an anonymous
 * guest session is bootstrapped with search-suggest (x-user token + token
 * cookie), then get-latest-app-pkgs (account cookie). Search and Recommend
 * then carry the cookies and `Authorization: Bearer <token>`.
 *
 * Guest tokens and cookie values must never end up in logs, errors or
 * responses - error messages here only ever contain HTTP status codes or
 * upstream-provided text.
 */

export interface MovieboxItem {
  subjectId: string;
  title: string;
  subjectType: number;
  year?: number;
  poster?: string;
  score?: number;
}

export interface MovieboxClientOptions {
  webHost?: string;
  apiHost?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sessionTtlMs?: number;
}

export interface MovieboxClient {
  search(query: string, opts?: { subjectType?: number; page?: number; perPage?: number }): Promise<MovieboxItem[]>;
  recommend(subjectId: string, opts?: { page?: number; perPage?: number }): Promise<MovieboxItem[]>;
}

interface GuestSession {
  cookies: Map<string, string>;
  token: string;
  expiresAt: number;
}

const DEFAULT_WEB_HOST = 'h5.aoneroom.com';
const DEFAULT_API_HOST = 'h5-api.aoneroom.com';
const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;
const DEFAULT_PAGE = 1;
const DEFAULT_PER_PAGE = 24;
/** Every upstream request is bounded so a hung socket cannot hold the function. */
const UPSTREAM_TIMEOUT_MS = 8000;

// Verbatim from the verified upstream request headers (Host is managed by fetch).
const BASE_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36(KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 Firefox/137.0',
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.5',
  'X-Client-Info': '{"timezone":"Africa/Nairobi"}',
  'Content-Type': 'application/json',
};

function normalizeHost(host: string): string {
  return host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

/**
 * Reads every Set-Cookie header. `getSetCookie` is the modern API; the
 * combined-header fallback keeps older runtimes working.
 */
function setCookieHeaders(headers: Headers): string[] {
  const candidate = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof candidate.getSetCookie === 'function') return candidate.getSetCookie();
  const combined = headers.get('set-cookie');
  return combined ? combined.split(/,(?=\s*[^;,=\s]+=)/) : [];
}

function collectCookies(headers: Headers, jar: Map<string, string>): void {
  for (const raw of setCookieHeaders(headers)) {
    const pair = raw.split(';', 1)[0] ?? '';
    const separator = pair.indexOf('=');
    if (separator <= 0) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (name) jar.set(name, value);
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function readGuestToken(response: Response): string | null {
  const raw = response.headers.get('x-user');
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const token = (parsed as Record<string, unknown>).token;
      if (typeof token === 'string' && token.trim()) return token.trim();
    }
  } catch {
    // A malformed x-user header is an upstream problem; its contents are never reported.
  }
  return null;
}

function readYear(value: unknown): number | undefined {
  if (typeof value === 'number') return plausibleYear(value);
  if (typeof value === 'string') {
    const match = /^\s*(\d{4})/.exec(value);
    return match ? plausibleYear(Number(match[1])) : undefined;
  }
  if (value && typeof value === 'object') {
    return readYear((value as Record<string, unknown>).year);
  }
  return undefined;
}

function plausibleYear(value: number): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  const year = Math.trunc(value);
  return year >= 1880 && year <= 2200 ? year : undefined;
}

function readUrl(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object') {
    const url = (value as Record<string, unknown>).url;
    if (typeof url === 'string' && url.trim()) return url.trim();
  }
  return undefined;
}

function readPoster(item: Record<string, unknown>): string | undefined {
  return readUrl(item.cover) ?? readUrl(item.poster) ?? readUrl(item.image) ?? readUrl(item.posterUrl);
}

function readScore(item: Record<string, unknown>): number | undefined {
  for (const candidate of [item.score, item.imdbRatingValue]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
    if (typeof candidate === 'string' && candidate.trim()) {
      const parsed = Number(candidate);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function readSubjectType(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function readSubjectId(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function toItem(raw: unknown): MovieboxItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const subjectId = readSubjectId(record.subjectId);
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  if (!subjectId || !title) return null;

  const item: MovieboxItem = { subjectId, title, subjectType: readSubjectType(record.subjectType) };
  const year = readYear(record.releaseDate);
  if (year !== undefined) item.year = year;
  const poster = readPoster(record);
  if (poster) item.poster = poster;
  const score = readScore(record);
  if (score !== undefined) item.score = score;
  return item;
}

/** `data.items` is the verified item path for both Search and Recommend. */
function toItems(data: unknown): MovieboxItem[] {
  if (!data || typeof data !== 'object') return [];
  const items = (data as Record<string, unknown>).items;
  if (!Array.isArray(items)) return [];
  const mapped: MovieboxItem[] = [];
  for (const raw of items) {
    const item = toItem(raw);
    if (item) mapped.push(item);
  }
  return mapped;
}

function unwrapEnvelope(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('MovieBox returned an unexpected payload');
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.code === 'number' && record.code !== 0) {
    const message = typeof record.message === 'string' && record.message.trim() ? record.message.trim() : 'unknown error';
    throw new Error(`MovieBox API error ${record.code}: ${message}`);
  }
  return record.data;
}

export function createMovieboxClient(options: MovieboxClientOptions = {}): MovieboxClient {
  const webHost = normalizeHost(options.webHost ?? process.env.MOVIEBOX_WEB_HOST ?? DEFAULT_WEB_HOST);
  const apiHost = normalizeHost(options.apiHost ?? process.env.MOVIEBOX_API_HOST ?? DEFAULT_API_HOST);
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const webBase = `https://${webHost}`;
  const apiBase = `https://${apiHost}`;

  let session: GuestSession | null = null;
  let bootstrapInFlight: Promise<GuestSession> | null = null;

  async function send(
    url: string,
    init: RequestInit,
    cookies?: Map<string, string>,
    token?: string,
  ): Promise<Response> {
    const headers = new Headers(BASE_HEADERS);
    headers.set('Referer', `${webBase}/`);
    if (cookies) {
      const cookie = cookieHeader(cookies);
      if (cookie) headers.set('Cookie', cookie);
    }
    if (token) headers.set('Authorization', `Bearer ${token}`);
    new Headers(init.headers).forEach((value, name) => headers.set(name, value));
    const timeout = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return fetchImpl(url, { ...init, headers, signal });
  }

  async function drain(response: Response): Promise<void> {
    try {
      await response.arrayBuffer();
    } catch {
      // The body is no longer needed; a failed read must not mask the real error.
    }
  }

  async function bootstrap(): Promise<GuestSession> {
    const cookies = new Map<string, string>();

    const suggest = await send(`${apiBase}/wefeed-h5api-bff/subject/search-suggest`, {
      method: 'POST',
      body: JSON.stringify({ keyword: 'avatar', perPage: 0 }),
    }, cookies);
    if (!suggest.ok) {
      await drain(suggest);
      throw new Error(`MovieBox guest bootstrap failed with status ${suggest.status}`);
    }
    collectCookies(suggest.headers, cookies);
    const token = readGuestToken(suggest);
    await drain(suggest);
    if (!token) throw new Error('MovieBox guest bootstrap did not return a guest token');

    const appPkgs = await send(
      `${webBase}/wefeed-h5-bff/app/get-latest-app-pkgs?app_name=moviebox`,
      { method: 'GET' },
      cookies,
    );
    if (!appPkgs.ok) {
      await drain(appPkgs);
      throw new Error(`MovieBox guest bootstrap failed with status ${appPkgs.status}`);
    }
    collectCookies(appPkgs.headers, cookies);
    await drain(appPkgs);

    session = { cookies, token, expiresAt: now() + sessionTtlMs };
    return session;
  }

  function ensureSession(): Promise<GuestSession> {
    if (session && now() < session.expiresAt) return Promise.resolve(session);
    if (!bootstrapInFlight) {
      bootstrapInFlight = bootstrap().finally(() => {
        bootstrapInFlight = null;
      });
    }
    return bootstrapInFlight;
  }

  async function authorizedJson(url: string, init: RequestInit): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      const active = await ensureSession();
      const response = await send(url, init, active.cookies, active.token);
      if ((response.status === 401 || response.status === 403) && attempt === 0) {
        await drain(response);
        session = null;
        continue;
      }
      if (!response.ok) {
        await drain(response);
        throw new Error(`MovieBox request failed with status ${response.status}`);
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error('MovieBox returned a response that is not valid JSON');
      }
      return unwrapEnvelope(payload);
    }
  }

  return {
    async search(query, opts = {}) {
      const data = await authorizedJson(`${apiBase}/wefeed-h5api-bff/subject/search`, {
        method: 'POST',
        body: JSON.stringify({
          keyword: query,
          page: opts.page ?? DEFAULT_PAGE,
          perPage: opts.perPage ?? DEFAULT_PER_PAGE,
          subjectType: opts.subjectType ?? 0,
        }),
      });
      return toItems(data);
    },

    async recommend(subjectId, opts = {}) {
      const url = new URL(`${webBase}/wefeed-h5-bff/web/subject/detail-rec`);
      url.searchParams.set('subjectId', subjectId);
      url.searchParams.set('page', String(opts.page ?? DEFAULT_PAGE));
      url.searchParams.set('perPage', String(opts.perPage ?? DEFAULT_PER_PAGE));
      const data = await authorizedJson(url.toString(), { method: 'GET' });
      return toItems(data);
    },
  };
}
