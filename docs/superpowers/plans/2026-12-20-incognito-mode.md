# Incognito Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A header toggle that stops AssBox from storing library entries and watch progress while it is on.

**Architecture:** A tiny framework-free store (`src/lib/incognito.ts`) holds the flag, mirrors it to sessionStorage, and notifies subscribers; a React hook wraps it with `useSyncExternalStore`. The gate lives at the storage layer (playback progress, episode progress, library API), so every current and future caller is covered. UI reads the hook for the toggle, badge and "nothing was saved" toasts.

**Tech Stack:** React 18 + TypeScript, Vite, Vitest + Testing Library (jsdom), sonner toasts, lucide-react icons.

**Spec:** `docs/superpowers/specs/2026-12-20-incognito-mode-design.md`

## Global Constraints

- Incognito state lives in sessionStorage under key `assbox_incognito` (value `'1'` when on) so it survives reloads but resets per tab.
- While incognito: no writes to playback progress, episode progress, or library items. Reads and removals stay allowed.
- Gates read the flag at call time (`isIncognito()`), never a value captured at mount.
- Explicit blocked actions show a toast: `Incognito is on - nothing was saved`.
- The toggle is visible at every breakpoint in the Navbar header.
- Tests run with `npx vitest run <file>`; typecheck with `npx tsgo -p tsconfig.check.json`.

## Review Focus

- Closing the player while incognito: `flushProgress` runs on close and must write nothing.
- Toggling incognito mid-playback: writes must stop immediately (call-time check, not a captured closure).
- Page reload with incognito on: state must survive via sessionStorage.
- sessionStorage unavailable (privacy settings): the store must not throw and defaults to off.
- "Start over" in the player while incognito: must not erase previously saved resume progress.

---

### Task 1: Incognito store and hook

**Files:**
- Create: `src/lib/incognito.ts`
- Create: `src/hooks/useIncognito.ts`
- Test: `tests/incognito-init.test.ts`
- Test: `tests/incognito-store.test.ts`
- Test: `tests/incognito-hook.test.tsx`

**Interfaces:**
- Produces: `isIncognito(): boolean`, `setIncognitoEnabled(next: boolean): void`, `subscribeIncognito(listener: () => void): () => void` from `@/lib/incognito`; `useIncognito(): { enabled: boolean; setEnabled: (next: boolean) => void; toggle: () => void }` from `@/hooks/useIncognito`.

- [ ] **Step 1: Write the failing init test** in `tests/incognito-init.test.ts`

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('incognito store initialisation', () => {
  beforeEach(() => { vi.resetModules(); sessionStorage.clear(); });

  it('defaults to off', async () => {
    const { isIncognito } = await import('@/lib/incognito');
    expect(isIncognito()).toBe(false);
  });

  it('restores the on state from sessionStorage', async () => {
    sessionStorage.setItem('assbox_incognito', '1');
    const { isIncognito } = await import('@/lib/incognito');
    expect(isIncognito()).toBe(true);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/incognito-init.test.ts`
Expected: FAIL - cannot resolve `@/lib/incognito`.

- [ ] **Step 3: Implement `src/lib/incognito.ts`**

```ts
const STORAGE_KEY = 'assbox_incognito';

function readInitial(): boolean {
  try { return sessionStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
}

let enabled = readInitial();
const listeners = new Set<() => void>();

export function isIncognito(): boolean { return enabled; }

export function setIncognitoEnabled(next: boolean): void {
  if (enabled === next) return;
  enabled = next;
  try {
    if (next) sessionStorage.setItem(STORAGE_KEY, '1');
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch { /* storage unavailable */ }
  for (const listener of listeners) listener();
}

export function subscribeIncognito(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
```

- [ ] **Step 4: Run the init test to verify it passes**

Run: `npx vitest run tests/incognito-init.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Write the failing store test** in `tests/incognito-store.test.ts`

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isIncognito, setIncognitoEnabled, subscribeIncognito } from '@/lib/incognito';

beforeEach(() => { setIncognitoEnabled(false); sessionStorage.clear(); });

describe('incognito store', () => {
  it('toggles and persists to sessionStorage', () => {
    setIncognitoEnabled(true);
    expect(isIncognito()).toBe(true);
    expect(sessionStorage.getItem('assbox_incognito')).toBe('1');
    setIncognitoEnabled(false);
    expect(isIncognito()).toBe(false);
    expect(sessionStorage.getItem('assbox_incognito')).toBeNull();
  });

  it('notifies subscribers only on change and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeIncognito(listener);
    setIncognitoEnabled(true);
    setIncognitoEnabled(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setIncognitoEnabled(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 6: Run it to verify it passes** (store already implements this)

Run: `npx vitest run tests/incognito-store.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: Write the failing hook test** in `tests/incognito-hook.test.tsx`

```tsx
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setIncognitoEnabled } from '@/lib/incognito';
import { useIncognito } from '@/hooks/useIncognito';

beforeEach(() => setIncognitoEnabled(false));

describe('useIncognito', () => {
  it('exposes and toggles the enabled state', () => {
    const { result } = renderHook(() => useIncognito());
    expect(result.current.enabled).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.enabled).toBe(true);
    act(() => result.current.setEnabled(false));
    expect(result.current.enabled).toBe(false);
  });
});
```

- [ ] **Step 8: Run it to verify it fails**

Run: `npx vitest run tests/incognito-hook.test.tsx`
Expected: FAIL - cannot resolve `@/hooks/useIncognito`.

- [ ] **Step 9: Implement `src/hooks/useIncognito.ts`**

```ts
import { useCallback, useSyncExternalStore } from 'react';
import { isIncognito, setIncognitoEnabled, subscribeIncognito } from '@/lib/incognito';

export function useIncognito() {
  const enabled = useSyncExternalStore(subscribeIncognito, isIncognito, isIncognito);
  const setEnabled = useCallback((next: boolean) => setIncognitoEnabled(next), []);
  const toggle = useCallback(() => setIncognitoEnabled(!isIncognito()), []);
  return { enabled, setEnabled, toggle };
}
```

- [ ] **Step 10: Run the hook test to verify it passes**

Run: `npx vitest run tests/incognito-hook.test.tsx`
Expected: PASS (1 test).

- [ ] **Step 11: Commit**

```bash
git add src/lib/incognito.ts src/hooks/useIncognito.ts tests/incognito-init.test.ts tests/incognito-store.test.ts tests/incognito-hook.test.tsx
git commit -m "feat(incognito): add incognito store and hook"
```

---

### Task 2: Gate storage layers

**Files:**
- Modify: `src/hooks/usePlaybackProgress.ts` (`write`, `clearMovieProgress`)
- Modify: `src/lib/supabase/library.ts` (`addToLibrary`, `updateLibraryStatus`, `updateLibraryNoteRating`)
- Modify: `src/lib/supabase/episodeProgress.ts` (`markEpisodeWatched`, `saveEpisodePosition`)
- Test: `tests/incognito-gates.test.ts`

**Interfaces:**
- Consumes: `isIncognito()` from Task 1.
- Produces: every gated function keeps its exact current signature and silently no-ops while incognito.

- [ ] **Step 1: Write the failing gates test** in `tests/incognito-gates.test.ts`

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: vi.fn(async () => ({ data: { session: { user: { id: 'user-1' } } } })) },
    from: vi.fn(),
  },
}));

import { supabase } from '@/lib/supabase/client';
import { setIncognitoEnabled } from '@/lib/incognito';
import { getMovieProgress, saveMovieProgress } from '@/hooks/usePlaybackProgress';
import { addToLibrary } from '@/lib/supabase/library';
import { markEpisodeWatched } from '@/lib/supabase/episodeProgress';

const fromMock = vi.mocked(supabase.from);

const payload = {
  tmdb_id: 42, media_type: 'movie' as const, title: 'Fixture',
  poster_path: null, backdrop_path: null, vote_average: 7,
  release_date: '2026-01-01', status: 'Watching' as const, note: null, user_rating: null,
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  setIncognitoEnabled(false);
  fromMock.mockReset();
  fromMock.mockReturnValue({ upsert: vi.fn(async () => ({ error: null })) } as never);
});

describe('incognito gates', () => {
  it('does not persist playback progress while incognito', () => {
    setIncognitoEnabled(true);
    saveMovieProgress(42, 120, 600);
    expect(localStorage.getItem('progress_movie_42')).toBeNull();
    expect(getMovieProgress(42)).toBeNull();
  });

  it('persists playback progress when incognito is off', () => {
    saveMovieProgress(42, 120, 600);
    expect(getMovieProgress(42)).toMatchObject({ positionSecs: 120, durationSecs: 600 });
  });

  it('does not write library items while incognito', async () => {
    setIncognitoEnabled(true);
    await addToLibrary(payload);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('writes library items when incognito is off', async () => {
    await addToLibrary(payload);
    expect(fromMock).toHaveBeenCalledWith('library_items');
  });

  it('does not write episode progress while incognito', async () => {
    setIncognitoEnabled(true);
    await markEpisodeWatched(7, 1, 1);
    expect(fromMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/incognito-gates.test.ts`
Expected: FAIL on the incognito cases (writes still happen).

- [ ] **Step 3: Gate `src/hooks/usePlaybackProgress.ts`**

Add `import { isIncognito } from '@/lib/incognito';` at the top. Make `write` start with `if (isIncognito()) return;` and make `clearMovieProgress` start with the same guard.

- [ ] **Step 4: Gate `src/lib/supabase/library.ts`**

Add `import { isIncognito } from '@/lib/incognito';` at the top. Make `addToLibrary`, `updateLibraryStatus` and `updateLibraryNoteRating` start with `if (isIncognito()) return;`. Leave `getLibrary`, `getLibraryItem` and `removeFromLibrary` untouched.

- [ ] **Step 5: Gate `src/lib/supabase/episodeProgress.ts`**

Add `import { isIncognito } from '@/lib/incognito';` at the top. Make `markEpisodeWatched` and `saveEpisodePosition` start with `if (isIncognito()) return;`. Leave the read functions untouched.

- [ ] **Step 6: Run the gates test to verify it passes**

Run: `npx vitest run tests/incognito-gates.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 7: Commit**

```bash
git add src/hooks/usePlaybackProgress.ts src/lib/supabase/library.ts src/lib/supabase/episodeProgress.ts tests/incognito-gates.test.ts
git commit -m "feat(incognito): stop storing progress and library writes while incognito"
```

---

### Task 3: Header toggle

**Files:**
- Modify: `src/components/layouts/Navbar.tsx`

**Interfaces:**
- Consumes: `useIncognito()` from Task 1.

- [ ] **Step 1: Add the toggle to the header right actions**

In `Navbar` (right actions `div`, before the Search `GlassIconButton`):

```tsx
<GlassIconButton
  onClick={() => {
    const next = !enabled;
    toggle();
    toast.success(next ? 'Incognito on - nothing will be saved' : 'Incognito off');
  }}
  size={36}
  active={enabled}
  aria-label="Incognito mode"
  aria-pressed={enabled}
  title="Incognito mode"
>
  <VenetianMask className="w-4 h-4" />
</GlassIconButton>
```

Imports: `VenetianMask` from `lucide-react`; `useIncognito` from `@/hooks/useIncognito`; inside `Navbar`: `const { enabled, toggle } = useIncognito();`. `toast` is already imported in this file.

- [ ] **Step 2: Verify the app compiles and the toggle renders**

Run: `npx tsgo -p tsconfig.check.json`
Expected: no new errors from `Navbar.tsx`.

- [ ] **Step 3: Commit**

```bash
git add src/components/layouts/Navbar.tsx
git commit -m "feat(incognito): add header toggle"
```

---

### Task 4: Player badge

**Files:**
- Modify: `src/components/movie/MediaPlayerModal.tsx`

**Interfaces:**
- Consumes: `useIncognito()` from Task 1.

- [ ] **Step 1: Show an Incognito badge in the player top bar**

In `MediaPlayerModal`: `const { enabled: incognito } = useIncognito();`. In the top bar's left info block, after the S/E span:

```tsx
{incognito && (
  <span
    className="shrink-0 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
    style={{ color: 'rgb(196,181,253)', background: 'rgba(139,92,246,0.15)', border: '1px solid rgba(139,92,246,0.35)' }}
  >
    <VenetianMask className="w-3 h-3" /> Incognito
  </span>
)}
```

Import `VenetianMask` from `lucide-react` (extend the existing import).

- [ ] **Step 2: Verify it compiles**

Run: `npx tsgo -p tsconfig.check.json`
Expected: no new errors from `MediaPlayerModal.tsx`.

- [ ] **Step 3: Run the existing player tests**

Run: `npx vitest run tests/media-player-modal.test.tsx tests/player-tracking.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/components/movie/MediaPlayerModal.tsx
git commit -m "feat(incognito): show incognito badge in the player"
```

---

### Task 5: Suppress auto-saves and toast blocked explicit actions

**Files:**
- Modify: `src/pages/DetailPage.tsx`
- Modify: `src/components/tv/EpisodesSection.tsx`

**Interfaces:**
- Consumes: `isIncognito()` from Task 1.

- [ ] **Step 1: DetailPage - auto-add on play start**

At the top of `handlePlayStart` add `if (isIncognito()) return;` (before the `user` check). Import `isIncognito` from `@/lib/incognito`.

- [ ] **Step 2: DetailPage - FavoriteButton auto "Plan to Watch"**

In `FavoriteButton.handleToggle`, wrap the auto-add block (`const existing = await getLibraryItem...` through the `toast.success('Added to Plan to Watch')`) in `if (!isIncognito()) { ... }`.

- [ ] **Step 3: DetailPage - LibraryRow explicit actions**

In `LibraryRow.handleAdd`, first line: `if (isIncognito()) { toast.info('Incognito is on - nothing was saved'); return; }`. In the status picker button (`onClick={() => { void changeStatus(s); setPickerOpen(false); }}`) change to:

```tsx
onClick={() => {
  if (isIncognito()) { toast.info('Incognito is on - nothing was saved'); }
  else { void changeStatus(s); }
  setPickerOpen(false);
}}
```

- [ ] **Step 4: DetailPage - notes save**

In `OverviewNotesCard.handleBlur`, after the `if (!item) return;` line: `if (isIncognito()) { toast.info('Incognito is on - nothing was saved'); return; }`.

- [ ] **Step 5: EpisodesSection - mark watched**

In `handleMarkWatched`, after `if (!user) return;`: `if (isIncognito()) { toast.info('Incognito is on - nothing was saved'); return; }`. Import `toast` from `sonner` if missing, and `isIncognito` from `@/lib/incognito`.

- [ ] **Step 6: Verify**

Run: `npx tsgo -p tsconfig.check.json` then `npx vitest run tests/episode-nav.test.ts tests/media-player-modal.test.tsx`
Expected: typecheck clean; tests PASS.

- [ ] **Step 7: Commit**

```bash
git add src/pages/DetailPage.tsx src/components/tv/EpisodesSection.tsx
git commit -m "feat(incognito): block explicit saves with feedback"
```

---

### Task 6: Full verification

- [ ] **Step 1: Run the whole suite**

Run: `npx vitest run`
Expected: all tests PASS.

- [ ] **Step 2: Typecheck**

Run: `npx tsgo -p tsconfig.check.json`
Expected: no errors.

- [ ] **Step 3: Manual smoke (dev server)**

Run `npm run dev`, then: toggle Incognito on in the header; open a title and play it; confirm no entry appears in Library and the player shows the badge; close and reopen the player to confirm no resume was saved; toggle off and play again to confirm progress and library auto-add return.
