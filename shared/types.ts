export const TARGET_SCORES = [50, 100, 150, 200] as const;
export type TargetScore = (typeof TARGET_SCORES)[number];

export const TIMER_DURATIONS = [15, 30, 45, 60] as const;
export type TimerDuration = (typeof TIMER_DURATIONS)[number];

export type Seat = 0 | 1;
export type AiDifficulty = 'easy' | 'medium' | 'hard';
export type ThemeMode = 'light' | 'dark';
export type Accent = 'rose' | 'zinc' | 'blue' | 'emerald';

export interface GameConfig {
  targetScore: TargetScore;
  twoDice: boolean;
  doublesBonus: boolean;
  timerEnabled: boolean;
  timerDuration: TimerDuration;
}

export const DEFAULT_CONFIG: GameConfig = {
  targetScore: 100,
  twoDice: false,
  doublesBonus: false,
  timerEnabled: false,
  timerDuration: 30,
};

export interface DiceState {
  values: number[];
  bust: boolean;
  dim: boolean;
}

export interface MatchPlayer {
  name: string;
  score: number;
  current: number;
}

export type EngineEventType =
  | 'roll'
  | 'doubles'
  | 'bust'
  | 'snakeEyes'
  | 'hold'
  | 'win'
  | 'timeout'
  | 'undo'
  | 'matchStart'
  | 'rematch';

export type HistoryType = 'roll' | 'hold' | 'bust' | 'system';

export interface EngineEvent {
  id: number;
  type: EngineEventType;
  seat: Seat | null;
  dice?: number[];
  delta?: number;
  message: string;
  createdAt: number;
  reason?: 'timeout';
}

export interface HistoryEntry {
  id: number;
  text: string;
  type: HistoryType;
  createdAt: number;
}

export interface MatchStats {
  turns: number;
  rolls: number;
  busts: number;
  biggestTurn: number;
  biggestTurnSeat: Seat;
}

export type MatchPhase = 'playing' | 'finished';

export interface MatchState {
  config: GameConfig;
  players: [MatchPlayer, MatchPlayer];
  activeSeat: Seat;
  phase: MatchPhase;
  winner: Seat | null;
  dice: DiceState;
  stats: MatchStats;
  history: HistoryEntry[];
  eventSeq: number;
  lastEvent: EngineEvent | null;
  turnIndex: number;
  settingsLocked: boolean;
}

export interface PlayerStats {
  wins: number;
  streak: number;
  bestStreak: number;
  bestTurn: number;
  totalRolls: number;
  busts: number;
  snakeEyes: number;
}

export interface UndoSnapshot {
  currentScore: number;
  dice: DiceState;
  delta: number;
  turnIndex: number;
}

export type DiagnosticPhase = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';
