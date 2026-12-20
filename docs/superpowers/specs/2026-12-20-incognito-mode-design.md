# Incognito Mode

- **Date:** 2026-12-20
- **Status:** Approved in conversation

## Intent

A header toggle that puts AssBox into incognito: while it is on, nothing about what the user watches is stored - no library entries and no watch progress - so the Library and Continue Watching stay untouched.

## Goals

- Toggle in the header on desktop and mobile, clearly showing on/off state.
- While enabled: no library writes, no playback-progress writes (localStorage), no episode-progress writes (Supabase).
- Explicit save actions (Add to Library, status change, note/rating, Mark as watched) show a toast instead of silently doing nothing.
- Existing data stays readable: resume points still work; nothing new is written.
- Turning it off restores normal behavior. State is per browser tab.

## Non-goals

- Not a private/secure browsing mode: it does not hide traffic or clear existing history.
- Does not touch favorites themselves; only the automatic "Plan to Watch" library side effect is suppressed.
- Does not clear anything already saved.

## Approaches

1. Gate each call site (`DetailPage`, `MediaPlayerModal`, `EpisodesSection`). Rejected: easy to miss a caller, and future callers bypass it.
2. Gate at the storage layer (library API, episode progress, playback progress). **Chosen.**
3. Only block automatic tracking, keep explicit saves. The user was asked; the approved design blocks explicit saves too, with a toast.

## Design

- `src/lib/incognito.ts`: tiny store. Module flag initialized from sessionStorage key `assbox_incognito`; `isIncognito()`, `setIncognitoEnabled()`, `subscribe()`. sessionStorage survives reloads but resets when the tab closes.
- `src/hooks/useIncognito.ts`: React hook over the store (`useSyncExternalStore`) returning `{ enabled, toggle, setEnabled }`.
- Gates:
  - `src/hooks/usePlaybackProgress.ts`: `write()` and `clearMovieProgress()` no-op while incognito.
  - `src/lib/supabase/episodeProgress.ts`: `markEpisodeWatched`, `saveEpisodePosition` no-op.
  - `src/lib/supabase/library.ts`: `addToLibrary`, `updateLibraryStatus`, `updateLibraryNoteRating` no-op. Removal stays allowed (deleting records nothing).
- UI:
  - Navbar right actions: `GlassIconButton` with the `VenetianMask` lucide icon, `active` when on, aria-label/title "Incognito mode"; visible at every breakpoint.
  - `MediaPlayerModal` top bar: small "Incognito" badge while enabled.
  - Explicit library actions: toast "Incognito is on - nothing was saved".
- Tests: store persistence and notification; playback writes blocked; library and episode APIs blocked (mocked Supabase).
