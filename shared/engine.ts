import {
  DEFAULT_CONFIG,
  type DiceState,
  type EngineEvent,
  type EngineEventType,
  type GameConfig,
  type HistoryEntry,
  type HistoryType,
  type MatchState,
  type Seat,
  type UndoSnapshot,
} from './types';

export const MAX_HISTORY = 30;
export const MAX_NAME_LENGTH = 16;

export type RuleErrorCode =
  | 'NOT_YOUR_TURN'
  | 'GAME_OVER'
  | 'INVALID_DICE'
  | 'NOTHING_TO_HOLD'
  | 'INVALID_UNDO'
  | 'INVALID_CONFIG';

export class GameRuleError extends Error {
  readonly code: RuleErrorCode;

  constructor(code: RuleErrorCode, message: string) {
    super(message);
    this.name = 'GameRuleError';
    this.code = code;
  }
}

export function otherSeat(seat: Seat): Seat {
  return seat === 0 ? 1 : 0;
}

export function sanitizeName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const clean = value
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return clean || fallback;
}

export function cloneConfig(config: GameConfig): GameConfig {
  return { ...config };
}

export function cloneDice(dice: DiceState): DiceState {
  return { values: [...dice.values], bust: dice.bust, dim: dice.dim };
}

export function cloneMatch(state: MatchState): MatchState {
  return structuredClone(state);
}

function createStats(): MatchState['stats'] {
  return { turns: 1, rolls: 0, busts: 0, biggestTurn: 0, biggestTurnSeat: 0 };
}

function defaultDice(): DiceState {
  return { values: [], bust: false, dim: false };
}

export interface CreateMatchOptions {
  eventSeq?: number;
  emitStart?: 'matchStart' | 'rematch' | false;
  settingsLocked?: boolean;
}

export function createMatch(
  configInput: GameConfig,
  names: [string, string],
  now = Date.now(),
  options: CreateMatchOptions = {},
): MatchState {
  const config = { ...configInput };
  const match: MatchState = {
    config,
    players: [
      { name: sanitizeName(names[0], 'Player 1'), score: 0, current: 0 },
      { name: sanitizeName(names[1], 'Player 2'), score: 0, current: 0 },
    ],
    activeSeat: 0,
    phase: 'playing',
    winner: null,
    dice: defaultDice(),
    stats: createStats(),
    history: [],
    eventSeq: options.eventSeq ?? 0,
    lastEvent: null,
    turnIndex: 1,
    settingsLocked: options.settingsLocked ?? false,
  };

  if (options.emitStart) {
    const rematch = options.emitStart === 'rematch';
    recordEvent(
      match,
      {
        type: options.emitStart,
        seat: null,
        message: rematch ? 'Rematch started' : 'Match started',
      },
      now,
      { text: rematch ? 'Rematch started.' : 'Match started.', type: 'system' },
    );
  }

  return match;
}

interface EventInput {
  type: EngineEventType;
  seat: Seat | null;
  dice?: number[];
  delta?: number;
  message: string;
  reason?: 'timeout';
}

function recordEvent(
  match: MatchState,
  input: EventInput,
  now: number,
  historyInput?: { text: string; type: HistoryType },
): EngineEvent {
  match.eventSeq += 1;
  const event: EngineEvent = {
    id: match.eventSeq,
    type: input.type,
    seat: input.seat,
    message: input.message,
    createdAt: now,
    ...(input.dice ? { dice: [...input.dice] } : {}),
    ...(typeof input.delta === 'number' ? { delta: input.delta } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  };
  match.lastEvent = event;

  const historyType: HistoryType =
    historyInput?.type ??
    (input.type === 'roll' || input.type === 'undo'
      ? 'roll'
      : input.type === 'hold' || input.type === 'doubles'
        ? 'hold'
        : input.type === 'bust' || input.type === 'snakeEyes' || input.type === 'timeout'
          ? 'bust'
          : 'system');

  const entry: HistoryEntry = {
    id: event.id,
    text: historyInput?.text ?? input.message,
    type: historyType,
    createdAt: now,
  };
  match.history.unshift(entry);
  if (match.history.length > MAX_HISTORY) match.history.length = MAX_HISTORY;
  return event;
}

function passTurn(match: MatchState): void {
  match.activeSeat = otherSeat(match.activeSeat);
  match.turnIndex += 1;
  match.stats.turns = match.turnIndex;
}

function assertPlaying(state: MatchState): void {
  if (state.phase !== 'playing') {
    throw new GameRuleError('GAME_OVER', 'The match is already finished.');
  }
}

function assertTurn(state: MatchState, seat: Seat): void {
  assertPlaying(state);
  if (state.activeSeat !== seat) {
    throw new GameRuleError('NOT_YOUR_TURN', 'It is not your turn.');
  }
}

export function diceCount(config: GameConfig): 1 | 2 {
  return config.twoDice ? 2 : 1;
}

export function resolveRoll(
  state: MatchState,
  seat: Seat,
  values: number[],
  now = Date.now(),
): MatchState {
  assertTurn(state, seat);
  const next = cloneMatch(state);
  const count = diceCount(next.config);
  if (
    !Array.isArray(values) ||
    values.length !== count ||
    values.some(value => !Number.isInteger(value) || value < 1 || value > 6)
  ) {
    throw new GameRuleError('INVALID_DICE', 'The dice result is invalid.');
  }

  const dice = [...values];
  const player = next.players[seat];
  const name = player.name;
  const previousCurrent = player.current;
  next.dice = { values: dice, bust: false, dim: false };
  next.stats.rolls += 1;
  next.settingsLocked = true;

  const hasOne = dice.includes(1);
  const isSnakeEyes = count === 2 && dice.every(value => value === 1);
  const isDoubles = count === 2 && dice[0] === dice[1] && !isSnakeEyes;

  if (isSnakeEyes) {
    player.score = 0;
    player.current = 0;
    next.stats.busts += 1;
    next.dice.bust = true;
    recordEvent(
      next,
      {
        type: 'snakeEyes',
        seat,
        dice,
        delta: previousCurrent,
        message: `Snake eyes — ${name}'s bank reset`,
      },
      now,
      { text: `${name} rolled 1 & 1 (snake eyes) — bank reset`, type: 'bust' },
    );
    passTurn(next);
    return next;
  }

  if (hasOne) {
    player.current = 0;
    next.stats.busts += 1;
    next.dice.bust = true;
    const label = dice.join(' & ');
    recordEvent(
      next,
      {
        type: 'bust',
        seat,
        dice,
        delta: previousCurrent,
        message: `${name} rolled ${label} — bust`,
      },
      now,
      { text: `${name} rolled ${label} — bust (lost ${previousCurrent})`, type: 'bust' },
    );
    passTurn(next);
    return next;
  }

  const baseSum = dice.reduce((total, value) => total + value, 0);
  const gained = isDoubles && next.config.doublesBonus ? baseSum * 2 : baseSum;
  player.current += gained;

  if (isDoubles) {
    const note = next.config.doublesBonus ? `doubles ×2 (+${gained})` : `doubles (+${gained})`;
    recordEvent(
      next,
      {
        type: 'doubles',
        seat,
        dice,
        delta: gained,
        message: `${name} rolled ${dice.join(' & ')} — ${note}`,
      },
      now,
      { text: `${name} rolled ${dice.join(' & ')} — ${note}`, type: 'hold' },
    );
  } else {
    recordEvent(
      next,
      {
        type: 'roll',
        seat,
        dice,
        delta: gained,
        message: `${name} rolled ${dice.join(' & ')} (+${gained})`,
      },
      now,
      { text: `${name} rolled ${dice.join(' & ')} (+${gained})`, type: 'roll' },
    );
  }

  return next;
}

export function resolveHold(state: MatchState, seat: Seat, now = Date.now()): MatchState {
  assertTurn(state, seat);
  const next = cloneMatch(state);
  const player = next.players[seat];
  if (player.current <= 0) {
    throw new GameRuleError('NOTHING_TO_HOLD', 'There are no unbanked points to hold.');
  }

  const name = player.name;
  const banked = player.current;
  player.score += banked;
  player.current = 0;
  if (banked > next.stats.biggestTurn) {
    next.stats.biggestTurn = banked;
    next.stats.biggestTurnSeat = seat;
  }

  const won = player.score >= next.config.targetScore;
  if (won) {
    next.phase = 'finished';
    next.winner = seat;
    next.dice.dim = false;
    next.settingsLocked = true;
    recordEvent(
      next,
      {
        type: 'win',
        seat,
        delta: banked,
        message: `${name} wins with ${player.score}!`,
      },
      now,
      { text: `${name} held +${banked} (total ${player.score})`, type: 'hold' },
    );
    return next;
  }

  next.dice.dim = true;
  recordEvent(
    next,
    {
      type: 'hold',
      seat,
      delta: banked,
      message: `${name} held +${banked}`,
    },
    now,
    { text: `${name} held +${banked} (total ${player.score})`, type: 'hold' },
  );
  passTurn(next);
  return next;
}

export function resolveTimeout(state: MatchState, now = Date.now()): MatchState {
  assertPlaying(state);
  const seat = state.activeSeat;
  const player = state.players[seat];
  const name = player.name;

  if (player.current > 0) {
    const banked = player.current;
    const next = resolveHold(state, seat, now);
    if (next.lastEvent) {
      next.lastEvent = {
        ...next.lastEvent,
        message:
          next.lastEvent.type === 'win'
            ? `Time's up — ${next.lastEvent.message}`
            : `Time's up — ${name} held +${banked}`,
        reason: 'timeout',
      };
    }
    return next;
  }

  const next = cloneMatch(state);
  next.dice.dim = true;
  recordEvent(
    next,
    {
      type: 'timeout',
      seat,
      message: `Time's up — ${name} skipped`,
      reason: 'timeout',
    },
    now,
    { text: `${name} timed out (skipped).`, type: 'bust' },
  );
  passTurn(next);
  return next;
}

export function resolveUndo(
  state: MatchState,
  seat: Seat,
  snapshot: UndoSnapshot,
  now = Date.now(),
): MatchState {
  assertTurn(state, seat);
  const next = cloneMatch(state);
  const player = next.players[seat];
  if (
    snapshot.turnIndex !== next.turnIndex ||
    player.current <= 0 ||
    snapshot.currentScore >= player.current
  ) {
    throw new GameRuleError('INVALID_UNDO', 'There is no roll available to undo.');
  }

  player.current = snapshot.currentScore;
  next.dice = cloneDice(snapshot.dice);
  next.stats.rolls = Math.max(0, next.stats.rolls - 1);
  recordEvent(
    next,
    {
      type: 'undo',
      seat,
      delta: snapshot.delta,
      message: `Undid last roll (−${snapshot.delta})`,
    },
    now,
    { text: `${player.name} undid last roll (−${snapshot.delta})`, type: 'roll' },
  );
  return next;
}

export function applyConfig(state: MatchState, configInput: GameConfig): MatchState {
  const config = normalizeConfig(configInput);
  const next = cloneMatch(state);
  next.config = config;
  const count = diceCount(config);
  next.dice.values = next.dice.values.slice(0, count);
  if (!config.twoDice) next.dice.bust = false;
  if (next.dice.values.length === 0) next.dice.dim = false;
  if (!config.twoDice) config.doublesBonus = false;
  return next;
}

export function setPlayerName(state: MatchState, seat: Seat, name: string): MatchState {
  const next = cloneMatch(state);
  next.players[seat].name = sanitizeName(name, `Player ${seat + 1}`);
  return next;
}

export function createRematch(previous: MatchState, now = Date.now()): MatchState {
  const names: [string, string] = [
    previous.players[0].name,
    previous.players[1].name,
  ];
  return createMatch(previous.config, names, now, {
    eventSeq: previous.eventSeq,
    emitStart: 'rematch',
    settingsLocked: previous.settingsLocked,
  });
}

export function normalizeConfig(value: unknown): GameConfig {
  if (!value || typeof value !== 'object') {
    throw new GameRuleError('INVALID_CONFIG', 'The game settings are invalid.');
  }
  const raw = value as Partial<GameConfig>;
  const target = Number(raw.targetScore);
  const duration = Number(raw.timerDuration);
  const validTargets = [50, 100, 150, 200];
  const validDurations = [15, 30, 45, 60];
  if (!validTargets.includes(target) || !validDurations.includes(duration)) {
    throw new GameRuleError('INVALID_CONFIG', 'The game settings are invalid.');
  }
  return {
    targetScore: target as GameConfig['targetScore'],
    twoDice: Boolean(raw.twoDice),
    doublesBonus: Boolean(raw.twoDice) && Boolean(raw.doublesBonus),
    timerEnabled: Boolean(raw.timerEnabled),
    timerDuration: duration as GameConfig['timerDuration'],
  };
}

export function configWithPatch(state: MatchState, patch: Partial<GameConfig>): GameConfig {
  return normalizeConfig({
    ...DEFAULT_CONFIG,
    ...state.config,
    ...patch,
    doublesBonus:
      patch.twoDice === false
        ? false
        : (patch.doublesBonus ?? state.config.doublesBonus),
  });
}

/**
 * Uniform die roll from the platform CSPRNG. Server and browser call this only
 * to produce raw values; all rule application happens in the pure functions above.
 */
export function rollDice(count: 1 | 2): number[] {
  const values: number[] = [];
  const buffer = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / 6) * 6;
  while (values.length < count) {
    crypto.getRandomValues(buffer);
    const sample = buffer[0];
    if (sample < limit) values.push((sample % 6) + 1);
  }
  return values;
}

export function undoSnapshotFor(
  previous: MatchState,
  event: EngineEvent | null,
): UndoSnapshot | null {
  if (!event || (event.type !== 'roll' && event.type !== 'doubles')) return null;
  const player = previous.players[previous.activeSeat];
  return {
    currentScore: player.current,
    dice: cloneDice(previous.dice),
    delta: event.delta ?? 0,
    turnIndex: previous.turnIndex,
  };
}
