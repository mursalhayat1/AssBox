/**
 * Incognito store
 *
 * A framework-free flag shared by the UI and the storage layers. While it is
 * on, nothing about what the user watches is written anywhere: playback
 * progress, episode progress and library items all check `isIncognito()` at
 * call time before writing.
 *
 * Persisted in sessionStorage so it survives reloads but resets when the tab
 * closes - an incognito switch left on for weeks would silently stop tracking
 * everything.
 */

const STORAGE_KEY = 'assbox_incognito';

function readInitial(): boolean {
  try { return sessionStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
}

let enabled = readInitial();
const listeners = new Set<() => void>();

export function isIncognito(): boolean {
  return enabled;
}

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
