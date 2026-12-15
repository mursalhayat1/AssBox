import { createClient } from '@supabase/supabase-js';
import { publicRuntimeConfig } from '@/lib/runtime-config';

const url = publicRuntimeConfig.supabaseUrl;
// Supabase JS client requires the browser-safe JWT anon key, never the service-role key.
const key = publicRuntimeConfig.supabaseAnonKey;
if (!url || !key) {
  throw new Error('AssBox is not configured. Add the existing Supabase URL and anon key to the deployment runtime.');
}

// Send browser traffic through the app's own origin instead of straight to the
// Supabase project host. Some networks blackhole the Cloudflare IPs that the
// project hostname resolves to, which made sign-in and all DB-backed rows hang.
// Production serves this path with a Vercel rewrite; Vite proxies it in dev.
// The trailing slash matters: supabase-js resolves 'auth/v1' relative to it.
const proxyBaseUrl = new URL('/sb/', window.location.origin).toString();

// Keep the project-scoped auth storage key so existing sessions survive the
// switch to the proxy (the default would be derived from the proxy hostname).
const projectRef = new URL(url).hostname.split('.')[0];
const authStorageKey = `sb-${projectRef}-auth-token`;

// Persistent browser session ID â€” identifies the user without Auth
function getSessionId(): string {
  const STORAGE_KEY = 'miaoda_session_id';
  let id = localStorage.getItem(STORAGE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(STORAGE_KEY, id);
  }
  return id;
}

export const SESSION_ID = getSessionId();

export const supabase = createClient(proxyBaseUrl, key, {
  auth: {
    storageKey: authStorageKey,
  },
  global: {
    headers: { 'x-session-id': SESSION_ID },
  },
});
