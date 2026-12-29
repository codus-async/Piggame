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
import { emitDiceLandingFeedback, emitGameEventFeedback } from '../lib/feedback';
import { nextRollSequence } from '../lib/diceRoll';
import { sfx } from '../lib/audio';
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
  pendingKind: 'roll' | 'hold' | 'rematch' | null;
  /** Increments once for every roll (own or opponent) to trigger the 3D physics. */
  rollSeq: number;
  latencyMs: number | null;
  clockOffsetMs: number;
  victoryDismissed: boolean;
}

interface PendingAction {
  requestId: string;
  kind: 'roll' | 'hold' | 'rematch';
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
    pendingKind: null,
    rollSeq: 0,
    latencyMs: null,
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
  const pingTimerRef = useRef<number | null>(null);
  const pingSentAtRef = useRef<number | null>(null);
  const pingWatchdogRef = useRef<number | null>(null);
  const sendPingRef = useRef<(() => void) | null>(null);
  const optimisticEventRef = useRef<{ seq: number; type: 'roll' | 'hold' } | null>(null);
  const seenEventSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const clearPingTimer = useCallback(() => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (pingWatchdogRef.current !== null) {
      window.clearTimeout(pingWatchdogRef.current);
      pingWatchdogRef.current = null;
    }
    pingSentAtRef.current = null;
    sendPingRef.current = null;
  }, []);

  const clearPending = useCallback(() => {
    pendingRef.current = null;
    if (pendingTimeoutRef.current !== null) {
      window.clearTimeout(pendingTimeoutRef.current);
      pendingTimeoutRef.current = null;
    }
    setState(previous =>
      previous.pending || previous.pendingKind !== null
        ? { ...previous, pending: false, pendingKind: null }
        : previous,
    );
  }, []);

  const startSession = useCallback(
    (code: string, name: string) => {
      clearReconnectTimer();
      clearPingTimer();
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
        clearPingTimer();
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
              pendingKind: null,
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
            if (finished) {
              if (
                (pending.kind === 'roll' || pending.kind === 'hold') &&
                snapshot.match.eventSeq > pending.eventSeqAtSend
              ) {
                // The roll/hold sound already played when the action was sent.
                optimisticEventRef.current = {
                  seq: snapshot.match.eventSeq,
                  type: pending.kind,
                };
              }
              clearPending();
            }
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
          const receivedAt = Date.now();
          const sentAt = pingSentAtRef.current;
          pingSentAtRef.current = null;
          if (pingWatchdogRef.current !== null) {
            window.clearTimeout(pingWatchdogRef.current);
            pingWatchdogRef.current = null;
          }
          const latency =
            sentAt === null ? null : Math.max(0, Math.round(receivedAt - sentAt));
          // Midpoint clock sync compensates for half the measured round trip.
          const clockOffsetMs =
            sentAt !== null && latency !== null
              ? message.serverNow - (sentAt + latency / 2)
              : message.serverNow - receivedAt;
          setState(previous => ({
            ...previous,
            clockOffsetMs,
            latencyMs: latency ?? previous.latencyMs,
          }));
          return;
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
        let disconnected = false;

        const handleDisconnect = (closeCode: number): void => {
          if (generationRef.current !== generation || disconnected) return;
          disconnected = true;
          if (socketRef.current === socket) socketRef.current = null;
          clearPingTimer();
          clearPending();
          const fatal = fatalCloseMessage(closeCode);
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
            return {
              ...previous,
              phase: 'reconnecting',
              pending: false,
              pendingKind: null,
            };
          });
          clearReconnectTimer();
          reconnectTimerRef.current = window.setTimeout(attach, delay);
        };

        socket.onopen = () => {
          if (generationRef.current !== generation || socketRef.current !== socket) return;
          const hello = {
            type: 'hello',
            protocol: PROTOCOL_VERSION,
            guestId: getGuestId(),
            name: name || defaultNameRef.current,
          } satisfies ClientMessage;
          socket.send(JSON.stringify(hello));

          // Periodic ping keeps NAT mappings alive on mobile networks, keeps
          // the server clock offset fresh, and measures round-trip latency.
          // A missing pong forces a reconnect when a mobile connection goes
          // stale (for example after the device wakes from sleep).
          const sendPing = (): void => {
            if (generationRef.current !== generation || socketRef.current !== socket) return;
            if (socket.readyState !== WebSocket.OPEN) return;
            const sentAt = Date.now();
            pingSentAtRef.current = sentAt;
            if (pingWatchdogRef.current !== null) {
              window.clearTimeout(pingWatchdogRef.current);
            }
            pingWatchdogRef.current = window.setTimeout(() => {
              pingWatchdogRef.current = null;
              if (socketRef.current !== socket || pingSentAtRef.current !== sentAt) return;
              pingSentAtRef.current = null;
              if (socket.readyState === WebSocket.OPEN) {
                try {
                  socket.close(4000, 'ping timeout');
                } catch {
                  // The close handler owns reconnecting.
                }
                // A dead mobile socket can stay in CLOSING without ever
                // emitting close; fall back to an explicit reconnect.
                window.setTimeout(() => {
                  if (socket.readyState !== WebSocket.CLOSED) {
                    handleDisconnect(1006);
                  }
                }, 1_500);
              }
            }, 8_000);
            socket.send(JSON.stringify({ type: 'ping' } satisfies ClientMessage));
          };
          clearPingTimer();
          sendPingRef.current = sendPing;
          sendPing();
          pingTimerRef.current = window.setInterval(sendPing, 20_000);
        };

        socket.onmessage = event => {
          if (generationRef.current !== generation || socketRef.current !== socket) return;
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
          handleDisconnect(event.code);
        };
      };

      attach();
    },
    [clearPending, clearPingTimer, clearReconnectTimer],
  );

  const leaveRoom = useCallback(() => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    clearReconnectTimer();
    clearPingTimer();
    clearPending();
    const socket = socketRef.current;
    socketRef.current = null;
    closeSocketQuietly(socket);
    replaceRoomInHistory(null);
    seenEventSeqRef.current = 0;
    setState(idleState());
  }, [clearPending, clearPingTimer, clearReconnectTimer]);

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
      const pendingKind: PendingAction['kind'] =
        kind === 'rematchVote' ? 'rematch' : kind;
      pendingRef.current = {
        requestId,
        kind: pendingKind,
        eventSeqAtSend: current.snapshot.match.eventSeq,
        seat,
      };
      const sent = sendRaw({ type: kind, requestId });
      if (!sent) {
        clearPending();
        toast.error('The connection is not ready yet. Try again in a moment.');
        return;
      }
      // Immediate audio feedback while the authoritative result is in flight.
      const actingSeat = current.seat;
      if (actingSeat === current.snapshot.match.activeSeat) {
        if (kind === 'roll') sfx.roll();
        else if (
          kind === 'hold' &&
          current.snapshot.match.players[actingSeat].current > 0
        ) {
          sfx.hold();
        }
      }
      setState(previous => ({
        ...previous,
        pending: true,
        pendingKind,
        rollSeq: kind === 'roll' ? nextRollSequence() : previous.rollSeq,
      }));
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
      const event = snapshot.match.lastEvent;
      const optimistic = optimisticEventRef.current;
      const skipOptimisticSound =
        optimistic !== null &&
        optimistic.seq === seq &&
        event?.type === optimistic.type;
      optimisticEventRef.current = null;
      if (event && !skipOptimisticSound) {
        emitGameEventFeedback(event, 'online');
      } else if (event?.type === 'roll' && skipOptimisticSound) {
        emitDiceLandingFeedback();
      }
      // Opponent throws arrive with their result already attached: bump the
      // roll counter so the 3D dice still play a full physics roll and land.
      const isRemoteRoll =
        event !== null &&
        !skipOptimisticSound &&
        event.seat !== null &&
        event.seat !== stateRef.current.seat &&
        (event.type === 'roll' ||
          event.type === 'doubles' ||
          event.type === 'bust' ||
          event.type === 'snakeEyes');
      if (isRemoteRoll) {
        setState(previous => ({ ...previous, rollSeq: nextRollSequence() }));
      }
    } else if (seq < seenEventSeqRef.current) {
      seenEventSeqRef.current = seq;
    }
  }, [revision]);

  // Probe immediately when the device wakes or regains connectivity so a
  // stale mobile socket is detected instead of waiting for the next action.
  useEffect(() => {
    const probe = (): void => {
      if (document.visibilityState === 'visible') sendPingRef.current?.();
    };
    document.addEventListener('visibilitychange', probe);
    window.addEventListener('online', probe);
    window.addEventListener('focus', probe);
    return () => {
      document.removeEventListener('visibilitychange', probe);
      window.removeEventListener('online', probe);
      window.removeEventListener('focus', probe);
    };
  }, []);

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
      clearPingTimer();
      if (pendingTimeoutRef.current !== null) window.clearTimeout(pendingTimeoutRef.current);
      closeSocketQuietly(socketRef.current);
    };
  }, [clearPingTimer, clearReconnectTimer]);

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
    pendingKind: state.pendingKind,
    rollSeq: state.rollSeq,
    latencyMs: state.latencyMs,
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
