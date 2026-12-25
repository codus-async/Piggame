import { describe, expect, it } from 'vitest';
import {
  buildRoomApiUrl,
  buildRoomSocketUrl,
  normalizeApiBaseUrl,
} from '../../src/lib/online/endpoints';

describe('online endpoint configuration', () => {
  it('normalizes an optional API base URL', () => {
    expect(normalizeApiBaseUrl(undefined)).toBe('');
    expect(normalizeApiBaseUrl('  https://pig-game.example.workers.dev///  ')).toBe(
      'https://pig-game.example.workers.dev',
    );
  });

  it('builds same-origin API URLs when no base URL is configured', () => {
    expect(buildRoomApiUrl(undefined)).toBe('/api/rooms');
    expect(
      buildRoomSocketUrl(undefined, 'ABCDE', {
        protocol: 'https:',
        host: 'piggame-bice.vercel.app',
      }),
    ).toBe('wss://piggame-bice.vercel.app/api/rooms/ABCDE/socket');
    expect(
      buildRoomSocketUrl('', 'ABCDE', {
        protocol: 'http:',
        host: 'localhost:5173',
      }),
    ).toBe('ws://localhost:5173/api/rooms/ABCDE/socket');
  });

  it('builds cross-origin API and secure WebSocket URLs for a Vercel frontend', () => {
    const base = 'https://pig-game.example.workers.dev/';
    expect(buildRoomApiUrl(base)).toBe('https://pig-game.example.workers.dev/api/rooms');
    expect(
      buildRoomSocketUrl(base, 'ABCDE', {
        protocol: 'https:',
        host: 'piggame-bice.vercel.app',
        origin: 'https://piggame-bice.vercel.app',
      }),
    ).toBe('wss://pig-game.example.workers.dev/api/rooms/ABCDE/socket');
  });

  it('supports a relative API base path and falls back on malformed values', () => {
    expect(
      buildRoomSocketUrl('/backend', 'ABCDE', {
        protocol: 'https:',
        host: 'piggame-bice.vercel.app',
        origin: 'https://piggame-bice.vercel.app',
      }),
    ).toBe('wss://piggame-bice.vercel.app/backend/api/rooms/ABCDE/socket');
    expect(
      buildRoomSocketUrl('http://[bad', 'ABCDE', {
        protocol: 'https:',
        host: 'piggame-bice.vercel.app',
        origin: 'https://piggame-bice.vercel.app',
      }),
    ).toBe('wss://piggame-bice.vercel.app/api/rooms/ABCDE/socket');
  });
});
