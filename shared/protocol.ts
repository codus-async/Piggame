import { GameRuleError, normalizeConfig, sanitizeName } from './engine';
import {
  DEFAULT_CONFIG,
  type Accent,
  type AiDifficulty,
  type EngineEvent,
  type GameConfig,
  type MatchState,
  type Seat,
  type ThemeMode,
} from './types';

export const PROTOCOL_VERSION = 1;
export const ROOM_CODE_LENGTH = 5;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_MESSAGE_BYTES = 4096;

export type RoomStatus = 'waiting' | 'playing' | 'finished';

export interface RoomSnapshot {
  protocol: typeof PROTOCOL_VERSION;
  code: string;
  revision: number;
  serverNow: number;
  createdAt: number;
  expiresAt: number;
  round: number;
  status: RoomStatus;
  match: MatchState;
  presence: [boolean, boolean];
  rematchVotes: [boolean, boolean];
  turnEndsAt: number | null;
}

export type ClientMessage =
  | { type: 'hello'; protocol: number; guestId: string; name: string }
  | { type: 'roll'; requestId: string }
  | { type: 'hold'; requestId: string }
  | { type: 'rename'; name: string }
  | { type: 'updateSettings'; config: GameConfig }
  | { type: 'rematchVote' }
  | { type: 'leave' }
  | { type: 'ping' };

export type ErrorCode =
  | 'BAD_MESSAGE'
  | 'BAD_PROTOCOL'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_EXPIRED'
  | 'ROOM_FULL'
  | 'NOT_SEATED'
  | 'NOT_HOST'
  | 'SETTINGS_LOCKED'
  | 'GAME_NOT_ACTIVE'
  | 'GAME_FINISHED'
  | 'NOT_YOUR_TURN'
  | 'NOTHING_TO_HOLD'
  | 'ALREADY_PLAYED'
  | 'UNDO_DISABLED'
  | 'INTERNAL';

export type ServerMessage =
  | { type: 'welcome'; seat: Seat; snapshot: RoomSnapshot }
  | { type: 'state'; snapshot: RoomSnapshot }
  | {
      type: 'error';
      code: ErrorCode;
      message: string;
      requestId?: string;
      fatal?: boolean;
    }
  | { type: 'pong'; serverNow: number };

export interface CreateRoomRequest {
  guestId: string;
  name: string;
  config: GameConfig;
}

export interface RoomPreview {
  code: string;
  available: boolean;
}

const GUEST_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export function normalizeRoomCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return ROOM_CODE_PATTERN.test(code) ? code : null;
}

export function isValidRoomCode(value: unknown): value is string {
  return typeof value === 'string' && ROOM_CODE_PATTERN.test(value);
}

export function isValidGuestId(value: unknown): value is string {
  return typeof value === 'string' && GUEST_ID_PATTERN.test(value);
}

export function cleanGuestName(value: unknown, fallback: string): string {
  return sanitizeName(value, fallback);
}

export function isSeat(value: unknown): value is Seat {
  return value === 0 || value === 1;
}

export function parseGameConfig(
  value: unknown,
  base: GameConfig = DEFAULT_CONFIG,
): GameConfig | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const targetScore = raw.targetScore === undefined ? base.targetScore : raw.targetScore;
  const timerDuration =
    raw.timerDuration === undefined ? base.timerDuration : raw.timerDuration;
  const twoDice = raw.twoDice === undefined ? base.twoDice : raw.twoDice;
  const doublesBonus =
    raw.doublesBonus === undefined ? base.doublesBonus : raw.doublesBonus;
  const timerEnabled =
    raw.timerEnabled === undefined ? base.timerEnabled : raw.timerEnabled;

  if (
    typeof targetScore !== 'number' ||
    typeof timerDuration !== 'number' ||
    typeof twoDice !== 'boolean' ||
    typeof doublesBonus !== 'boolean' ||
    typeof timerEnabled !== 'boolean'
  ) {
    return null;
  }

  try {
    return normalizeConfig({
      targetScore,
      timerDuration,
      twoDice,
      doublesBonus,
      timerEnabled,
    });
  } catch (error) {
    if (error instanceof GameRuleError) return null;
    throw error;
  }
}

export function parseCreateRoomRequest(value: unknown): CreateRoomRequest | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!isValidGuestId(raw.guestId)) return null;
  if (typeof raw.name !== 'string') return null;
  const config = parseGameConfig(raw.config, DEFAULT_CONFIG);
  if (!config) return null;
  return {
    guestId: raw.guestId,
    name: cleanGuestName(raw.name, 'Player 1'),
    config,
  };
}

export function parseClientMessage(value: unknown): ClientMessage | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.type !== 'string') return null;

  switch (raw.type) {
    case 'hello': {
      if (typeof raw.protocol !== 'number' || !isValidGuestId(raw.guestId)) return null;
      if (typeof raw.name !== 'string') return null;
      return {
        type: 'hello',
        protocol: raw.protocol,
        guestId: raw.guestId,
        name: raw.name,
      };
    }
    case 'roll':
    case 'hold': {
      if (typeof raw.requestId !== 'string' || !REQUEST_ID_PATTERN.test(raw.requestId)) {
        return null;
      }
      return { type: raw.type, requestId: raw.requestId };
    }
    case 'rename': {
      if (typeof raw.name !== 'string') return null;
      return { type: 'rename', name: raw.name };
    }
    case 'updateSettings': {
      const config = parseGameConfig(raw.config);
      if (!config) return null;
      return { type: 'updateSettings', config };
    }
    case 'rematchVote':
      return { type: 'rematchVote' };
    case 'leave':
      return { type: 'leave' };
    case 'ping':
      return { type: 'ping' };
    default:
      return null;
  }
}

export function parseServerMessage(value: unknown): ServerMessage | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (
    raw.type === 'welcome' ||
    raw.type === 'state' ||
    raw.type === 'error' ||
    raw.type === 'pong'
  ) {
    return raw as unknown as ServerMessage;
  }
  return null;
}

export function parseJsonMessage(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export interface UiPreferences {
  mode: ThemeMode;
  accent: Accent;
  muted: boolean;
  aiDifficulty: AiDifficulty;
}

export function gameConfigSummary(config: GameConfig): string {
  const parts = [`First to ${config.targetScore}`];
  if (config.twoDice) parts.push(config.doublesBonus ? '2 dice · ×2' : '2 dice');
  return parts.join(' · ');
}

export function lastEventOf(snapshot: RoomSnapshot | null): EngineEvent | null {
  return snapshot?.match.lastEvent ?? null;
}
