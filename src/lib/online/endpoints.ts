export interface PageLocation {
  protocol: string;
  host: string;
  origin?: string;
}

/** Reads an optional Vite env value such as `https://pig-game.example.workers.dev`. */
export function normalizeApiBaseUrl(configured: string | null | undefined): string {
  if (typeof configured !== 'string') return '';
  return configured.trim().replace(/\/+$/, '');
}

export function buildRoomApiUrl(configuredBase: string | null | undefined): string {
  return `${normalizeApiBaseUrl(configuredBase)}/api/rooms`;
}

export function buildRoomSocketUrl(
  configuredBase: string | null | undefined,
  code: string,
  location: PageLocation,
): string {
  const base = normalizeApiBaseUrl(configuredBase);
  const path = `/api/rooms/${encodeURIComponent(code)}/socket`;

  if (base) {
    try {
      const pageOrigin = location.origin ?? `${location.protocol}//${location.host}`;
      const url = new URL(`${base}${path}`, pageOrigin);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      return url.toString();
    } catch {
      // A malformed configuration falls back to the page's own origin.
    }
  }

  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}${path}`;
}
