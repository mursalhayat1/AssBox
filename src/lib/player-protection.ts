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
