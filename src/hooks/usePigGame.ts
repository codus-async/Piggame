import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { diceCount, rollDice } from '@shared/engine';
import type { AiDifficulty, GameConfig, Seat } from '@shared/types';
import { chooseAiAction } from '../lib/ai';
import { setSfxMuted, sfx } from '../lib/audio';
import { prefersReducedMotion, stopConfetti } from '../lib/confetti';
import { nextRollSequence, ROLL_ANIMATION_MS } from '../lib/diceRoll';
import { emitGameEventFeedback } from '../lib/feedback';
import { localGameReducer } from '../lib/localGame';
import { loadLocalState, saveLocalState } from '../lib/storage';

const AI_THINK_MS = 650;

export interface UsePigGameOptions {
  /** True whenever an overlay or online match should suspend local flow. */
  paused: boolean;
}

export function usePigGame({ paused }: UsePigGameOptions) {
  const [state, dispatch] = useReducer(localGameReducer, null, () => loadLocalState());
  const [isRolling, setIsRolling] = useState(false);
  // Result faces of the in-flight local roll. The UI keeps them hidden until
  // the throw settles, but the 3D scene gets them at launch so it can
  // pre-simulate a natural landing on exactly those faces.
  const [pendingDice, setPendingDice] = useState<number[] | null>(null);
  // Monotonic counter so the 3D scene can start a physics roll for every throw
  // (human or AI), even if the result arrives before a frame renders.
  const [rollSeq, setRollSeq] = useState(0);

  const stateRef = useRef(state);
  stateRef.current = state;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const rollTimerRef = useRef<number | null>(null);
  const rollTokenRef = useRef(0);
  const seenEventSeqRef = useRef(state.match.eventSeq);
  const previousSecondsRef = useRef<number | null>(null);

  const { match, ui } = state;
  const activeSeat = match.activeSeat;
  const aiTurn = ui.vsAi && activeSeat === 1;
  const playing = match.phase === 'playing';

  // Persist every committed state (including a frozen timer while paused).
  useEffect(() => {
    saveLocalState(state);
  }, [state]);

  useEffect(() => {
    setSfxMuted(ui.muted);
  }, [ui.muted]);

  // Emit feedback once per new engine event. Loaded history is never replayed.
  useEffect(() => {
    if (match.eventSeq > seenEventSeqRef.current) {
      seenEventSeqRef.current = match.eventSeq;
      if (match.lastEvent) emitGameEventFeedback(match.lastEvent, 'local');
    } else if (match.eventSeq < seenEventSeqRef.current) {
      seenEventSeqRef.current = match.eventSeq;
    }
  }, [match.eventSeq, match.lastEvent]);

  const cancelPendingRoll = useCallback(() => {
    rollTokenRef.current += 1;
    if (rollTimerRef.current !== null) {
      window.clearTimeout(rollTimerRef.current);
      rollTimerRef.current = null;
    }
    setIsRolling(false);
    setPendingDice(null);
  }, []);

  useEffect(() => {
    return () => {
      rollTokenRef.current += 1;
      if (rollTimerRef.current !== null) window.clearTimeout(rollTimerRef.current);
      stopConfetti();
    };
  }, []);

  const rollInternal = useCallback((fromAi: boolean) => {
    const current = stateRef.current;
    const currentAiTurn = current.ui.vsAi && current.match.activeSeat === 1;
    if (pausedRef.current || rollTimerRef.current !== null) return;
    if (fromAi !== currentAiTurn) return;
    if (current.match.phase !== 'playing') return;

    const count = diceCount(current.match.config);
    const finalDice = rollDice(count);
    const token = rollTokenRef.current + 1;
    rollTokenRef.current = token;
    const delay = prefersReducedMotion() ? 0 : ROLL_ANIMATION_MS;

    sfx.roll();
    setPendingDice(finalDice);
    setIsRolling(true);
    setRollSeq(nextRollSequence());
    dispatch({ type: 'ROLL_START', now: Date.now() });

    rollTimerRef.current = window.setTimeout(() => {
      rollTimerRef.current = null;
      if (token !== rollTokenRef.current) return;
      setIsRolling(false);
      setPendingDice(null);
      dispatch({ type: 'ROLL_RESOLVE', dice: finalDice, now: Date.now() });
    }, delay);
  }, []);

  const holdInternal = useCallback((fromAi: boolean) => {
    const current = stateRef.current;
    const currentAiTurn = current.ui.vsAi && current.match.activeSeat === 1;
    if (pausedRef.current || rollTimerRef.current !== null) return;
    if (fromAi !== currentAiTurn) return;
    if (current.match.phase !== 'playing') return;
    if (current.match.players[current.match.activeSeat].current <= 0) return;
    dispatch({ type: 'HOLD', now: Date.now() });
  }, []);

  const roll = useCallback(() => rollInternal(false), [rollInternal]);
  const hold = useCallback(() => holdInternal(false), [holdInternal]);

  const undo = useCallback(() => {
    const current = stateRef.current;
    const currentAiTurn = current.ui.vsAi && current.match.activeSeat === 1;
    if (pausedRef.current || rollTimerRef.current !== null || currentAiTurn) return;
    if (current.match.phase !== 'playing') return;
    dispatch({ type: 'UNDO', now: Date.now() });
  }, []);

  const newGame = useCallback(() => {
    cancelPendingRoll();
    stopConfetti();
    dispatch({ type: 'NEW_GAME', now: Date.now() });
  }, [cancelPendingRoll]);

  const dismissVictory = useCallback(() => dispatch({ type: 'DISMISS_VICTORY' }), []);

  const setConfig = useCallback(
    (patch: Partial<GameConfig>) => dispatch({ type: 'SET_CONFIG', patch, now: Date.now() }),
    [],
  );
  const setVsAi = useCallback(
    (value: boolean) => dispatch({ type: 'SET_VS_AI', value, now: Date.now() }),
    [],
  );
  const setAiDifficulty = useCallback(
    (value: AiDifficulty) => dispatch({ type: 'SET_AI_DIFFICULTY', value }),
    [],
  );
  const setThemeMode = useCallback(
    (value: typeof ui.themeMode) => dispatch({ type: 'SET_THEME', value }),
    [],
  );
  const setAccent = useCallback(
    (value: typeof ui.accent) => dispatch({ type: 'SET_ACCENT', value }),
    [],
  );
  const setMuted = useCallback((value: boolean) => dispatch({ type: 'SET_MUTED', value }), []);
  const toggleMuted = useCallback(
    () => dispatch({ type: 'SET_MUTED', value: !stateRef.current.ui.muted }),
    [],
  );
  const renamePlayer = useCallback(
    (seat: Seat, name: string) => dispatch({ type: 'RENAME_PLAYER', seat, name }),
    [],
  );
  const clearHistory = useCallback(() => dispatch({ type: 'CLEAR_HISTORY' }), []);
  const resetStats = useCallback(() => dispatch({ type: 'RESET_STATS' }), []);

  // Pause/resume the local turn clock around overlays.
  useEffect(() => {
    if (paused) dispatch({ type: 'PAUSE_CLOCK', now: Date.now() });
  }, [paused, state.timer.endsAt, state.match.turnIndex, state.match.phase]);

  const previousPausedRef = useRef(paused);
  useEffect(() => {
    if (previousPausedRef.current && !paused) {
      dispatch({ type: 'RESUME_CLOCK', now: Date.now() });
    }
    previousPausedRef.current = paused;
  }, [paused]);

  // A persisted, runnable clock resumes after a reload.
  useEffect(() => {
    if (!pausedRef.current) dispatch({ type: 'RESUME_CLOCK', now: Date.now() });
  }, []);

  // Deadline-driven local timer: ticks visually about once per second.
  const endsAt = state.timer.endsAt;
  useEffect(() => {
    if (paused || endsAt === null) return;

    let cancelled = false;
    let timeoutId = 0;

    const tick = (): void => {
      if (cancelled) return;
      const now = Date.now();
      dispatch({ type: 'TICK', now });
      if (now >= endsAt) return;
      const delay = Math.max(20, Math.min(1000, endsAt - now));
      timeoutId = window.setTimeout(tick, delay);
    };

    timeoutId = window.setTimeout(tick, Math.max(0, Math.min(1000, endsAt - Date.now())));
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [endsAt, paused]);

  // AI turn scheduler. Every state change re-evaluates the current legal move.
  const aiCanAct = ui.vsAi && playing && activeSeat === 1 && !paused && !isRolling;
  useEffect(() => {
    if (!aiCanAct) return;
    const timeoutId = window.setTimeout(() => {
      const current = stateRef.current;
      if (pausedRef.current || rollTimerRef.current !== null) return;
      if (
        !current.ui.vsAi ||
        current.match.phase !== 'playing' ||
        current.match.activeSeat !== 1
      ) {
        return;
      }
      const action = chooseAiAction(current.match, current.ui.aiDifficulty);
      if (action === 'hold') holdInternal(true);
      else rollInternal(true);
    }, AI_THINK_MS);
    return () => window.clearTimeout(timeoutId);
  }, [
    aiCanAct,
    match.eventSeq,
    match.turnIndex,
    activeSeat,
    ui.vsAi,
    ui.aiDifficulty,
    rollInternal,
    holdInternal,
  ]);

  const canRoll = playing && !paused && !isRolling && !aiTurn;
  const canHold = canRoll && match.players[activeSeat].current > 0;
  const undoSnapshot = state.undo.snapshot;
  const canUndo =
    canRoll &&
    undoSnapshot !== null &&
    !state.undo.used &&
    undoSnapshot.turnIndex === match.turnIndex &&
    match.players[activeSeat].current > 0;

  const timerVisible = match.config.timerEnabled && playing && !aiTurn;
  const secondsLeft = Math.ceil(Math.max(0, state.timer.remainingMs) / 1000);
  const warnAt = Math.min(8, Math.ceil(match.config.timerDuration / 3));
  const timerWarn = timerVisible && secondsLeft <= warnAt;

  useEffect(() => {
    const previous = previousSecondsRef.current;
    if (
      !paused &&
      timerVisible &&
      secondsLeft > 0 &&
      secondsLeft <= warnAt &&
      previous !== null &&
      secondsLeft < previous
    ) {
      sfx.tick();
    }
    previousSecondsRef.current = timerVisible ? secondsLeft : null;
  }, [secondsLeft, paused, timerVisible, warnAt]);

  return {
    state,
    match,
    ui,
    names: state.names,
    lifetime: state.lifetime,
    activeSeat,
    aiTurn,
    isRolling,
    pendingDice,
    rollSeq,
    canRoll,
    canHold,
    canUndo,
    undoVisible: canUndo,
    timer: {
      visible: timerVisible,
      seconds: secondsLeft,
      totalSeconds: match.config.timerDuration,
      warn: timerWarn,
    },
    aiThinking: playing && aiTurn && !isRolling && !paused,
    victoryOpen: match.phase === 'finished' && !state.victoryDismissed,
    paused,
    roll,
    hold,
    undo,
    newGame,
    playAgain: newGame,
    dismissVictory,
    setConfig,
    setVsAi,
    setAiDifficulty,
    setThemeMode,
    setAccent,
    setMuted,
    toggleMuted,
    renamePlayer,
    clearHistory,
    resetStats,
  };
}

export type PigGame = ReturnType<typeof usePigGame>;
