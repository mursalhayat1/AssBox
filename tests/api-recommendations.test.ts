import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'https://assbox-fixture.supabase.co';
process.env.SUPABASE_ANON_KEY = 'fixture-anon-key';
process.env.TMDB_API_KEY = 'fixture-tmdb-key';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getUser: vi.fn(),
  getRecommendationSignals: vi.fn(),
  forYou: vi.fn(),
  similar: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

vi.mock('../server/repository', () => ({
  WatchboxRepository: class {
    constructor(_db: unknown) {}
    getRecommendationSignals(userId: string) {
      return mocks.getRecommendationSignals(userId);
    }
  },
}));

vi.mock('../server/recommendations', () => ({
  createRecommendationService: () => ({ forYou: mocks.forYou, similar: mocks.similar }),
}));

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

interface TestResponse {
  status: number;
  headers: Headers;
  text: string;
}

const SECTIONS = [
  {
    id: 'recommended',
    title: 'Recommended for You',
    items: [{ id: 603, mediaType: 'movie', title: 'The Matrix' }],
  },
];
const OTHER_USER_SECTIONS = [
  {
    id: 'recommended',
    title: 'Recommended for You',
    items: [{ id: 202, mediaType: 'tv', title: 'Another user’s show' }],
  },
];
const FOR_YOU_PATH = '/api/recommendations?mode=for-you';
const FOR_YOU_AUTH = { Authorization: 'Bearer session-token' };
const SIMILAR_ITEMS = [{ id: 604, mediaType: 'movie', title: 'The Matrix Reloaded' }];
const SIMILAR_PATH = '/api/recommendations?mode=similar&tmdbId=603&mediaType=movie';

async function request(handler: Handler, path: string, init?: RequestInit): Promise<TestResponse> {
  const server = createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(String(error));
      } else if (!res.writableEnded) {
        res.destroy();
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not start API test server.');
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, init);
    return { status: response.status, headers: response.headers, text: await response.text() };
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

async function loadHandler(): Promise<Handler> {
  const module = await import('../api/recommendations');
  return module.default as Handler;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'fixture-user-a' } }, error: null });
  mocks.createClient.mockReturnValue({ auth: { getUser: mocks.getUser } });
  mocks.getRecommendationSignals.mockResolvedValue({
    favorites: [],
    rated: [],
    recentlyWatched: [],
    watched: [],
    excludeTmdbIds: [],
  });
  mocks.forYou.mockResolvedValue(SECTIONS);
  mocks.similar.mockResolvedValue(SIMILAR_ITEMS);
});

describe('GET /api/recommendations', () => {
  it('rejects mode=for-you without an Authorization header', async () => {
    const handler = await loadHandler();

    const response = await request(handler, '/api/recommendations?mode=for-you');

    expect(response.status).toBe(401);
    expect(mocks.getRecommendationSignals).not.toHaveBeenCalled();
  });

  it('rejects mode=for-you when Supabase does not accept the session token', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new Error('invalid token') });
    const handler = await loadHandler();

    const response = await request(handler, '/api/recommendations?mode=for-you', {
      headers: { Authorization: 'Bearer revoked-token' },
    });

    expect(response.status).toBe(401);
    expect(mocks.getRecommendationSignals).not.toHaveBeenCalled();
  });

  it('returns the service sections for a valid session, scoped to the token user', async () => {
    const handler = await loadHandler();

    const response = await request(handler, '/api/recommendations?mode=for-you', {
      headers: { Authorization: 'Bearer session-token' },
    });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.text)).toEqual({ sections: SECTIONS });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mocks.getUser).toHaveBeenCalledWith('session-token');
    expect(mocks.getRecommendationSignals).toHaveBeenCalledWith('fixture-user-a');
    expect(mocks.forYou).toHaveBeenCalledTimes(1);
  });

  it('serves mode=similar without authentication', async () => {
    const handler = await loadHandler();

    const response = await request(handler, SIMILAR_PATH);

    expect(response.status).toBe(200);
    expect(JSON.parse(response.text)).toEqual({ items: SIMILAR_ITEMS });
    expect(response.headers.get('cache-control')).toContain('s-maxage=600');
    expect(mocks.similar).toHaveBeenCalledWith(603, 'movie');
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('rejects mode=similar without a numeric tmdbId or a valid mediaType', async () => {
    const handler = await loadHandler();

    const missing = await request(handler, '/api/recommendations?mode=similar&mediaType=movie');
    expect(missing.status).toBe(400);

    const invalidId = await request(handler, '/api/recommendations?mode=similar&tmdbId=abc&mediaType=movie');
    expect(invalidId.status).toBe(400);

    const invalidType = await request(handler, '/api/recommendations?mode=similar&tmdbId=603&mediaType=person');
    expect(invalidType.status).toBe(400);

    expect(mocks.similar).not.toHaveBeenCalled();
  });

  it('rejects a request without a known mode', async () => {
    const handler = await loadHandler();

    const response = await request(handler, '/api/recommendations');

    expect(response.status).toBe(400);
  });

  it('rate-limits the 31st similar request from one IP within a minute', async () => {
    const handler = await loadHandler();
    const headers = { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' };

    for (let call = 0; call < 30; call += 1) {
      const response = await request(handler, SIMILAR_PATH, { headers });
      expect(response.status).toBe(200);
    }

    const limited = await request(handler, SIMILAR_PATH, { headers });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);

    const otherIp = await request(handler, SIMILAR_PATH, { headers: { 'x-forwarded-for': '203.0.113.8' } });
    expect(otherIp.status).toBe(200);
  });

  it('maps similar upstream failures to 502 without leaking upstream details', async () => {
    mocks.similar.mockRejectedValue(new Error('MovieBox request failed with status 500: guest-token=secret'));
    const handler = await loadHandler();

    const response = await request(handler, SIMILAR_PATH);

    expect(response.status).toBe(502);
    expect(JSON.parse(response.text)).toEqual({ error: 'upstream_unavailable' });
    expect(response.text).not.toContain('guest-token');
    expect(response.text).not.toContain('MovieBox');
  });

  it('maps for-you service failures to 502 as well', async () => {
    mocks.forYou.mockRejectedValue(new Error('upstream exploded'));
    const handler = await loadHandler();

    const response = await request(handler, '/api/recommendations?mode=for-you', {
      headers: { Authorization: 'Bearer session-token' },
    });

    expect(response.status).toBe(502);
    expect(JSON.parse(response.text)).toEqual({ error: 'upstream_unavailable' });
    expect(response.text).not.toContain('upstream exploded');
  });
});

describe('for-you section cache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves a repeated request from the per-user cache without upstream calls', async () => {
    const handler = await loadHandler();

    const first = await request(handler, FOR_YOU_PATH, { headers: FOR_YOU_AUTH });
    const second = await request(handler, FOR_YOU_PATH, { headers: FOR_YOU_AUTH });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(JSON.parse(second.text)).toEqual({ sections: SECTIONS });
    expect(second.headers.get('cache-control')).toBe('no-store');
    // The cache hit skips both the recommendation assembly and the signals query.
    expect(mocks.forYou).toHaveBeenCalledTimes(1);
    expect(mocks.getRecommendationSignals).toHaveBeenCalledTimes(1);
  });

  it('isolates cached sections per user id', async () => {
    mocks.getUser.mockImplementation(async (token: string) => ({
      data: { user: { id: token === 'token-b' ? 'fixture-user-b' : 'fixture-user-a' } },
      error: null,
    }));
    mocks.forYou.mockResolvedValueOnce(SECTIONS).mockResolvedValueOnce(OTHER_USER_SECTIONS);
    const handler = await loadHandler();

    const userA = await request(handler, FOR_YOU_PATH, { headers: { Authorization: 'Bearer token-a' } });
    const userB = await request(handler, FOR_YOU_PATH, { headers: { Authorization: 'Bearer token-b' } });
    // A second request for A must get A's cached sections, not B's.
    const userAAgain = await request(handler, FOR_YOU_PATH, { headers: { Authorization: 'Bearer token-a' } });

    expect(JSON.parse(userA.text)).toEqual({ sections: SECTIONS });
    expect(JSON.parse(userB.text)).toEqual({ sections: OTHER_USER_SECTIONS });
    expect(JSON.parse(userAAgain.text)).toEqual({ sections: SECTIONS });
    expect(mocks.forYou).toHaveBeenCalledTimes(2);
  });

  it('bypasses the section cache when refresh=1 is passed', async () => {
    const handler = await loadHandler();

    await request(handler, FOR_YOU_PATH, { headers: FOR_YOU_AUTH });
    const refreshed = await request(handler, `${FOR_YOU_PATH}&refresh=1`, { headers: FOR_YOU_AUTH });

    expect(refreshed.status).toBe(200);
    expect(mocks.forYou).toHaveBeenCalledTimes(2);
  });

  it('refetches after the cached entry expires', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const handler = await loadHandler();

    await request(handler, FOR_YOU_PATH, { headers: FOR_YOU_AUTH });
    vi.setSystemTime(new Date('2026-01-01T00:05:01Z'));
    await request(handler, FOR_YOU_PATH, { headers: FOR_YOU_AUTH });

    expect(mocks.forYou).toHaveBeenCalledTimes(2);
  });

  it('never caches a failed assembly', async () => {
    mocks.forYou.mockRejectedValueOnce(new Error('upstream down')).mockResolvedValueOnce(SECTIONS);
    const handler = await loadHandler();

    const failed = await request(handler, FOR_YOU_PATH, { headers: FOR_YOU_AUTH });
    const retried = await request(handler, FOR_YOU_PATH, { headers: FOR_YOU_AUTH });

    expect(failed.status).toBe(502);
    expect(retried.status).toBe(200);
    expect(JSON.parse(retried.text)).toEqual({ sections: SECTIONS });
    expect(mocks.forYou).toHaveBeenCalledTimes(2);
  });
});
