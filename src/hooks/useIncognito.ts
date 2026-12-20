import { useCallback, useSyncExternalStore } from 'react';
import { isIncognito, setIncognitoEnabled, subscribeIncognito } from '@/lib/incognito';

/** Reactive view of the incognito flag shared across the app. */
export function useIncognito() {
  const enabled = useSyncExternalStore(subscribeIncognito, isIncognito, isIncognito);
  const setEnabled = useCallback((next: boolean) => setIncognitoEnabled(next), []);
  const toggle = useCallback(() => setIncognitoEnabled(!isIncognito()), []);
  return { enabled, setEnabled, toggle };
}
