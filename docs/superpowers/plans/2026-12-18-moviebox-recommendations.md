# MovieBox Recommendations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace AssBox's TMDB-based suggestions with MovieBox-powered recommendations on the For You page and a "More Like This" row on the details page.

**Architecture:** A server-side Vercel function (`api/recommendations.ts`) is the only code that talks to MovieBox (anonymous guest session) and TMDB (display resolution). `mode=for-you` is authenticated via the user's Supabase session and builds sections from the user's favorites/watched/rated signals; `mode=similar` is public with a per-IP limit. MovieBox decides *what* is recommended; TMDB only resolves each MovieBox item to display metadata and a detail route. Results are cached with bounded TTL caches plus single-flight.

**Tech Stack:** React 18 + Vite SPA, TypeScript 5.9 (strict), Supabase (auth + Postgres), Vercel functions, Node `fetch`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-moviebox-recommendations-design.md`

## Global Constraints

- The recommendation source is **MovieBox only**: no OpenAI/GPT/Gemini, no embeddings/ML ranking, no TMDB `similar`/`recommendations` endpoints as the source. TMDB resolves display information only.
- Preserve MovieBox's original item ordering inside each section unless the design doc gives a verified reason.
- All MovieBox and TMDB calls stay server-side (`api/`, `server/`). Never ship upstream credentials, cookies, or guest tokens to the browser or into logs/error messages.
- Upstream details are **not assumed operational**: the Recommend response shape, Search payload and guest bootstrap must be verified against the cloned source *and* live before Tasks 2-4 are considered done. Reference clone: `C:\Users\AA COMPUTER\AppData\Local\Temp\opencode\moviebox-api\repo` (re-clone `https://github.com/mrflattire/moviebox-api` if missing).
- No new npm dependencies; use the built-in `fetch` (Node 18+ on Vercel) and existing Vitest.
- Do not modify `mcp-server/` behavior, existing streaming/embed code, or the MCP auth path (`authenticateRequest` in `server/auth.ts` stays as is).
- User data isolation: every `mode=for-you` request scopes Supabase reads to the authenticated user.
- `pnpm exec tsc -b --pretty false` and `pnpm build` must pass at the end.

## Review Focus

1. A title that exists as both a movie and a TV series - the media-type filter must win before any title match.
2. MovieBox items of type music/education/other (`subjectType` not 1/2) - they must be dropped, never shown as movies.
3. Upstream guest session expiring mid-request - one re-bootstrap retry, then a graceful error.
4. Remakes sharing a title and year window - ambiguity must yield no link instead of the wrong movie.
5. Guest token/cookies leaking into API responses, client code, or logs.

---

### Task 1: Verify the upstream MovieBox API live (priority 1)

**Files:**
- Create: `scripts/moviebox-verify.mjs` (throwaway probe)
- Create: `docs/superpowers/notes/moviebox-upstream-verification.md`

**Interfaces:**
- Produces: verified request/response examples used by Tasks 2-4 (exact URLs, headers, payload fields, response keys).

- [ ] **Step 1: Confirm the Search payload from the cloned source**

Read `src/moviebox_api/v1/core.py` (Search class, lines ~139-200, `_create_payload`) and `src/moviebox_api/v1/requests.py` (bootstrap, lines ~25-239). Write down the exact JSON body fields Search sends and the exact Recommend query params.

- [ ] **Step 2: Write the probe script**

`scripts/moviebox-verify.mjs`: plain Node script (no deps) that
1. POSTs `https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search-suggest` with `{keyword:'avatar', perPage:0}` and the same headers as `constants.py` (`User-Agent`, `Accept`, `Accept-Language`, `Referer: https://h5.aoneroom.com/`, `X-Client-Info`, `Content-Type: application/json`);
2. collects `set-cookie` values into a jar and reads the `x-user` response header as JSON → `token`;
3. GETs `https://h5.aoneroom.com/wefeed-h5-bff/app/get-latest-app-pkgs?app_name=moviebox` (adds cookies);
4. POSTs a Search for `"Inception"` with the verified payload + `Authorization: Bearer <token>` + cookies;
5. GETs `https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail-rec?subjectId=<first search subjectId>&page=1&perPage=24`;
6. prints, for each response: status, content-type, top-level JSON keys, the keys of the first item, and 1 sample item with the poster URL.

- [ ] **Step 3: Run it against the live hosts**

Run: `node scripts/moviebox-verify.mjs`
Expected: HTTP 200 JSON for all three calls. If any call fails (blocked host, 403, changed shape), **STOP and report to the human partner** - do not invent endpoint details or substitute another provider.

- [ ] **Step 4: Record the verified facts**

Write `docs/superpowers/notes/moviebox-upstream-verification.md` with: exact URLs, required headers, cookie/token flow, Search request body, Recommend query, and real (redacted) response samples for Search and Recommend, noting `subjectType` values seen and whether `data.items` is the right path. Mark anything that differed from the clone.

- [ ] **Step 5: Commit**

```bash
git add scripts/moviebox-verify.mjs docs/superpowers/notes/moviebox-upstream-verification.md
git commit -m "docs(recommendations): verify upstream MovieBox API shapes live"
```

---

### Task 2: `server/moviebox.ts` - guest session client (priority 2)

**Files:**
- Create: `server/moviebox.ts`
- Test: `tests/server-moviebox.test.ts`

**Interfaces:**
- Consumes: verified facts from Task 1.
- Produces:
  ```ts
  export interface MovieboxItem { subjectId: string; title: string; subjectType: number; year?: number; poster?: string; score?: number }
  export interface MovieboxClientOptions { webHost?: string; apiHost?: string; fetchImpl?: typeof fetch; now?: () => number; sessionTtlMs?: number }
  export interface MovieboxClient {
    search(query: string, opts?: { subjectType?: number; page?: number; perPage?: number }): Promise<MovieboxItem[]>;
    recommend(subjectId: string, opts?: { page?: number; perPage?: number }): Promise<MovieboxItem[]>;
  }
  export function createMovieboxClient(options?: MovieboxClientOptions): MovieboxClient;
  ```
  Defaults: `webHost` = `process.env.MOVIEBOX_WEB_HOST ?? 'h5.aoneroom.com'`, `apiHost` = `process.env.MOVIEBOX_API_HOST ?? 'h5-api.aoneroom.com'`, `sessionTtlMs` = 30 minutes.

- [ ] **Step 1: Write the failing tests**

`tests/server-moviebox.test.ts` with a fake `fetchImpl` that records calls:
- first `search()` triggers bootstrap: one POST to `.../search-suggest` then one GET to `.../get-latest-app-pkgs`, and the subsequent search POST carries `Authorization: Bearer <token from x-user>` and the accumulated `Cookie` header;
- a second `search()` reuses the session (no new bootstrap);
- `recommend('123')` calls `GET https://<webHost>/wefeed-h5-bff/web/subject/detail-rec?subjectId=123&page=1&perPage=24`;
- items map to `MovieboxItem` (`subjectType` kept, `releaseDate.year` → `year`, poster/score copied) and non-1/2 subject types are returned as-is here (filtering happens in recommendations);
- a 401 on the first search re-bootstraps once and retries, then succeeds;
- after `sessionTtlMs` elapses (`now` injected) the next call bootstraps again.

Run: `pnpm exec vitest run tests/server-moviebox.test.ts`
Expected: FAIL - module does not exist.

- [ ] **Step 2: Implement `createMovieboxClient`**

In `server/moviebox.ts`: module-level per-client session state `{ cookies: Map<string,string>; token: string; expiresAt: number }`; lazy `bootstrap()` per Task 1; helpers `request(url, init)` adding headers, cookies and bearer token; `parseCookies(response)` using `response.headers.getSetCookie()`; `toItems(json)` reading the verified items path. Retry once on 401/403 by clearing the session and re-bootstrapping.

- [ ] **Step 3: Run the tests**

Run: `pnpm exec vitest run tests/server-moviebox.test.ts`
Expected: PASS.

- [ ] **Step 4: Typecheck and commit**

Run: `pnpm exec tsc -b --pretty false` (must pass; if `tsconfig.app.json` excludes server files and the server project covers them, use `pnpm exec tsc -p tsconfig.server.json --pretty false`).
```bash
git add server/moviebox.ts tests/server-moviebox.test.ts
git commit -m "feat(recommendations): add MovieBox guest-session client"
```

---

### Task 3: `server/tmdb.ts` - display resolution (priority 3)

**Files:**
- Create: `server/tmdb.ts`
- Test: `tests/server-tmdb.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface TmdbCandidate { id: number; mediaType: 'movie' | 'tv'; title: string; year?: number; posterPath?: string | null; overview?: string; voteAverage?: number }
  export function normalizeTitle(title: string): string;
  export function pickUnambiguousMatch(candidates: TmdbCandidate[], want: { title: string; year?: number; mediaType: 'movie' | 'tv' }): TmdbCandidate | null;
  export async function searchTmdb(query: string, opts?: { apiKey?: string; fetchImpl?: typeof fetch }): Promise<TmdbCandidate[]>;
  export async function getTmdbTitle(tmdbId: number, mediaType: 'movie' | 'tv', opts?: { apiKey?: string; fetchImpl?: typeof fetch }): Promise<{ title: string; year?: number } | null>;
  ```
  `apiKey` defaults to `process.env.TMDB_API_KEY`; `searchTmdb` uses `GET https://api.themoviedb.org/3/search/multi?query=...`; `getTmdbTitle` uses `/movie/{id}` or `/tv/{id}`.

- [ ] **Step 1: Write the failing tests**

`tests/server-tmdb.test.ts`:
- `normalizeTitle('The Matrix')` === `normalizeTitle('matrix')`; `normalizeTitle('Amélie')` === `normalizeTitle('amelie')`; `normalizeTitle('Fast & Furious')` === `normalizeTitle('fast and furious')`.
- `pickUnambiguousMatch`: filters out the other media type; requires normalized title equality; accepts a single candidate; with two same-title movies prefers the exact year; returns `null` when two remain equally plausible; returns `null` when the only candidate's year differs by more than 1.
- `searchTmdb` maps a mocked `/search/multi` response (movie and tv results only, `release_date`/`first_air_date` → year) and calls the URL with the api key.
- `getTmdbTitle` returns title/year for movie and tv, `null` on 404.

Run: `pnpm exec vitest run tests/server-tmdb.test.ts`
Expected: FAIL - module does not exist.

- [ ] **Step 2: Implement `server/tmdb.ts`**

Implementation notes: `normalizeTitle` = NFD, strip combining marks, lowercase, `&`→` and `, non-alphanumeric→space, collapse, trim, drop a leading `the `. `pickUnambiguousMatch` scores by media type filter → normalized equality → year (exact, then ±1); returns a candidate only when exactly one survives.

- [ ] **Step 3: Run the tests**

Run: `pnpm exec vitest run tests/server-tmdb.test.ts`
Expected: PASS.

- [ ] **Step 4: Typecheck and commit**

```bash
git add server/tmdb.ts tests/server-tmdb.test.ts
git commit -m "feat(recommendations): add TMDB display-resolution helpers"
```

---

### Task 4: `server/cache.ts` + `server/recommendations.ts` (priorities 2-3, 7)

**Files:**
- Create: `server/cache.ts`
- Create: `server/recommendations.ts`
- Test: `tests/server-cache.test.ts`
- Test: `tests/server-recommendations.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // server/cache.ts
  export interface TtlCache { get<T>(key: string): T | undefined; set<T>(key: string, value: T): void; singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> }
  export function createTtlCache(options?: { ttlMs?: number; maxEntries?: number; now?: () => number }): TtlCache; // defaults 10 min, 500 entries

  // server/recommendations.ts
  export interface RecommendationSeed { tmdbId: number; mediaType: 'movie' | 'tv'; title?: string; year?: number }
  export interface RecommendationSection { id: 'recommended' | 'because-watched' | 'similar-favorites'; title: string; items: TmdbCandidate[] }
  export interface ForYouUserData { favorites: RecommendationSeed[]; rated: RecommendationSeed[]; recentlyWatched: RecommendationSeed[]; watched: RecommendationSeed[]; excludeTmdbIds: string[] }
  export interface RecommendationService {
    forYou(data: ForYouUserData): Promise<RecommendationSection[]>;
    similar(tmdbId: number, mediaType: 'movie' | 'tv'): Promise<TmdbCandidate[]>;
  }
  export function createRecommendationService(deps: {
    moviebox: Pick<MovieboxClient, 'search' | 'recommend'>;
    tmdb: { searchTmdb: typeof searchTmdb; getTmdbTitle: typeof getTmdbTitle };
    cache?: TtlCache;
  }): RecommendationService;
  ```
  `excludeTmdbIds` entries are `"${mediaType}:${tmdbId}"`.

- [ ] **Step 1: Write the failing cache tests**

`tests/server-cache.test.ts`: entries expire after `ttlMs` (injected `now`); the oldest entry is evicted past `maxEntries`; `singleFlight` runs `fn` once for two concurrent calls with the same key and shares the result; different keys run separately.

- [ ] **Step 2: Implement `server/cache.ts` and make the cache tests pass**

Run: `pnpm exec vitest run tests/server-cache.test.ts` → PASS.

- [ ] **Step 3: Write the failing recommendation tests**

`tests/server-recommendations.test.ts` with fake moviebox/tmdb deps:
- MovieBox ordering is preserved in a section;
- an item that maps ambiguously (no TMDB match) is dropped;
- items already in `excludeTmdbIds` and duplicates across sections appear once (first section wins);
- section caps at 12; empty sections are omitted;
- seed resolution: `favorites[0]` seeds `recommended`; `recentlyWatched[0]` seeds `because-watched`; `favorites[1]` seeds `similar-favorites`;
- MovieBox search is called with `subjectType: 1` for a movie seed and `2` for a TV seed;
- `similar()` for a title with a TV seed maps only tv candidates;
- two parallel `similar(603)` calls trigger one upstream chain (single-flight).

Run: `pnpm exec vitest run tests/server-recommendations.test.ts`
Expected: FAIL - module does not exist.

- [ ] **Step 4: Implement `server/recommendations.ts`**

Flow per seed: resolve the seed title (`seed.title` or `getTmdbTitle`) → `moviebox.search(title, { subjectType: mediaType === 'movie' ? 1 : 2 })` → pick the MovieBox item with normalized title equality (skip if none) → `moviebox.recommend(subjectId, { page: 1 })` (page 2 only if fewer than 12 mapped items remain) → for each item in order: drop `subjectType` not in (1, 2), map media type (1→movie, 2→tv), `tmdb.searchTmdb(item.title)` → `pickUnambiguousMatch(candidates, { title, year, mediaType })` → drop excluded ids → dedupe via a shared `Set` across sections → cap 12. Cache key for TMDB searches: `tmdb:${normalizeTitle(title)}`; for similar: `similar:${mediaType}:${tmdbId}`.

- [ ] **Step 5: Run all new server tests**

Run: `pnpm exec vitest run tests/server-cache.test.ts tests/server-recommendations.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck and commit**

```bash
git add server/cache.ts server/recommendations.ts tests/server-cache.test.ts tests/server-recommendations.test.ts
git commit -m "feat(recommendations): add cached recommendation service"
```

---

### Task 5: `api/recommendations.ts` + first-party auth + per-IP limit (priority 4)

**Files:**
- Modify: `server/auth.ts` (add `authenticateFirstPartyRequest`)
- Create: `server/rate-limit.ts`
- Create: `api/recommendations.ts`
- Modify: `server/repository.ts` (add `getRecommendationSignals`)
- Test: `tests/server-rate-limit.test.ts`
- Test: `tests/api-recommendations.test.ts`

**Interfaces:**
- Consumes: `createMovieboxClient`, `searchTmdb/getTmdbTitle`, `createRecommendationService`, `createTtlCache`, `createUserScopedSupabase` from `server/auth.ts`.
- Produces:
  ```ts
  // server/auth.ts
  export interface FirstPartyUser { userId: string; accessToken: string }
  export async function authenticateFirstPartyRequest(req: VercelRequest, config: ServerConfig): Promise<FirstPartyUser>; // throws AuthenticationError

  // server/rate-limit.ts
  export function createRateLimiter(options: { windowMs: number; max: number; now?: () => number }): (key: string) => { allowed: boolean; retryAfterMs: number };

  // server/repository.ts
  // getRecommendationSignals(userId: string): Promise<ForYouUserData>
  ```
  HTTP contract - `GET /api/recommendations`:
  - `mode=for-you` (Authorization: Bearer <supabase access token>) → `200 { sections: RecommendationSection[] }`; 401 without a valid session.
  - `mode=similar&tmdbId=<n>&mediaType=movie|tv` → `200 { items: TmdbCandidate[] }`; 400 on bad params; 429 with `Retry-After` above the limit (30 requests/minute per IP).
  - Upstream failure → `502 { error: 'upstream_unavailable' }`. Never include upstream details, cookies or tokens in the body.

- [ ] **Step 1: Write the failing rate-limit tests**

`tests/server-rate-limit.test.ts`: 30 calls allowed within a window; the 31st is denied with `retryAfterMs > 0`; after `windowMs` (injected `now`) the key is allowed again; different keys are independent.

- [ ] **Step 2: Implement `server/rate-limit.ts` and pass the tests**

Run: `pnpm exec vitest run tests/server-rate-limit.test.ts` → PASS.

- [ ] **Step 3: Write the failing API tests**

`tests/api-recommendations.test.ts` with mocked supabase auth (`getUser`), repository signals, and the recommendation service:
- `mode=for-you` without Authorization → 401;
- with a valid token → 200 and `{ sections }` from the service, repository called with the user id from the token;
- `mode=similar` without auth → 200 `{ items }`;
- `mode=similar` with a missing `tmdbId` → 400;
- the 31st similar request from the same `x-forwarded-for` within a minute → 429 with `Retry-After`;
- service rejection → 502 with `{ error: 'upstream_unavailable' }` and no upstream message in the body.

Run: `pnpm exec vitest run tests/api-recommendations.test.ts`
Expected: FAIL - `api/recommendations.ts` does not exist.

- [ ] **Step 4: Implement auth, repository signals and the handler**

- `authenticateFirstPartyRequest`: parse the Bearer token; create a Supabase client with the configured URL/anon key; `supabase.auth.getUser(token)`; throw `AuthenticationError('Missing or invalid session')` when absent/invalid. Do not require `client_id` or scopes - that stays specific to `authenticateRequest`.
- `getRecommendationSignals(userId)`: read `supabase/migrations/*.sql` first to confirm columns, then query, scoped to `userId`: favorites (most recent first), rated library items (rating desc), recently watched (`episode_progress` + library, most recent first), all watched/library/watchlist ids for the exclusion set. Return `ForYouUserData` (dedupe seeds by `tmdbId+mediaType`).
- `api/recommendations.ts`: like `api/mcp.ts` - `loadConfig()`, validate the query, rate-limit `mode=similar` by IP (`x-forwarded-for` first value or `req.socket.remoteAddress`), build the service with module-level singletons (`createMovieboxClient()`, `createTtlCache()`), call it and `sendJson`. Set `Cache-Control: no-store` for for-you and `public, s-maxage=600, stale-while-revalidate=60` for similar.

- [ ] **Step 5: Run the API tests**

Run: `pnpm exec vitest run tests/api-recommendations.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck and commit**

```bash
git add server/auth.ts server/rate-limit.ts server/repository.ts api/recommendations.ts tests/server-rate-limit.test.ts tests/api-recommendations.test.ts
git commit -m "feat(recommendations): add recommendations API with auth and rate limiting"
```

---

### Task 6: Frontend service + hooks

**Files:**
- Create: `src/services/recommendations.ts`
- Create: `src/hooks/useRecommendations.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface RecommendationItem { tmdbId: number; mediaType: 'movie' | 'tv'; title: string; year?: number; posterPath?: string | null; overview?: string; voteAverage?: number }
  export interface RecommendationSectionData { id: string; title: string; items: RecommendationItem[] }
  export async function fetchForYouRecommendations(): Promise<RecommendationSectionData[]>; // adds the supabase session token
  export async function fetchSimilarRecommendations(tmdbId: number, mediaType: 'movie' | 'tv'): Promise<RecommendationItem[]>;
  export function useForYouRecommendations(): { sections: RecommendationSectionData[]; loading: boolean; error: string | null; refresh: () => void };
  export function useSimilarRecommendations(tmdbId: number, mediaType: 'movie' | 'tv'): { items: RecommendationItem[]; loading: boolean; error: string | null };
  ```
  Module-level cache: 5 minutes per key (`for-you`, `similar:<mediaType>:<id>`); `refresh()` bypasses it.

- [ ] **Step 1: Implement `src/services/recommendations.ts`**

Follow the fetch/auth style of `src/services/tmdb.ts` and the existing Supabase client (`src/lib/supabase.ts` or `runtime-config` pattern): `supabase.auth.getSession()` → `access_token`; `fetch('/api/recommendations?mode=for-you', { headers: { Authorization: `Bearer ${token}` } })`; similar mode without auth; throw a typed error on non-200.

- [ ] **Step 2: Implement `src/hooks/useRecommendations.ts`**

`useState`/`useEffect` hooks with an abort flag, module cache and `refresh` counter, mirroring the existing hooks in `src/hooks/`.

- [ ] **Step 3: Typecheck and commit**

Run: `pnpm exec tsc -b --pretty false`
```bash
git add src/services/recommendations.ts src/hooks/useRecommendations.ts
git commit -m "feat(recommendations): add client service and hooks"
```

---

### Task 7: For You page sections (priority 5)

**Files:**
- Modify: `src/pages/ForYouPage.tsx`

**Interfaces:**
- Consumes: `useForYouRecommendations` (Task 6), existing `CarouselRow` (`src/components/movie/...`), `useAuth`.
- Produces: the For You page showing MovieBox sections in place of the TMDB-based `BecauseYouLovedRow` rows.

- [ ] **Step 1: Replace the TMDB suggestion rows**

Remove `BecauseYouLovedRow` and its `useTMDBList(getSimilarMovies/getSimilarTV)` usage. Keep `HeroBanner` and `FavoritesScrollRow`. Render one `CarouselRow` per returned section (label = `section.title`), converting each `RecommendationItem` to the `Movie`-like shape the row expects (`id: tmdbId`, `media_type: mediaType`, `title`, `poster_path`, `overview`, `vote_average`, `release_date` from year) the same way `favToMovie` builds one.

- [ ] **Step 2: Add the states**

- Signed out: a glass card ("Sign in to get personal recommendations", Link to `/login`) instead of the sections; do not request the API.
- Loading: 2 skeleton rows. Error: a short message + Retry button calling `refresh`. Empty: keep the existing favorites empty-state text.

- [ ] **Step 3: Typecheck and check in the browser**

Run: `pnpm exec tsc -b --pretty false`; then start the dev server and check `/for-you` signed out (prompt shown, no API call) and signed in (sections or graceful empty state).

- [ ] **Step 4: Commit**

```bash
git add src/pages/ForYouPage.tsx
git commit -m "feat(recommendations): use MovieBox sections on the For You page"
```

---

### Task 8: Details page "More Like This" (priority 6)

**Files:**
- Modify: `src/pages/DetailPage.tsx`

**Interfaces:**
- Consumes: `useSimilarRecommendations` (Task 6).

- [ ] **Step 1: Replace the TMDB Similar row**

Remove the `CarouselRow` fed by `useTMDBList(() => isTV ? getSimilarTV(mediaId) : getSimilarMovies(mediaId), ...)` and render "More Like This" from `useSimilarRecommendations(mediaId, isTV ? 'tv' : 'movie')` with the same row component and item conversion as Task 7. Hide the row when there are no items or the request errored (the rest of the page must keep working).

- [ ] **Step 2: Typecheck and verify in the browser**

Run: `pnpm exec tsc -b --pretty false`; open a movie detail and a TV detail page and confirm the row renders, navigates, and doesn't break the page when the API is down (simulate by stopping the dev API or passing an invalid id).

- [ ] **Step 3: Commit**

```bash
git add src/pages/DetailPage.tsx
git commit -m "feat(recommendations): add More Like This to the details page"
```

---

### Task 9: Live integration test + final verification (priority 7)

**Files:**
- Create: `tests/moviebox-live.test.ts` (skipped unless `MOVIEBOX_LIVE=1`)
- Modify: `docs/superpowers/specs/2026-12-18-moviebox-recommendations-design.md` (limitations, if any)

- [ ] **Step 1: Write the live test**

`tests/moviebox-live.test.ts`: `describe.skipIf(process.env.MOVIEBOX_LIVE !== '1')`; boots a real client, searches a known title, recommends from it, asserts a non-empty array of `MovieboxItem` with `subjectType` 1 or 2; similar() resolves at least one TMDB candidate for a well-known movie. No tokens are logged.

- [ ] **Step 2: Run the live test against the real upstream**

Run: `$env:MOVIEBOX_LIVE='1'; pnpm exec vitest run tests/moviebox-live.test.ts`
Expected: PASS. If it fails, report the exact failure - the feature is not complete until this passes.

- [ ] **Step 3: Full verification**

Run: `pnpm exec tsc -b --pretty false`, `pnpm exec vitest run`, `pnpm build`
Expected: all pass. Then manual browser check: For You signed out/in, detail page, mobile + desktop, and a simulated upstream failure showing the graceful error.

- [ ] **Step 4: Update the design doc**

Record any remaining upstream limitations (e.g. no verified discovery endpoint, per-instance cache) in the design doc's limitations section.

- [ ] **Step 5: Commit**

```bash
git add tests/moviebox-live.test.ts docs/superpowers/specs/2026-12-18-moviebox-recommendations-design.md
git commit -m "test(recommendations): add live MovieBox integration test"
```
