import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  normalizeRoomCode,
  parseCreateRoomRequest,
} from '../shared/protocol';
import { RoomDurableObject, type Env } from './room';

export { RoomDurableObject };

const CODE_ATTEMPTS = 8;
const MAX_CREATE_BODY_BYTES = 4096;

interface WorkerEnv extends Env {
  ALLOWED_ORIGINS?: string;
}

function allowedOrigins(env: WorkerEnv): string[] {
  return (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
}

function corsOriginFor(request: Request, env: WorkerEnv): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  const allowed = allowedOrigins(env);
  if (allowed.includes('*') || allowed.includes(origin)) return origin;
  return null;
}

function withCors(response: Response, request: Request, env: WorkerEnv): Response {
  const origin = corsOriginFor(request, env);
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Vary', 'Origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function preflight(request: Request, env: WorkerEnv): Response {
  const origin = corsOriginFor(request, env);
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'content-type');
    headers.set('Access-Control-Max-Age', '86400');
    headers.set('Vary', 'Origin');
  }
  return new Response(null, { status: 204, headers });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/** 32-symbol alphabet divides 256 evenly, so one random byte maps uniformly. */
export function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let index = 0; index < bytes.length; index += 1) {
    code += ROOM_CODE_ALPHABET[bytes[index] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    const text = await request.text();
    if (text.length > MAX_CREATE_BODY_BYTES) return null;
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function handleCreateRoom(request: Request, env: WorkerEnv): Promise<Response> {
  const parsed = parseCreateRoomRequest(await readJsonBody(request));
  if (!parsed) {
    return json({ error: 'Invalid room request. Check your name and game settings.' }, 400);
  }

  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
    const code = generateRoomCode();
    const stub = env.ROOMS.getByName(code);
    let response: Response;
    try {
      response = await stub.fetch('https://room.internal/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, ...parsed }),
      });
    } catch (error) {
      console.error('Room init failed', error);
      return json({ error: 'Could not create a room right now. Please try again.' }, 502);
    }

    if (response.status === 201) {
      return json({ code }, 201);
    }
    if (response.status === 409) {
      continue;
    }
    console.error('Unexpected room init status', response.status);
    return json({ error: 'Could not create a room right now. Please try again.' }, 500);
  }

  return json({ error: 'Could not allocate a room code. Please try again.' }, 503);
}

async function handleRoomSocket(
  request: Request,
  env: WorkerEnv,
  rawCode: string,
): Promise<Response> {
  const code = normalizeRoomCode(decodeURIComponent(rawCode));
  if (!code) {
    return json({ error: 'That room code is not valid.' }, 400);
  }
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return json({ error: 'WebSocket upgrade required.' }, 426);
  }
  try {
    return await env.ROOMS.getByName(code).fetch(request);
  } catch (error) {
    console.error('Room socket failed', error);
    return json({ error: 'The room service is unavailable right now.' }, 502);
  }
}

async function handleApi(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    return preflight(request, env);
  }

  if (url.pathname === '/api/health' && request.method === 'GET') {
    return json({ ok: true, service: 'pig-game', now: Date.now() });
  }

  if (url.pathname === '/api/rooms' && request.method === 'POST') {
    return handleCreateRoom(request, env);
  }

  const socketMatch = /^\/api\/rooms\/([^/]+)\/socket$/.exec(url.pathname);
  if (socketMatch && request.method === 'GET') {
    return handleRoomSocket(request, env, socketMatch[1]);
  }

  return json({ error: 'Not found.' }, 404);
}

const worker = {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const response = await handleApi(request, env);
    if (url.pathname.startsWith('/api/') && response.status !== 101) {
      return withCors(response, request, env);
    }
    return response;
  },
} satisfies ExportedHandler<WorkerEnv>;

export default worker;
