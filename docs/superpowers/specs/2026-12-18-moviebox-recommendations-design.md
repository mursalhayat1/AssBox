# MovieBox-powered recommendations for AssBox

Date: 2026-12-18
Status: approved (architecture) - upstream endpoints must pass live integration tests before the feature is complete
Approach chosen: **A - MovieBox decides, TMDB resolves**

## Intent

The For You page currently builds its suggestion rows from TMDB similarity. This
change makes MovieBox's Recommend API the only source of recommendation
decisions, in four For You sections and a new "More Like This" row on details
pages. TMDB is used only to resolve display metadata and navigation targets for
items MovieBox already chose - never to choose, rank or substitute them.

Why: better suggestions than TMDB's similarity, per the user's request.

## Goals

- For You sections: Recommended for You, Because You Watched, Similar to Your
  Favorites, plus Discover More only when a verified MovieBox discovery
  endpoint exists (otherwise omitted and documented) - every item originates
  from MovieBox.
- "More Like This" on detail pages, seeded by the title being viewed.
- Personalization from existing AssBox data: favorites, highly rated, recently
  watched, previously watched.
- Dedupe across sections, exclude titles already in the user's library, keep
  MovieBox ordering, keep movie/TV distinctions.
- Server-side upstream calls, caching, graceful degradation, refresh.
- No new database and no redesign of the existing UI.

## Non-goals / anti-goals

- No GPT/OpenAI/Gemini/embedding/AI ranking, no TMDB recommendation endpoints,
  no alternative recommendation providers, even as fallback. A failure shows
  an error or cached data, never a substituted provider.
- No bypassing authentication or anti-bot protections. Only the site's own
  anonymous guest bootstrap is used.
- Not rebuilding existing pages, cards, or streaming.
- The public More Like This endpoint gets a modest per-IP rate limit; upstream
  guest tokens and credentials are never exposed.

## Verified upstream facts (from mrflattire/moviebox-api, the maintained
continuation of the deleted Simatwa/moviebox-api)

- Recommend exists only in v1 (web): `GET https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail-rec`
  with query `subjectId`, `page` (1-based), `perPage` (24 default). Response
  `data.items[]` = `{subjectId, title, subjectType (1=movie, 2=series, 3=music),
  releaseDate {year, month, day}, poster, score}`, no pager.
- Search: `POST https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search`
  (exact payload fields to be confirmed from `_create_payload` before coding).
- Session bootstrap is anonymous: POST `search-suggest {keyword:'avatar', perPage:0}`
  on `h5-api.aoneroom.com`, read `x-user` header token and cookies, send
  `Authorization: Bearer <token>`; then GET `get-latest-app-pkgs?app_name=moviebox`.
  No user credentials involved.
- Host is overridable via `MOVIEBOX_API_HOST` (default `h5.aoneroom.com`).
- v2/v3 of the library have no recommendation method, so the v1 web mirror is
  the dependency.

## Architecture

- **Server-side only.** New Vercel function `api/recommendations.ts` following
  the existing `api/mcp.ts` pattern (`export default async function handler(req: VercelRequest, res: ServerResponse)`),
  importing shared modules from `server/*.js`.
- **`server/moviebox.ts` (new):** guest-session bootstrap (cached token, refresh
  once on 401/403), `movieboxSearch(title, type)`, `movieboxRecommend(subjectId, page)`,
  plus a verified discovery call if one exists in v1 source. Timeout via
  AbortController (8s), single retry on transient auth errors, zod validation
  of every upstream payload.
- **`server/recommendations.ts` (new):** seed selection from Supabase data,
  title->subjectId resolution with caching, section assembly, cross-section
  dedupe, library exclusion, TMDB mapping.
- **`api/recommendations.ts` (new):** one handler, `mode` query:
  - `mode=for-you` -> personalized sections (auth required)
  - `mode=similar&tmdbId&mediaType&title&year` -> More Like This (public)
  - `mode=refresh` variants via `refresh=1` cache-buster.
- **Auth:** a first-party session verifier added to `server/auth.ts`
  (`authenticateFirstPartyRequest`: validates the Supabase access token and
  loads the user via `getUser`, with no `client_id`/scope requirement), plus
  `createUserScopedSupabase` for RLS reads. The existing `authenticateRequest`
  stays untouched for `/api/mcp`. Responses are `Cache-Control: private` (never
  shared caches for personalized data).
- **Client:** `src/services/recommendations.ts` (fetch + typed responses),
  `src/hooks/useRecommendations.ts` (in-memory cache + loading/error state).

## Data flow

1. Seed priority per user: favorites (most recent first), highly rated library
   items, recently watched (`episode_progress` / library), previously watched.
   One seed per Recommend call - the upstream API accepts a single `subjectId`.
2. Resolve a seed `{tmdbId, mediaType}` to a title via TMDB (server key), then to
   a MovieBox `subjectId` via MovieBox search: normalized titles (case,
   punctuation, unicode), same media kind (movie/series), year within ±1.
   Ambiguous matches (several equally good candidates, or unknown year with
   multiple hits) are rejected rather than linked to the wrong title. Mapping
   cached in memory.
3. Call Recommend (page 1; page 2 only for Similar to Your Favorites round-robin).
4. Map each MovieBox item to TMDB by normalized title + year + media type
   (search/multi), keeping MovieBox order. Ambiguous or missing matches are
   dropped and counted - never guessed.
5. Assemble sections, dedupe (first section wins), exclude seeds and the user's
   library ids, cap ~18 per section.
6. Insufficient history: Discover More uses a verified MovieBox discovery
   endpoint; if none can be verified for v1, that section is omitted rather than
   fabricated (to be confirmed before implementation).
7. Signed-out visitors: `/for-you` shows a glass sign-in prompt instead of the
   personalized sections; Discover More is not exposed to guests.

## Sections

- **Recommended for You** - seed: most recent favorite (or top-rated library
  item when there are no favorites).
- **Because You Watched** - seed: most recently watched title.
- **Similar to Your Favorites** - up to 3 favorites, round-robin merged.
- **Discover More** - only if a verified MovieBox discovery endpoint exists;
  otherwise omitted and documented as an upstream limitation.

## Caching and failure handling

- Bounded in-memory TTL cache (10 min) for upstream results keyed by
  `subjectId:page` and `title:type:year`, with a max entry count, plus
  single-flight request deduplication for concurrent identical keys. Note:
  Vercel instance memory is not shared across instances or deployments, so the
  cache is best-effort; refresh=1 skips reads but repopulates.
- Client-side memory cache per session; refresh button clears it.
- Upstream down / rate limited / invalid payload: affected section renders
  nothing and the page shows a small notice; cached results served when
  available; page never breaks.
- Upstream calls run sequentially and are bounded by the section caps (~18 per
  section): at most 4 MovieBox searches and 3 Recommend calls per page load,
  and one cached TMDB search per unique MovieBox title (shared in-process TTL
  cache). There is no separate hard TMDB call cap - the caps bound the work.

## Files (anticipated)

- `server/moviebox.ts` (new)
- `server/recommendations.ts` (new)
- `api/recommendations.ts` (new)
- `src/services/recommendations.ts` (new)
- `src/hooks/useRecommendations.ts` (new)
- `src/pages/ForYouPage.tsx` (replace TMDB suggestion rows)
- `src/pages/DetailPage.tsx` (replace the existing TMDB "Similar" row with
  MovieBox "More Like This", since TMDB recommendation endpoints are excluded)
- Reuse `CarouselRow` and existing cards unchanged.

## Environment variables

- None new required: server already has `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
  `TMDB_API_KEY`; optional `MOVIEBOX_API_HOST` override.
- No credentials ever reach the browser.

## Testing

- Unit: upstream payload parsing (fixtures), mapping, dedupe/exclusion, cache
  TTL, seed selection.
- API: mocked Supabase auth + fetch; 401 without token; per-user isolation;
  upstream failure returns section-level errors without breaking.
- Manual/browser: new user (§9.1), favorites user, history user, movie vs TV,
  watched exclusion, duplicates, pagination, failure handling, per-user
  isolation.
- Live integration against the real MovieBox upstream is REQUIRED before the
  feature is considered complete: verified Recommend response shape, Search
  payload and guest bootstrap. The architecture approval does not confirm the
  unofficial endpoints are operational.
- `pnpm exec tsc -b`, `pnpm build`, `pnpm test:mcp` remain green.

## Remaining upstream limitations

- Unofficial API: can change or block without notice; guest tokens may expire
  (one retry mitigates).
- Title -> subjectId matching is heuristic; misses fall back to the next seed.
- No TMDB ids in MovieBox results, so some items can't be mapped.
- Recommend is v1-only.
- No verified MovieBox discovery endpoint exists, so the Discover More section
  is omitted entirely rather than fabricated.
- Recommend has no pager in its response; page 2 is requested blind when a
  section is not yet full.
- The per-IP rate limit and upstream caches are in-memory per Vercel instance,
  so they are best-effort across instances and deployments.
- Live integration is covered by `tests/moviebox-live.test.ts` (requires
  `MOVIEBOX_LIVE=1` plus network access to the MovieBox hosts and TMDB). The
  Vercel function itself cannot be run locally on this Windows machine because
  `vercel dev` fails with EPERM symlink errors in the Vercel CLI builder cache;
  signed-in browser checks against the real function therefore remain manual
  verification on a machine where `vercel dev` works (or on a deployment).

## What is left to the builder

- Confirm the Recommend response shape, Search payload fields and guest
  bootstrap against the cloned v1 source (and a live call) before coding
  (never guess); verify whether any discovery endpoint exists for Discover
  More.
- Inspect `favorite_items`, `library_items`, `episode_progress` columns to pick
  seeds exactly.
- Decide the exact section caps/typography within the existing design system.
