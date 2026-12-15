/**
 * AssBox — centralized brand configuration.
 *
 * Single source of truth for every user-facing brand string and asset path.
 * Change the brand here; the whole app follows.
 *
 * NOTE: internal technical identifiers are deliberately NOT part of the brand
 * surface (backward compatibility + test contracts):
 *   - `window.__WATCHBOX_CONFIG__` runtime-config global
 *   - `watchbox_embed_provider` localStorage key
 *   - Supabase env var names (VITE_SUPABASE_*, etc.)
 *   - `WATCHBOX_MCP_CLIENT_ID` local-dev env var
 *   - TS identifiers such as WatchboxConfig / WatchboxRepository /
 *     createWatchboxHttpServer
 *   - the legacy watchbox2.vercel.app origin (MCP now uses assbox.vercel.app;
 *     the Vercel project slug itself is still `watchbox`)
 */

export const BRAND = {
  /** Display brand name — wordmark, titles, metadata, legal prose. */
  name: 'AssBox',
  /** Brand tagline. */
  tagline: 'Your Watchlist. Your Rules.',
  /** Primary site description (homepage meta + og fallback copy). */
  description:
    'Your personal movie and TV show collection. Discover stories, track what you watch, organize your favorites, and manage your entertainment universe.',
  /** SEO/meta description (search-result snippet copy). */
  seoDescription:
    'Discover movies and TV shows, explore entertainment, and organize your personal watchlist with AssBox.',
  /** Canonical production origin (no trailing slash). */
  siteUrl: 'https://assbox.vercel.app',
  /** Contact addresses shown on legal pages. */
  supportEmail: 'support@assbox.app',
  privacyEmail: 'privacy@assbox.app',
  /** Brand icon (supplied transparent glass PNG — never recreate in CSS). */
  logo: '/brand/assbox-icon.png',
  /** 1200x630 social preview card (composed, not the bare icon). */
  ogImage: '/images/og-fallback.jpg',
} as const;

export type Brand = typeof BRAND;

/** Convenience accessor used where only the name is needed. */
export const brandName = BRAND.name;
