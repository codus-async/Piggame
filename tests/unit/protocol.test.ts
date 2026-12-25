import { describe, expect, it } from 'vitest';
import {
  PROTOCOL_VERSION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  gameConfigSummary,
  isValidGuestId,
  isValidRoomCode,
  normalizeRoomCode,
  parseClientMessage,
  parseCreateRoomRequest,
  parseGameConfig,
  parseJsonMessage,
  parseServerMessage,
} from '@shared/protocol';
import { DEFAULT_CONFIG } from '@shared/types';

const GUEST_A = 'guest_0123456789abcdef';
const GUEST_B = 'guest_fedcba9876543210';

describe('room codes and guest IDs', () => {
  it('generates a 32-character unambiguous alphabet of five characters', () => {
    expect(ROOM_CODE_LENGTH).toBe(5);
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[01IO]/);
  });

  it('normalizes only valid room codes', () => {
    expect(normalizeRoomCode('  ab2cd ')).toBe('AB2CD');
    expect(normalizeRoomCode('ABC')).toBeNull();
    expect(normalizeRoomCode('AB1CD')).toBeNull(); // contains an excluded ambiguity character
    expect(normalizeRoomCode(12345)).toBeNull();
    expect(isValidRoomCode('AB2CD')).toBe(true);
    expect(isValidRoomCode('ab2cd')).toBe(false);
    expect(isValidGuestId(GUEST_A)).toBe(true);
    expect(isValidGuestId('short')).toBe(false);
    expect(isValidGuestId('has space in it 123456')).toBe(false);
  });
});

describe('message parsers', () => {
  it('parses JSON safely', () => {
    expect(parseJsonMessage('{"type":"ping"}')).toEqual({ type: 'ping' });
    expect(parseJsonMessage('not json')).toBeNull();
  });

  it('validates valid client messages', () => {
    expect(
      parseClientMessage({ type: 'hello', protocol: PROTOCOL_VERSION, guestId: GUEST_A, name: 'Ada' }),
    ).toEqual({ type: 'hello', protocol: PROTOCOL_VERSION, guestId: GUEST_A, name: 'Ada' });
    expect(parseClientMessage({ type: 'roll', requestId: 'req-1' })).toEqual({
      type: 'roll',
      requestId: 'req-1',
    });
    expect(parseClientMessage({ type: 'hold', requestId: 'req_2' })).toEqual({
      type: 'hold',
      requestId: 'req_2',
    });
    expect(parseClientMessage({ type: 'rename', name: 'Bob' })).toEqual({
      type: 'rename',
      name: 'Bob',
    });
    expect(
      parseClientMessage({ type: 'updateSettings', config: DEFAULT_CONFIG }),
    ).toEqual({ type: 'updateSettings', config: DEFAULT_CONFIG });
    expect(parseClientMessage({ type: 'rematchVote' })).toEqual({ type: 'rematchVote' });
    expect(parseClientMessage({ type: 'leave' })).toEqual({ type: 'leave' });
    expect(parseClientMessage({ type: 'ping' })).toEqual({ type: 'ping' });
  });

  it('rejects invalid client messages', () => {
    expect(parseClientMessage(null)).toBeNull();
    expect(parseClientMessage({ type: 'unknown' })).toBeNull();
    expect(parseClientMessage({ type: 'hello', protocol: 1, guestId: 'short', name: 'A' })).toBeNull();
    expect(parseClientMessage({ type: 'hello', protocol: 1, guestId: GUEST_A })).toBeNull();
    expect(parseClientMessage({ type: 'roll' })).toBeNull();
    expect(parseClientMessage({ type: 'roll', requestId: 'bad id!' })).toBeNull();
    expect(parseClientMessage({ type: 'rename', name: 42 })).toBeNull();
    expect(
      parseClientMessage({ type: 'updateSettings', config: { ...DEFAULT_CONFIG, targetScore: 75 } }),
    ).toBeNull();
  });

  it('parses create-room requests and game configs', () => {
    expect(
      parseCreateRoomRequest({ guestId: GUEST_A, name: '  Ada  ', config: { ...DEFAULT_CONFIG, targetScore: 150 } }),
    ).toEqual({
      guestId: GUEST_A,
      name: 'Ada',
      config: { ...DEFAULT_CONFIG, targetScore: 150 },
    });
    expect(parseCreateRoomRequest({ guestId: GUEST_B, name: '', config: DEFAULT_CONFIG })?.name).toBe(
      'Player 1',
    );
    expect(parseCreateRoomRequest({ guestId: 'bad', name: 'Ada', config: DEFAULT_CONFIG })).toBeNull();
    expect(
      parseCreateRoomRequest({
        guestId: GUEST_A,
        name: 'Ada',
        config: { ...DEFAULT_CONFIG, targetScore: 75 },
      }),
    ).toBeNull();
    // Omitted fields fill in defaults from DEFAULT_CONFIG.
    expect(
      parseCreateRoomRequest({ guestId: GUEST_A, name: 'Ada', config: { targetScore: 150 } }),
    )?.toMatchObject({ config: { ...DEFAULT_CONFIG, targetScore: 150 } });
    expect(parseGameConfig({ ...DEFAULT_CONFIG, timerDuration: 12 })).toBeNull();
    expect(parseGameConfig({ ...DEFAULT_CONFIG, twoDice: false, doublesBonus: true })).toMatchObject({
      twoDice: false,
      doublesBonus: false,
    });
  });

  it('accepts the documented server message envelopes and rejects others', () => {
    expect(parseServerMessage({ type: 'welcome', seat: 0, snapshot: {} })).not.toBeNull();
    expect(parseServerMessage({ type: 'state', snapshot: {} })).not.toBeNull();
    expect(parseServerMessage({ type: 'error', code: 'BAD_MESSAGE', message: 'no' })).not.toBeNull();
    expect(parseServerMessage({ type: 'pong', serverNow: 1 })).not.toBeNull();
    expect(parseServerMessage({ type: 'hello' })).toBeNull();
    expect(parseServerMessage(null)).toBeNull();
  });
});

describe('gameConfigSummary', () => {
  it('summarizes target and dice options', () => {
    expect(gameConfigSummary(DEFAULT_CONFIG)).toBe('First to 100');
    expect(
      gameConfigSummary({ ...DEFAULT_CONFIG, targetScore: 150, twoDice: true, doublesBonus: false }),
    ).toBe('First to 150 · 2 dice');
    expect(
      gameConfigSummary({ ...DEFAULT_CONFIG, targetScore: 50, twoDice: true, doublesBonus: true }),
    ).toBe('First to 50 · 2 dice · ×2');
  });
});
