import type { CreateRoomRequest, RoomSnapshot } from '@shared/protocol';
import { buildRoomApiUrl, buildRoomSocketUrl } from './endpoints';

export class RoomApiError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'RoomApiError';
    this.status = status;
  }
}

export async function createRoomRequest(
  body: CreateRoomRequest,
  signal?: AbortSignal,
): Promise<{ code: string }> {
  let response: Response;
  try {
    response = await fetch(buildRoomApiUrl(import.meta.env.VITE_API_BASE_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') throw error;
    throw new RoomApiError('Could not reach the game server. Check your connection and try again.');
  }

  let payload: unknown = null;
  try {
    payload = (await response.json()) as unknown;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    let fallback = `Could not create a room (HTTP ${response.status}).`;
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      fallback =
        'The room server is unreachable. Start the Worker with `npm run worker:dev` (or `npm run worker:serve` alongside `npm run dev`), then try again.';
    }
    const message =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof (payload as { error: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : fallback;
    throw new RoomApiError(message, response.status);
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof (payload as { code?: unknown }).code !== 'string'
  ) {
    throw new RoomApiError('The server returned an invalid room response.');
  }
  return { code: (payload as { code: string }).code };
}

export function roomSocketUrl(code: string): string {
  return buildRoomSocketUrl(import.meta.env.VITE_API_BASE_URL, code, window.location);
}

export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function buildRoomUrl(code: string, freshGuest = false): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  if (freshGuest) url.searchParams.set('new', '1');
  return url.toString();
}

export function replaceRoomInHistory(code: string | null): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('new');
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

export function readRoomFromLocation(): { code: string | null; freshGuest: boolean } {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('room');
  return {
    code: code ? code.trim().toUpperCase() : null,
    freshGuest: params.get('new') === '1',
  };
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function closeSocketQuietly(socket: WebSocket | null): void {
  if (!socket) return;
  socket.onopen = null;
  socket.onmessage = null;
  socket.onerror = null;
  socket.onclose = null;
  if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
    try {
      socket.close(1000, 'leave');
    } catch {
      // Ignore a socket that has already closed.
    }
  }
}

export type SnapshotListener = (snapshot: RoomSnapshot) => void;
