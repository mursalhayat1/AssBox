# Targeted Anti-Redirect Protection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Centralize and apply hostname-keyed iframe protection (sandbox + tightened permissions) to the NxSha and ScreenScape players only, preserving playback.

**Architecture:** A new pure module `src/lib/player-protection.ts` matches an embed URL's hostname against protected domains (exact host or legitimate subdomain) and returns a protection config. The single shared iframe in `MediaPlayerModal.tsx` consumes it; every other provider falls back to today's attributes untouched.

**Tech Stack:** React 18, TypeScript, Vitest, Testing Library, in-app browser tools for cross-origin verification.

**Spec:** `docs/superpowers/specs/2026-12-19-anti-redirect-protection-design.md`

## Global Constraints

- Protection applies only to `nxsha.space` and `screenscape.me` (plus their legitimate subdomains). No other provider may change behavior.
- Do not modify the app-wide CSP in `vercel.json`, `src/lib/navigation-security.ts`, recommendation logic, TMDB or MovieBox integrations.
- No new dependencies.
- Match by exact hostname or `.<domain>` suffix - never substring/`includes` matching.
- Never grant `allow-popups`, `allow-popups-to-escape-sandbox`, `allow-top-navigation*`, or `allow-modals` to the protected players.
- Never weaken security globally to fix a provider-specific compatibility issue.
- Do not claim full ad removal: in-player ads cannot be blocked from the parent app.

## Review Focus

1. Lookalike host `https://nxsha.space.evil.com/` - must NOT match (a substring bug would match it).
2. Credentialed URL `https://user:pass@nxsha.space/` - must NOT match (defense in depth).
3. Mixed-case host `https://NXSHA.Space/embed/...` - MUST match (URL parser lowercases hostnames).
4. Removing the `fullscreen *` wildcard for the protected providers could regress fullscreen - verified in a real browser; restore the wildcard for protected providers only if it does.
5. Other six providers must keep no sandbox and the exact wildcard allow string `autoplay; fullscreen *; picture-in-picture; encrypted-media`.

---

### Task 1: Centralized protection config with hostname matching

**Files:**
- Create: `src/lib/player-protection.ts`
- Test: `tests/player-protection.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `interface PlayerProtection { sandbox: string; allow: string; referrerPolicy: ReferrerPolicy }`
  - `function getPlayerProtection(embedUrl: string): PlayerProtection | null`
  - `const PLAYER_SANDBOX = 'allow-scripts allow-same-origin allow-presentation'`
  - `const PLAYER_ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media'`

- [x] **Step 1: Write the failing tests**

Create `tests/player-protection.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { getPlayerProtection } from '../src/lib/player-protection';

const SANDBOX = 'allow-scripts allow-same-origin allow-presentation';

describe('getPlayerProtection', () => {
  it.each([
    ['https://nxsha.space/embed/movie/550?color=%23aab4c0', 'no-referrer'],
    ['https://screenscape.me/embed?tmdb=550&type=movie', 'origin'],
  ])('protects the exact provider origin %s', (url, referrerPolicy) => {
    const protection = getPlayerProtection(url);
    expect(protection).not.toBeNull();
    expect(protection?.sandbox).toBe(SANDBOX);
    expect(protection?.referrerPolicy).toBe(referrerPolicy);
  });

  it.each([
    'https://player.nxsha.space/embed/movie/550',
    'https://cdn.screenscape.me/embed?tmdb=550',
    'https://NXSHA.Space/embed/movie/550',
  ])('protects legitimate subdomains and case variants: %s', url => {
    expect(getPlayerProtection(url)).not.toBeNull();
  });

  it.each([
    'https://nxsha.space.evil.com/embed/movie/550',
    'https://evilnxsha.space/embed/movie/550',
    'https://nxsha-space.com/embed/movie/550',
    'https://notscreenscape.me/embed',
    'https://screenscape.me.example.org/embed',
    'https://user:pass@nxsha.space/embed/movie/550',
    'http://nxsha.space/embed/movie/550',
    'not a url',
    '',
  ])('does not protect lookalikes, credentialed, non-https or invalid URLs: %s', url => {
    expect(getPlayerProtection(url)).toBeNull();
  });

  it.each([
    'https://vidbolt.pro/movie/550',
    'https://cinextream.cc/api/embed/movie/550',
    'https://player.vidgold.net/embed/movie/550',
    'https://embed.vidrift.net/embed/movie/550',
    'https://player.vidmario.net/embed/movie/550',
    'https://vidqueen.st/embed/movie/550',
  ])('leaves other providers unprotected: %s', url => {
    expect(getPlayerProtection(url)).toBeNull();
  });

  it('denies ad-capable sandbox tokens and keeps playback permissions', () => {
    const protection = getPlayerProtection('https://nxsha.space/embed/movie/550');
    expect(protection).not.toBeNull();
    const sandbox = protection!.sandbox;
    for (const denied of [
      'allow-popups', 'allow-popups-to-escape-sandbox', 'allow-top-navigation',
      'allow-modals', 'allow-downloads', 'allow-forms', 'allow-pointer-lock',
      'allow-storage-access-by-user-activation',
    ]) {
      expect(sandbox).not.toContain(denied);
    }
    expect(protection!.allow).toBe('autoplay; fullscreen; picture-in-picture; encrypted-media');
    expect(protection!.allow).not.toContain('fullscreen *');
  });
});
```

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run tests/player-protection.test.ts`
Expected: FAIL - cannot resolve `../src/lib/player-protection`.

- [x] **Step 3: Implement `src/lib/player-protection.ts`**

```ts
export interface PlayerProtection {
  sandbox: string;
  allow: string;
  referrerPolicy: ReferrerPolicy;
}

// Scripts keep the player alive; same-origin keeps its storage/streaming working
// (cross-origin content cannot use the pair to escape the sandbox); presentation
// keeps casting. Everything else is denied by default - notably allow-popups,
// allow-popups-to-escape-sandbox, allow-top-navigation and allow-modals, which are
// the vectors click-under ads use to open unwanted tabs.
export const PLAYER_SANDBOX = 'allow-scripts allow-same-origin allow-presentation';
export const PLAYER_ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media';

const PROTECTED_HOSTS: ReadonlyArray<[string, PlayerProtection]> = [
  ['nxsha.space', { sandbox: PLAYER_SANDBOX, allow: PLAYER_ALLOW, referrerPolicy: 'no-referrer' }],
  ['screenscape.me', { sandbox: PLAYER_SANDBOX, allow: PLAYER_ALLOW, referrerPolicy: 'origin' }],
];

function matchesHost(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function getPlayerProtection(embedUrl: string): PlayerProtection | null {
  let url: URL;
  try {
    url = new URL(embedUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const hostname = url.hostname.toLowerCase();
  for (const [domain, protection] of PROTECTED_HOSTS) {
    if (matchesHost(hostname, domain)) return protection;
  }
  return null;
}
```

- [x] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run tests/player-protection.test.ts`
Expected: PASS (all tests).

- [x] **Step 5: Commit**

```bash
git add tests/player-protection.test.ts src/lib/player-protection.ts
git commit -m "feat(player): add centralized anti-redirect protection config"
```

---

### Task 2: Apply the config to the NxSha and ScreenScape iframe

**Files:**
- Modify: `src/components/movie/MediaPlayerModal.tsx` (iframe around line 678; import near top)
- Test: `tests/media-player-modal.test.tsx`

**Interfaces:**
- Consumes: `getPlayerProtection(embedUrl: string): PlayerProtection | null` from Task 1.
- Produces: nothing new - the iframe's rendered attributes.

- [x] **Step 1: Update the failing tests in `tests/media-player-modal.test.tsx`**

Replace the existing two-provider sandbox test (currently lines ~54-80, "sandboxes the %s player...") with:

```tsx
it.each([
  ['nxsha', 'no-referrer'],
  ['screenscape', 'origin'],
] as const)(
  'applies the centralized protection config to the %s player',
  (provider, referrerPolicy) => {
    storage.set('watchbox_embed_provider', provider);
    render(
      <MediaPlayerModal
        open
        onClose={vi.fn()}
        tmdbId={550}
        mediaType="movie"
        title="Test movie"
      />,
    );

    const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-presentation');
    expect(iframe.getAttribute('allow')).toBe('autoplay; fullscreen; picture-in-picture; encrypted-media');
    expect(iframe.getAttribute('referrerpolicy')).toBe(referrerPolicy);
    expect(iframe.hasAttribute('allowfullscreen')).toBe(true);
  },
);
```

In the six-provider test ("keeps the %s player iframe unrestricted..."), tighten the allow assertion to the exact unchanged string:

```tsx
expect(iframe.getAttribute('allow')).toBe('autoplay; fullscreen *; picture-in-picture; encrypted-media');
```

(Keep `expect(iframe.hasAttribute('sandbox')).toBe(false);` and the allowfullscreen assertion. The VidRift referrer test and the Cinextream switch test stay as they are.)

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run tests/media-player-modal.test.tsx`
Expected: FAIL - the two protected providers receive the wildcard allow string (`autoplay; fullscreen *; ...`) instead of the tightened one.

- [x] **Step 3: Wire the config into `MediaPlayerModal.tsx`**

Import near the existing `embed-providers` import:

```ts
import { getPlayerProtection } from '../../lib/player-protection';
```

Next to `const baseEmbedUrl = buildEmbedUrl(...)` (line ~111):

```ts
const protection = getPlayerProtection(baseEmbedUrl);
```

On the iframe (replace the current `allow`, `sandbox` and `referrerPolicy` props):

```tsx
allow={protection?.allow ?? 'autoplay; fullscreen *; picture-in-picture; encrypted-media'}
sandbox={protection?.sandbox}
referrerPolicy={protection?.referrerPolicy ?? (provider === 'vidrift' ? 'strict-origin-when-cross-origin' : 'no-referrer')}
```

Add a brief comment above the iframe props explaining that protection is hostname-keyed and applies only to NxSha/ScreenScape, all other providers keep the wildcard permissions.

- [x] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run tests/media-player-modal.test.tsx tests/player-protection.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/components/movie/MediaPlayerModal.tsx tests/media-player-modal.test.tsx
git commit -m "feat(player): apply protection config to NxSha and ScreenScape iframes"
```

---

### Task 3: Real browser verification of both providers

**Files:**
- No code changes expected. If fullscreen regresses for a protected provider, the only permitted code change is restoring `fullscreen *` inside that provider's protection entry in `src/lib/player-protection.ts` (smallest exception), with a comment and an updated unit test.

**Interfaces:**
- Consumes: the running app with the Task 2 build.
- Produces: a verification report in the final message (and plan checkboxes marked).

- [x] **Step 1: Start the dev server**

Run: `pnpm dev` (background), confirm the local URL from its output.

- [x] **Step 2: Open the app in the browser**

Using the browser tools, open the dev URL, navigate to a well-known movie's detail page (e.g. search a popular title), and open the player.

- [x] **Step 3: Verify NxSha**

Switch the embed provider to NxSha. Wait for the player to initialize, then:
- Record the browser tab/window count.
- Click several times in different spots inside the player area; record tab count again (expected: unchanged).
- Play, pause, seek (click the progress bar), enter/exit fullscreen, toggle subtitles if offered.
- Record console errors and failed network requests (especially streaming requests).

- [x] **Step 4: Verify ScreenScape**

Same checklist with the provider switched to ScreenScape.

- [x] **Step 5: Verify everything else is unchanged**

Switch to VidBolt and confirm the iframe has no sandbox in the DOM inspector and playback behaves as before; close the modal, navigate back, and confirm normal AssBox navigation has no new-tab or redirect behavior.

- [x] **Step 6: Record results honestly**

Write the per-provider results into the final report: popup-blocking outcome, each playback item (pass / not offered / not verified with reason), console errors, and blocked streaming requests. If a provider is unreachable or geo-blocked from this machine, mark it "not verified" by name - never claim it passed.

- [x] **Step 7: Run the project checks**

Run: `pnpm exec vitest run`, `pnpm exec tsgo -p tsconfig.check.json`, `pnpm exec biome lint src/lib/player-protection.ts src/components/movie/MediaPlayerModal.tsx tests/player-protection.test.ts tests/media-player-modal.test.tsx`
Expected: no new failures (the two pre-existing `tests/navigation-security.test.ts` CSP failures are unrelated and must be reported as pre-existing if still present).

- [x] **Step 8: Commit any compatibility exception (only if one was needed)**

```bash
git add src/lib/player-protection.ts tests/player-protection.test.ts
git commit -m "fix(player): restore fullscreen wildcard for protected providers"
```
