# AssBox Rebrand & Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> NOTE: The user's brief explicitly commands direct in-place implementation ("Do not stop after creating a design proposal... make the actual changes, run the application checks, and finish the implementation"). Execution method is therefore supplied: native inline execution.

**Goal:** Transform the WatchBox Vite+React SPA into AssBox — full rebrand, cinematic-glass dark redesign, and technical SEO foundation — preserving all features, data, and API contracts.

**Architecture:** Vite 8 + React 18 CSR SPA, react-router-dom v7 with a centralized route table (`src/routes.tsx`), react-helmet-async head injection driven by `src/lib/seo.ts`, Supabase (auth + Postgres + RLS), Vercel serverless functions (`api/`), Tailwind 3.4 + shadcn HSL tokens in `src/index.css`. Brand constants become centralized in a new `src/lib/brand.ts`; all user-facing naming flows from it. Internal identifiers (`__WATCHBOX_CONFIG__` global, `watchbox_embed_provider` localStorage key, `watchbox_*` MCP tool names) are preserved for backward compatibility — tests assert them.

**Tech Stack:** Vite, React 18, TypeScript 5.9, Tailwind 3.4, react-helmet-async, Supabase, pnpm.

**Spec:** User brief of 2026-12-15 (AssBox rebrand spec, this conversation) + audit answers: domain `https://assbox.vercel.app`, legal email placeholders `support@assbox.app` / `privacy@assbox.app`.

## Audit Findings (Phase 1 — complete)

- **Framework:** Vite 8 + React 18 SPA (CSR), TS 5.9, pnpm 12.4.2 workspace. Package name `miaoda-react-admin` (safe to rename).
- **Routing:** `src/routes.tsx` — 17 user routes (public) + 17 admin routes behind `AdminGuard`.
- **Auth:** Supabase (`src/contexts/AuthContext`, `src/lib/supabase/auth.ts`), OAuth providers, `/auth/callback`, `/oauth/consent`.
- **Data:** Supabase Postgres, 20 migrations; lib wrappers: library, watchlist, favorites, actorFavorites, episodeProgress, sections, recommendations, admin. Watch statuses: Watching/Completed/Dropped/Plan to Watch/On Hold; ratings + notes.
- **External APIs:** TMDB (`src/services/tmdb.ts`), image CDN image.tmdb.org.
- **SEO today:** `src/lib/seo.ts` (SITE_NAME/SITE_DESCRIPTION + generators: movie/tv/person/genre/home/static/noindex), `PageMeta.tsx` (Helmet), static defaults in `index.html`, `public/robots.txt` (points to watchbox.app), `public/sitemap.xml` (watchbox.app). **`/images/og-fallback.jpg` is referenced but does not exist — must be created.**
- **Design tokens:** `src/index.css` shadcn HSL vars; current accent is cyan (#22d3ee / cyan-*, ~31 files) + blue primary. Dynamic per-hero theme vars `--theme-*` (JS-driven, keep).
- **Logo:** old assets at `public/images/logo/` (`logo-glass.png` used by Navbar/Footer/Login/AdminLayout). New AssBox glass icon already copied to `public/brand/assbox-icon.png` (1232×1277, from user's supplied file).
- **PWA:** none today (devDep generator unused). Add minimal `manifest.webmanifest`.
- **Branding surface (user-facing):** index.html, seo.ts, Navbar, Footer, LoginPage, AdminLayout, AboutPage, McpPage, OAuthConsentPage, DiscoverPage, SearchPage, Privacy/Terms/UserAgreement pages + `src/data/legalDocs.ts`, OnboardingPage, `lib/supabase/client.ts` error, `lib/navigation-security.ts` console warnings, AdminSettingsPage, LegalShell, PageLoader (in routes.tsx), package.json, README.md, robots.txt, sitemap.xml.
- **Internal identifiers (DO NOT rename):** `window.__WATCHBOX_CONFIG__` (asserted by `tests/vercel-api.test.ts`), `watchbox_embed_provider` (localStorage, asserted by `tests/media-player-modal.test.tsx`), `watchbox_*` MCP tool names + `service: 'watchbox'` health payload (asserted by `tests/mcp.test.ts`, `tests/vercel-api.test.ts`), Supabase env var names, TMDB integration names. `WatchboxBrowserConfig` TS interface may keep its name (internal type alias).
- **Pre-existing uncommitted changes:** package.json/pnpm-workspace.yaml dependency bumps — leave untouched, do not commit.

## Global Constraints

- Brand name exactly "AssBox"; wordmark rendered as typography, icon is the supplied PNG only — no CSS recreation, no text-in-logo, no distortion/recolor.
- Primary title: "AssBox — Movies & TV Shows". Homepage description: "Discover movies and TV shows, explore entertainment, and organize your personal watchlist with AssBox."
- Tagline: "Your Watchlist. Your Rules."
- Palette: near-black/charcoal surfaces, white/soft-gray text, restrained silver/chrome accent. Remove cyan neon accents. No new heavy deps.
- No fabricated statistics/ratings in structured data. Private pages stay noindex.
- Domain: `https://assbox.vercel.app` for canonical/robots/sitemap. No domain purchase or production DNS changes.
- Preserve `__WATCHBOX_CONFIG__`, `watchbox_embed_provider`, `watchbox_*` tool names, all API contracts, all DB schemas.
- Existing uncommitted dependency bumps must not be committed by this work.

## Review Focus

- Old logo path `/images/logo/logo-glass.png` referenced from 4 components + legal/auth contexts — grep-verify zero references remain after swap.
- Cyan accent classes scattered across ~31 files — sweep by grep, verify zero `cyan-` utilities remain in `src/**/*.{ts,tsx}`.
- Fallback OG image referenced in index.html + seo.ts but missing on disk — verify file exists after Task 3 and build copies it.
- Test-suite assertions on `__WATCHBOX_CONFIG__` / `watchbox_embed_provider` / `watchbox_*` tools — run vitest suites; any rename here is a regression.
- robots.txt/sitemap.xml domain consistency with canonical URLs (`assbox.vercel.app`) — string-verify all three after edits.

---

### Task 1: Centralized brand config + SEO copy

**Files:** Create `src/lib/brand.ts`; Modify `src/lib/seo.ts`.
**Interfaces:** Produces `BRAND = { name: 'AssBox', tagline: 'Your Watchlist. Your Rules.', description, supportEmail, privacyEmail, serviceUrl, logo: '/brand/assbox-icon.png', ogImage: '/images/og-fallback.jpg' }` consumed by seo.ts and UI components.

- [x] Step 1: Create `src/lib/brand.ts` with the constants above (no secrets).
- [x] Step 2: seo.ts — import BRAND; `SITE_NAME = BRAND.name`; new SITE_DESCRIPTION (spec copy); homepage title `${SITE_NAME} — Movies & TV Shows`; genre description de-hardcoded; header comment updated.
- [x] Step 3: `pnpm build` type-checks (`tsc -b` runs as part of build).

### Task 2: HTML shell, metadata, favicon, PWA manifest

**Files:** Modify `index.html`, `vercel.json` (CSP only if required); Create `public/manifest.webmanifest`, `public/brand/favicon.png`, `public/brand/apple-touch-icon.png`, `public/images/og-fallback.jpg`.

- [x] Step 1: Generate favicon.png (256×256), apple-touch-icon.png (180×180) from `public/brand/assbox-icon.png` via System.Drawing (contain, transparent).
- [x] Step 2: Compose og-fallback.jpg 1200×630: near-black `#050505` background, glass icon left, "AssBox" white Segoe UI bold + tagline silver (GDI+). Spec: social preview ≠ bare icon.
- [x] Step 3: index.html — title "AssBox — Movies & TV Shows", spec description, og:site_name AssBox, favicon → `/brand/favicon.png`, apple-touch-icon link, theme-color `#050505`, preconnect `fonts.googleapis.com`/`fonts.gstatic.com`/`image.tmdb.org`, manifest link, twitter:title/description updated. Keep `__WATCHBOX_CONFIG__` script, GA/consent scripts untouched.
- [x] Step 4: manifest.webmanifest — name/short_name AssBox, description, theme/background `#050505`, icons 192/512 (generate from assbox-icon.png into `public/brand/`).
- [x] Step 5: Verify CSP in vercel.json doesn't block manifest/icons (img-src 'self' covers it; manifest-src 'self' already present).

### Task 3: Design system — silver/chrome accent + cinematic near-black

**Files:** Modify `src/index.css`, `tailwind.config.js` (only if a token needs registering), `src/routes.tsx` (PageLoader bg).

- [x] Step 1: index.css — header comment → AssBox; tokens: `--primary` → silver `210 12% 82%`, `--primary-foreground` near-black, `--ring` → `210 12% 70%`, `--accent` → `210 10% 22%` + `--accent-foreground` white, `--sidebar-primary`/`--sidebar-ring` silver, `--gradient-primary` → chrome `linear-gradient(135deg,#e8edf2,#9aa7b4)`, chart colors desaturated silver-family, keep `--theme-*` dynamic system + `--radius` 0.5rem.
- [x] Step 2: PageLoader background `hsl(189,80%,4%)` → `hsl(220 10% 4%)`.
- [x] Step 3: Build passes; visually check tokens compile (tailwind build in lint script).

### Task 4: Logo + wordmark integration

**Files:** Modify `src/components/layouts/Navbar.tsx`, `Footer.tsx`, `src/pages/LoginPage.tsx`, `src/components/admin/AdminLayout.tsx`.

- [x] Step 1: All four swap `img src` → `/brand/assbox-icon.png`, alt → "AssBox" (add width/height attrs to prevent CLS).
- [x] Step 2: Wordmark text "AssBox" typographic next to icon (Navbar brand cluster, Footer brand block, AdminLayout header); Footer tagline → "Your Watchlist. Your Rules."; Footer copyright "© {year} AssBox."
- [x] Step 3: Navbar/footer cyan classes → silver/neutral (part of Task 5 sweep if easier).

### Task 5: Cyan → silver sweep across src

**Files:** ~31 files using `cyan` classes or hardcoded cyan hex (grep list captured at execution).

- [x] Step 1: `grep -i "cyan" src/**/*.{ts,tsx}` → for each: text-cyan-* → slate-200/300 or white/α; border-cyan-* → white/12–20; bg cyan tints → white/8–12; drop-shadows/gradients cyan → neutral. Navbar active color `#22d3ee` → `#e2e8f0` (silver). ProfileBadge cyan borders/gradient → silver. Keep semantic colors (red heart, yellow star) untouched.
- [x] Step 2: `grep -i "cyan" src/` returns only intentional/none; build passes.

### Task 6: Page-level branding sweep

**Files:** AboutPage, McpPage, OAuthConsentPage, DiscoverPage, SearchPage, OnboardingPage, PrivacyPage, TermsPage, UserAgreementPage, `src/data/legalDocs.ts`, `src/components/legal/LegalShell.tsx`, `src/lib/supabase/client.ts`, `src/lib/navigation-security.ts`, `src/pages/admin/AdminSettingsPage.tsx`, `src/lib/safe-return-path.ts` (`watchbox.invalid` → `assbox.invalid`), `src/lib/runtime-config.ts` (comment only), `package.json` (name → `assbox`), README.md (brand + tagline), `src/data/legalDocs.ts` (WatchBox→AssBox prose; `watchbox.app`→`assbox.vercel.app`; emails→`support@assbox.app`/`privacy@assbox.app`).

- [x] Step 1: Apply renames per file. Import BRAND constants where a component renders the name (avoid stringly-typed drift where practical).
- [x] Step 2: Legal docs: brand name swap in prose; keep legal substance intact.
- [x] Step 3: Grep `WatchBox|Watchbox|watchbox` across src/, index.html, public/*.txt, public/*.xml, README.md → remaining hits must be only: internal identifiers (config global, LS key, tool names), docs/mcp internal docs, .superpowers history. User-facing surfaces clean.

### Task 7: SEO infrastructure

**Files:** Modify `public/robots.txt`, `public/sitemap.xml`; seo.ts homepage generator (Task 1 already), PageMeta (verify no change needed).

- [x] Step 1: robots.txt — Sitemap: `https://assbox.vercel.app/sitemap.xml`; keep Disallow: /library, /stats, /onboarding, /auth/, /login, /admin/, filter params; Allow public discovery pages.
- [x] Step 2: sitemap.xml — 4 core locs → assbox.vercel.app; keep discovery-through-internal-links comment.
- [x] Step 3: Add `Organization` node into homepage WebSite JSON-LD (sameAs omitted — no real socials; only real properties).
- [x] Step 4: Performance: HeroBanner first-backdrop `fetchPriority="high"`; MovieCard imgs `loading="lazy" decoding="async"`; verify poster/backdrop containers fix aspect ratio (CLS).
- [x] Step 5: Validate sitemap XML well-formed + robots syntax + manifest JSON parses.

### Task 8: Docs & MCP surface branding (careful)

**Files:** Modify README.md headline/description; docs/MCP_SETUP.md, docs/chatgpt-actions-openapi.json title/description strings (display names only — keep tool names, endpoint paths, env var names); leave `docs/superpowers/**` history untouched.

- [x] Step 1: Display-name renames only in docs; no identifier changes.
- [x] Step 2: `server/mcp-server` tool descriptions mentioning "Watchbox library" in user-facing tool descriptions → may rename display prose, keep `watchbox_*` names + `service: 'watchbox'` payloads (tests).

### Task 9: QA + verification

- [x] Step 1: `pnpm build` — passes.
- [x] Step 2: `npx vitest run --config vitest.mcp.config.ts` + default unit tests — pass (mcp + vercel-api assert internal identifiers).
- [x] Step 3: Biome lint on changed files — no new errors.
- [x] Step 4: Grep audits: no `WatchBox` in user-facing src; no `cyan-` classes; no old logo path refs; robots/sitemap/canonical all assbox.vercel.app.
- [x] Step 5: `pnpm preview` (or vite preview) + curl / → 200 + correct `<title>`; spot-check a SPA route serves index.html.
- [x] Step 6: Final report to user (deliverable list, manual config items: DNS for assbox.vercel.app if unclaimed, GSC submission, real support emails).
