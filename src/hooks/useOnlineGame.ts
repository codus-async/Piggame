import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  PROTOCOL_VERSION,
  isValidRoomCode,
  normalizeRoomCode,
  parseJsonMessage,
  parseServerMessage,
  type ClientMessage,
  type RoomSnapshot,
  type ServerMessage,
} from '@shared/protocol';
import { configWithPatch } from '@shared/engine';
import type { GameConfig, Seat } from '@shared/types';
import { emitGameEventFeedback } from '../lib/feedback';
import {
  closeSocketQuietly,
  createRequestId,
  createRoomRequest,
  readRoomFromLocation,
  replaceRoomInHistory,
  roomSocketUrl,
} from '../lib/online/client';
import { getGuestId, rotateGuestId } from '../lib/online/guestId';

export type OnlinePhase = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export interface OnlineError {
  code: string;
  message: string;
}

export interface OnlineState {
  phase: OnlinePhase;
  roomCode: string | null;
  seat: Seat | null;
  snapshot: RoomSnapshot | null;
  error: OnlineError | null;
  pending: boolean;
  clockOffsetMs: number;
  victoryDismissed: boolean;
}

interface PendingAction {
  requestId: string;
  kind: 'action' | 'rematch';
  eventSeqAtSend: number;
  seat: Seat;
}

const RECONNECT_DELAYS = [500, 1000, 2000, 4000, 5000];

function idleState(): OnlineState {
  return {
    phase: 'idle',
    roomCode: null,
    seat: null,
    snapshot: null,
    error: null,
    pending: false,
    clockOffsetMs: 0,
    victoryDismissed: false,
  };
}

function initialStateFromUrl(): OnlineState {
  const { code } = readRoomFromLocation();
  if (!code) return idleState();
  if (!isValidRoomCode(code)) {
    return {
      ...idleState(),
      phase: 'error',
      error: { code: 'INVALID_CODE', message: 'That room code is not valid.' },
    };
  }
  return {
    ...idleState(),
    phase: 'connecting',
    roomCode: code,
  };
}

function fatalCloseMessage(code: number): string | null {
  switch (code) {
    case 4001:
      return 'This room was opened in another tab, so this tab disconnected.';
    case 4002:
      return 'That room no longer exists.';
    case 4003:
      return 'That room is full.';
    case 4004:
      return 'That room has expired.';
    default:
      return null;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export interface UseOnlineGameOptions {
  defaultName: string;
}

export function useOnlineGame({ defaultName }: UseOnlineGameOptions) {
  const [state, setState] = useState<OnlineState>(initialStateFromUrl);

  const stateRef = useRef(state);
  stateRef.current = state;
  const defaultNameRef = useRef(defaultName);
  defaultNameRef.current = defaultName;

  const initialUrlRef = useRef(readRoomFromLocation());
  const socketRef = useRef<WebSocket | null>(null);
  const generationRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const pendingRef = useRef<PendingAction | null>(null);
  const pendingTimeoutRef = useRef<number | null>(null);
  const seenEventSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const clearPending = useCallback(() => {
    pendingRef.current = null;
    if (pendingTimeoutRef.current !== null) {
      window.clearTimeout(pendingTimeoutRef.current);
      pendingTimeoutRef.current = null;
    }
    setState(previous => (previous.pending ? { ...previous, pending: false } : previous));
  }, []);

  const startSession = useCallback(
    (code: string, name: string) => {
      clearReconnectTimer();
      abortRef.current?.abort();
      abortRef.current = null;
      closeSocketQuietly(socketRef.current);
      socketRef.current = null;
      clearPending();
      seenEventSeqRef.current = 0;

      const generation = generationRef.current + 1;
      generationRef.current = generation;
      let attempt = 0;

      replaceRoomInHistory(code);

      const fail = (message: string, errorCode: string): void => {
        if (generationRef.current !== generation) return;
        generationRef.current += 1;
        clearReconnectTimer();
        clearPending();
        const socket = socketRef.current;
        socketRef.current = null;
        closeSocketQuietly(socket);
        replaceRoomInHistory(null);
        seenEventSeqRef.current = 0;
        setState({
          ...idleState(),
          phase: 'error',
          error: { code: errorCode, message },
        });
      };

      const handleMessage = (message: ServerMessage): void => {
        if (generationRef.current !== generation) return;

        if (message.type === 'welcome') {
          attempt = 0;
          seenEventSeqRef.current = message.snapshot.match.eventSeq;
          clearPending();
          setState(previous => {
            const sameRound =
              previous.snapshot?.code === message.snapshot.code &&
              previous.snapshot.round === message.snapshot.round;
            return {
              ...previous,
              phase: 'connected',
              roomCode: message.snapshot.code,
              seat: message.seat,
              snapshot: message.snapshot,
              error: null,
              pending: false,
              clockOffsetMs: message.snapshot.serverNow - Date.now(),
              victoryDismissed:
                message.snapshot.status === 'finished' && sameRound
                  ? previous.victoryDismissed
                  : false,
            };
          });
          return;
        }

        if (message.type === 'state') {
          const snapshot = message.snapshot;
          const pending = pendingRef.current;
          if (pending) {
            const finished =
              pending.kind === 'rematch'
                ? snapshot.status !== 'finished' || snapshot.rematchVotes[pending.seat]
                : snapshot.match.eventSeq > pending.eventSeqAtSend;
            if (finished) clearPending();
          }

          setState(previous => {
            if (
              previous.snapshot &&
              previous.snapshot.code === snapshot.code &&
              snapshot.revision < previous.snapshot.revision
            ) {
              return previous;
            }
            const roundChanged =
              previous.snapshot !== null && previous.snapshot.round !== snapshot.round;
            return {
              ...previous,
              phase: 'connected',
              roomCode: snapshot.code,
              snapshot,
              error: null,
              clockOffsetMs: snapshot.serverNow - Date.now(),
              victoryDismissed:
                snapshot.status === 'finished' && !roundChanged
                  ? previous.victoryDismissed
                  : false,
            };
          });
          return;
        }

        if (message.type === 'error') {
          if (message.requestId && pendingRef.current?.requestId === message.requestId) {
            clearPending();
          }
          if (message.fatal) {
            fail(message.message, message.code);
            return;
          }
          toast.error(message.message);
          return;
        }

        if (message.type === 'pong') {
          setState(previous => ({
            ...previous,
            clockOffsetMs: message.serverNow - Date.now(),
          }));
        }
      };

      const attach = (): void => {
        if (generationRef.current !== generation) return;
        let socket: WebSocket;
        try {
          socket = new WebSocket(roomSocketUrl(code));
        } catch {
          fail('Could not connect to the game server.', 'CONNECT_FAILED');
          return;
        }
        socketRef.current = socket;

        socket.onopen = () => {
          if (generationRef.current !== generation) return;
          const hello = {
            type: 'hello',
            protocol: PROTOCOL_VERSION,
            guestId: getGuestId(),
            name: name || defaultNameRef.current,
          } satisfies ClientMessage;
          socket.send(JSON.stringify(hello));
        };

        socket.onmessage = event => {
          if (generationRef.current !== generation) return;
          if (typeof event.data !== 'string') return;
          const parsed = parseJsonMessage(event.data);
          const message = parseServerMessage(parsed);
          if (!message) return;
          handleMessage(message);
        };

        socket.onerror = () => {
          // onclose follows and owns retry/failure behavior.
        };

        socket.onclose = event => {
          if (generationRef.current !== generation) return;
          if (socketRef.current === socket) socketRef.current = null;
          clearPending();
          const fatal = fatalCloseMessage(event.code);
          if (fatal) {
            fail(fatal, 'CONNECTION_CLOSED');
            return;
          }

          attempt += 1;
          const delay = RECONNECT_DELAYS[Math.min(attempt - 1, RECONNECT_DELAYS.length - 1)];
          if (stateRef.current.phase !== 'reconnecting') {
            toast('Connection lost — reconnecting…', { duration: 2400 });
          }
          setState(previous => {
            if (previous.roomCode !== code || !previous.snapshot) return previous;
            return { ...previous, phase: 'reconnecting', pending: false };
          });
          clearReconnectTimer();
          reconnectTimerRef.current = window.setTimeout(attach, delay);
        };
      };

      attach();
    },
    [clearPending, clearReconnectTimer],
  );

  const leaveRoom = useCallback(() => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    clearReconnectTimer();
    clearPending();
    const socket = socketRef.current;
    socketRef.current = null;
    closeSocketQuietly(socket);
    replaceRoomInHistory(null);
    seenEventSeqRef.current = 0;
    setState(idleState());
  }, [clearPending, clearReconnectTimer]);

  const resetSession = useCallback(() => {
    leaveRoom();
  }, [leaveRoom]);

  const createRoom = useCallback(
    async (name: string, config: GameConfig): Promise<void> => {
      generationRef.current += 1;
      const generation = generationRef.current;
      clearReconnectTimer();
      clearPending();
      closeSocketQuietly(socketRef.current);
      socketRef.current = null;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      replaceRoomInHistory(null);
      seenEventSeqRef.current = 0;
      setState({
        ...idleState(),
        phase: 'connecting',
      });

      try {
        const { code } = await createRoomRequest(
          { guestId: getGuestId(), name: name || defaultNameRef.current, config },
          controller.signal,
        );
        if (generation !== generationRef.current) return;
        setState(previous => ({ ...previous, roomCode: code }));
        startSession(code, name || defaultNameRef.current);
      } catch (error) {
        if (generation !== generationRef.current) return;
        if ((error as { name?: string }).name === 'AbortError') return;
        setState(previous => ({
          ...previous,
          phase: 'error',
          roomCode: null,
          snapshot: null,
          error: { code: 'CREATE_FAILED', message: errorMessage(error) },
        }));
      }
    },
    [clearPending, clearReconnectTimer, startSession],
  );

  const joinRoom = useCallback(
    (rawCode: string, name: string): void => {
      const code = normalizeRoomCode(rawCode);
      if (!code) {
        setState({
          ...idleState(),
          phase: 'error',
          error: { code: 'INVALID_CODE', message: 'Enter a valid 5-character room code.' },
        });
        return;
      }
      abortRef.current?.abort();
      abortRef.current = null;
      generationRef.current += 1;
      closeSocketQuietly(socketRef.current);
      socketRef.current = null;
      clearPending();
      seenEventSeqRef.current = 0;
      setState({
        ...idleState(),
        phase: 'connecting',
        roomCode: code,
      });
      startSession(code, name || defaultNameRef.current);
    },
    [clearPending, startSession],
  );

  const dismissVictory = useCallback(() => {
    setState(previous => (previous.victoryDismissed ? previous : { ...previous, victoryDismissed: true }));
  }, []);

  const sendRaw = useCallback((message: ClientMessage): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }, []);

  const sendAction = useCallback(
    (kind: 'roll' | 'hold' | 'rematchVote'): void => {
      const current = stateRef.current;
      if (current.phase !== 'connected' || !current.snapshot) return;
      if (pendingRef.current) return;
      if (kind === 'rematchVote' && current.snapshot.status !== 'finished') return;

      const requestId = createRequestId();
      const seat = current.seat ?? 0;
      pendingRef.current = {
        requestId,
        kind: kind === 'rematchVote' ? 'rematch' : 'action',
        eventSeqAtSend: current.snapshot.match.eventSeq,
        seat,
      };
      const sent = sendRaw({ type: kind, requestId });
      if (!sent) {
        clearPending();
        toast.error('The connection is not ready yet. Try again in a moment.');
        return;
      }
      setState(previous => ({ ...previous, pending: true }));
      if (pendingTimeoutRef.current !== null) window.clearTimeout(pendingTimeoutRef.current);
      pendingTimeoutRef.current = window.setTimeout(() => {
        if (pendingRef.current?.requestId !== requestId) return;
        clearPending();
        toast.error('The server did not respond. Please try again.');
      }, 8000);
    },
    [clearPending, sendRaw],
  );

  const roll = useCallback(() => sendAction('roll'), [sendAction]);
  const hold = useCallback(() => sendAction('hold'), [sendAction]);
  const voteRematch = useCallback(() => sendAction('rematchVote'), [sendAction]);

  const renamePlayer = useCallback(
    (name: string): void => {
      sendRaw({ type: 'rename', name });
    },
    [sendRaw],
  );

  const updateSettings = useCallback(
    (patch: Partial<GameConfig>): void => {
      const current = stateRef.current;
      if (!current.snapshot || current.seat !== 0) return;
      if (current.snapshot.match.settingsLocked || current.snapshot.status === 'finished') return;
      const config = configWithPatch(current.snapshot.match, patch);
      sendRaw({ type: 'updateSettings', config });
    },
    [sendRaw],
  );

  // Keep feedback and selected-tab state tied to authoritative events.
  const revision = state.snapshot?.revision ?? 0;
  useEffect(() => {
    const snapshot = stateRef.current.snapshot;
    if (!snapshot) return;
    const seq = snapshot.match.eventSeq;
    if (seq > seenEventSeqRef.current) {
      seenEventSeqRef.current = seq;
      if (snapshot.match.lastEvent) emitGameEventFeedback(snapshot.match.lastEvent, 'online');
    } else if (seq < seenEventSeqRef.current) {
      seenEventSeqRef.current = seq;
    }
  }, [revision]);

  // Initial page load with ?room=CODE joins immediately.
  const autoJoinStartedRef = useRef(false);
  useEffect(() => {
    if (autoJoinStartedRef.current) return;
    autoJoinStartedRef.current = true;

    const initial = stateRef.current;
    const { freshGuest } = initialUrlRef.current;
    if (initial.phase === 'error') {
      replaceRoomInHistory(null);
      return;
    }
    if (initial.phase === 'connecting' && initial.roomCode) {
      if (freshGuest) rotateGuestId();
      const code = initial.roomCode;
      replaceRoomInHistory(code);
      startSession(code, defaultNameRef.current);
    }
  }, [startSession]);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      abortRef.current?.abort();
      clearReconnectTimer();
      if (pendingTimeoutRef.current !== null) window.clearTimeout(pendingTimeoutRef.current);
      closeSocketQuietly(socketRef.current);
    };
  }, [clearReconnectTimer]);

  const snapshot = state.snapshot;
  const connected = state.phase === 'connected' && snapshot !== null;
  const isHost = state.seat === 0;
  const settingsEditable =
    connected &&
    isHost &&
    snapshot !== null &&
    !snapshot.match.settingsLocked &&
    snapshot.status !== 'finished';
  const canAct =
    connected && snapshot !== null && snapshot.status === 'playing' && !state.pending;
  const canRoll = canAct && state.seat === snapshot.match.activeSeat;
  const canHold = canRoll && snapshot.match.players[snapshot.match.activeSeat].current > 0;

  return {
    state,
    phase: state.phase,
    roomCode: state.roomCode,
    seat: state.seat,
    snapshot,
    error: state.error,
    pending: state.pending,
    clockOffsetMs: state.clockOffsetMs,
    victoryDismissed: state.victoryDismissed,
    connected,
    active: snapshot !== null && (state.phase === 'connected' || state.phase === 'reconnecting'),
    isHost,
    settingsEditable,
    canRoll: Boolean(canRoll && !state.pending),
    canHold: Boolean(canHold && !state.pending),
    canRollNow: canRoll,
    canHoldNow: canHold,
    canRematch: connected && snapshot?.status === 'finished' && !state.pending,
    victoryOpen: snapshot?.status === 'finished' && !state.victoryDismissed,
    createRoom,
    joinRoom,
    leaveRoom,
    resetSession,
    roll,
    hold,
    voteRematch,
    renamePlayer,
    updateSettings,
    dismissVictory,
  };
}

export type OnlineGame = ReturnType<typeof useOnlineGame>;
