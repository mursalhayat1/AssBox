# Targeted Anti-Redirect Protection for NxSha and ScreenScape Players

Date: 2026-12-19
Status: awaiting approval

## Intent

Clicking anywhere inside the NxSha and ScreenScape embedded players sometimes opens
unwanted advertising tabs. We want to remove every browser capability those embeds could
use to open tabs or hijack the AssBox parent, while keeping normal playback working. Only
these two providers are affected; every other provider keeps its current iframe
configuration.

## Current state (verified in the repo)

- Both integrations live in `src/lib/embed-providers.ts`:
  - `nxsha` -> `https://nxsha.space`, embed URLs `/embed/movie/<tmdb>?color=...` and
    `/embed/tv/<tmdb>/<s>/<e>?color=...`
  - `screenscape` -> `https://screenscape.me`, embed URL `/embed?tmdb=...&type=...`
  - No subdomains are used by either integration today.
- The single shared `<iframe>` is rendered in `src/components/movie/MediaPlayerModal.tsx`
  (around line 678). It already carries a provider-keyed sandbox for exactly these two
  providers (`allow-scripts allow-same-origin allow-presentation`, added in commit
  8509cb2) and `allow="autoplay; fullscreen *; picture-in-picture; encrypted-media"`.
- `src/lib/navigation-security.ts` validates provider URLs by exact origin
  (`validateProviderUrl`), and the app-wide CSP `frame-src` in `vercel.json` already
  restricts frames to the provider origins. Both are out of scope for this change.
- Earlier design docs record that a shared sandbox was once removed because VidRift's
  docs say sandbox breaks its playback. That is why the sandbox stays scoped to NxSha and
  ScreenScape only.

## Why

Popunder/click-under ad tabs are opened by the third-party player document via
`window.open`, top navigation, or modal tricks. The parent app cannot intercept clicks
inside a cross-origin iframe, but the iframe's sandbox flags are enforced by the browser
on that document regardless of its origin - so default-deny is the reliable lever.

## Goals

- For NxSha and ScreenScape only: deny popups, popups-to-escape-sandbox, top navigation,
  modals, downloads, forms, pointer lock and other unneeded capabilities.
- Preserve playback: video, play/pause, seeking, fullscreen, picture-in-picture,
  subtitles, autoplay where supported, streaming requests, player initialization.
- Centralize the provider protection configuration; match by exact hostname and
  legitimate subdomains, never substrings.
- Keep every other provider byte-for-byte unchanged in behavior.

## Non-goals

- Removing advertisements rendered *inside* the player page. This is not technically
  possible from the parent: the iframe is cross-origin and opaque, and filtering its
  requests would require a proxy or a browser extension, both out of scope. We only
  remove the capabilities ads abuse to open tabs (clearly distinguished in reporting).
- Changing the global CSP, navigation protection, or any other provider.
- Proxying third-party video traffic.

## Anti-goals (a change that does these is a failure even if tests pass)

- Breaking playback for either provider.
- Weakening any protection globally (e.g. applying the sandbox to all providers).
- Matching lookalike hosts such as `nxsha.space.evil.com` or `evilnxsha.space`.
- Claiming complete ad removal.

## Approaches considered

1. **Focused protection module (chosen).** New `src/lib/player-protection.ts` maps a
   hostname to a protection config (sandbox, `allow`, referrer policy) and exposes
   `getPlayerProtection(embedUrl)`. `MediaPlayerModal` consumes it for the iframe.
   Keeps frame security separate from embed URL building, and keys protection off the
   URL host exactly as the task requires.
2. Extend `ProviderConfig` in `embed-providers.ts` with protection fields. Fewer files,
   but mixes URL building with frame security and keys protection off the provider id
   rather than the iframe URL host. Rejected.

Also rejected: parent-window click listeners (cannot see into a cross-origin iframe and
explicitly disallowed), the experimental iframe `csp` attribute (Chromium-only, would
require enumerating every resource the players legitimately load - high playback-break
risk for no maintainable gain), and any proxy or extension-based filtering (out of scope).

## Design

### `src/lib/player-protection.ts`

```ts
export interface PlayerProtection {
  sandbox: string;
  allow: string;
  referrerPolicy: ReferrerPolicy;
}

const PLAYER_SANDBOX = 'allow-scripts allow-same-origin allow-presentation';
const PLAYER_ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media';

const PROTECTED_HOSTS: ReadonlyArray<[domain: string, protection: PlayerProtection]> = [
  ['nxsha.space', { sandbox: PLAYER_SANDBOX, allow: PLAYER_ALLOW, referrerPolicy: 'no-referrer' }],
  ['screenscape.me', { sandbox: PLAYER_SANDBOX, allow: PLAYER_ALLOW, referrerPolicy: 'origin' }],
];

export function getPlayerProtection(embedUrl: string): PlayerProtection | null
```

- Parses the URL; returns `null` for invalid URLs or anything that is not `https:`.
- Hostname matching: `hostname === domain || hostname.endsWith('.' + domain)` after
  lowercasing the parsed hostname. This accepts legitimate subdomains
  (`player.nxsha.space`) and rejects lookalikes (`nxsha.space.evil.com`,
  `evilnxsha.space`, `nxsha-space.com`).
- Referrer policies are copied from today's values for these providers
  (ScreenScape `origin`, NxSha `no-referrer`) so this change alters nothing but the
  `allow` tightening below.

### Sandbox policy and why

`allow-scripts allow-same-origin allow-presentation`, everything else denied:

- `allow-scripts`: required - the player is a JavaScript app.
- `allow-same-origin`: required for the player's own storage/streaming; the embedded
  document is cross-origin, so it cannot use the pair to remove its own sandbox.
- `allow-presentation`: keeps casting/AirPlay working.
- Denied by default and intentionally: `allow-popups`,
  `allow-popups-to-escape-sandbox` (the popunder vector), `allow-top-navigation*`
  (redirect hijack), `allow-modals` (alert ads), `allow-downloads`, `allow-forms`,
  `allow-pointer-lock`, `allow-storage-access-by-user-activation`.

### `MediaPlayerModal.tsx`

```tsx
const protection = getPlayerProtection(baseEmbedUrl);
// ...
allow={protection?.allow ?? 'autoplay; fullscreen *; picture-in-picture; encrypted-media'}
sandbox={protection?.sandbox}
referrerPolicy={protection?.referrerPolicy ?? (provider === 'vidrift' ? 'strict-origin-when-cross-origin' : 'no-referrer')}
```

- For protected providers `allow` loses the `fullscreen *` wildcard (plain `fullscreen`
  still covers the player going fullscreen; the wildcard only grants nested frames).
  If browser testing shows fullscreen regresses, we restore the wildcard for the
  protected providers - the smallest exception, decided by evidence.
- All other providers keep today's exact attributes: no sandbox, wildcard allow, and
  their existing referrer policies.

## Testing

- New `tests/player-protection.test.ts` (unit): exact host match for both providers,
  subdomain match, rejection of lookalikes/substring tricks, `http:` rejection, invalid
  URL rejection, `null` for every other provider origin, and config invariants (sandbox
  lacks popups/top-navigation/modals/downloads/forms; allow contains autoplay, fullscreen,
  picture-in-picture, encrypted-media; no `fullscreen *`).
- `tests/media-player-modal.test.tsx`: for both protected providers assert the iframe
  carries the config's sandbox/allow/referrer values; for the other six providers assert
  no sandbox, wildcard allow, and unchanged referrer policy.
- Real browser verification (both providers independently): click inside the player,
  play/pause, seek, fullscreen, subtitles, and count unwanted new tabs; also verify app
  navigation and one unchanged provider. Whatever the environment cannot verify (for
  example a provider being unreachable) will be reported by name rather than claimed.

## Remaining limitations

- Ads rendered inside the player remain; only ad-driven popups/navigation/modals/
  downloads are blocked.
- The sandbox is the strongest standard mechanism; a malicious player could still
  render ads in place.
- If a provider later needs a denied capability for playback, it will be added as the
  smallest documented exception - never by weakening other providers.
