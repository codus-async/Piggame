import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ActivityDialog } from '@/components/ActivityDialog';
import { CenterControls, type DieView } from '@/components/CenterControls';
import { ConfettiCanvas } from '@/components/ConfettiCanvas';
import { Header } from '@/components/Header';
import { OnlineDialog } from '@/components/OnlineDialog';
import { PlayerPanel } from '@/components/PlayerPanel';
import { SettingsPopover } from '@/components/SettingsPopover';
import { VictoryDialog, type OnlineRematchControls } from '@/components/VictoryDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Toaster } from '@/components/ui/sonner';
import { useOnlineGame } from '@/hooks/useOnlineGame';
import { usePigGame } from '@/hooks/usePigGame';
import { sfx, warmSfx } from '@/lib/audio';
import { stopConfetti } from '@/lib/confetti';
import { playOnce } from '@/lib/motion';
import { readRoomFromLocation } from '@/lib/online/client';
import { loadLocalState } from '@/lib/storage';
import type {
  AiDifficulty,
  DiceState,
  EngineEvent,
  GameConfig,
  Seat,
} from '@shared/types';

type ConfirmKind = 'new-game' | 'leave-room' | null;

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function buildDiceView(
  config: GameConfig,
  dice: DiceState,
  rolling: boolean,
  lastEvent: EngineEvent | null,
): DieView[] {
  const count = config.twoDice ? 2 : 1;
  if (rolling) {
    return Array.from({ length: count }, () => ({
      value: null,
      bust: false,
      dim: false,
      animation: 'none' as const,
      tumble: true,
    }));
  }
  const busting =
    dice.bust && (lastEvent?.type === 'bust' || lastEvent?.type === 'snakeEyes');
  return Array.from({ length: count }, (_, index) => {
    const raw = dice.values[index];
    const value = typeof raw === 'number' && raw >= 1 && raw <= 6 ? raw : null;
    return {
      value,
      bust: dice.bust,
      dim: dice.dim,
      animation: busting ? ('bust' as const) : ('none' as const),
      tumble: false,
    };
  });
}

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [onlineOpen, setOnlineOpen] = useState(
    () => readRoomFromLocation().code !== null,
  );
  const [confirm, setConfirm] = useState<ConfirmKind>(null);
  // Only used as the default display name when auto-joining from ?room=CODE.
  const [savedName] = useState(() => loadLocalState().names[0]);
  const shellRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLElement>(null);
  const accentSweepRef = useRef<HTMLSpanElement>(null);
  const boardAnimRef = useRef<Animation | null>(null);
  const sweepAnimRef = useRef<Animation | null>(null);
  const seenEventSeqRef = useRef<number | null>(null);
  const seenAccentRef = useRef<string | null>(null);

  const online = useOnlineGame({ defaultName: savedName });
  const local = usePigGame({
    paused:
      settingsOpen ||
      activityOpen ||
      onlineOpen ||
      confirm !== null ||
      online.active,
  });

  const onlineView = online.active ? online.snapshot : null;
  const inOnlineRoom = onlineView !== null;
  const viewMatch = onlineView ? onlineView.match : local.match;
  const viewConfig = viewMatch.config;
  const viewEventType = viewMatch.lastEvent?.type ?? null;
  const viewEventSeat = viewMatch.lastEvent?.seat ?? null;
  const viewPhase =
    inOnlineRoom && onlineView?.status === 'waiting' ? 'waiting' : viewMatch.phase;
  const viewNames: [string, string] = [
    viewMatch.players[0].name,
    viewMatch.players[1].name,
  ];

  // Warm up Web Audio after the first gesture while the browser is idle, so
  // creating the AudioContext never stalls the tap or the first Roll.
  useEffect(() => {
    const warm = (): void => warmSfx();
    window.addEventListener('pointerdown', warm, { capture: true, once: true, passive: true });
    window.addEventListener('keydown', warm, { capture: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', warm, { capture: true });
      window.removeEventListener('keydown', warm, { capture: true });
    };
  }, []);

  // Apply appearance preferences to <html>.
  useEffect(() => {
    const root = document.documentElement;
    const dark = local.ui.themeMode === 'dark';
    root.classList.toggle('dark', dark);
    root.classList.toggle('light', !dark);
    root.dataset.accent = local.ui.accent;
    root.style.colorScheme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#09090b' : '#f4f4f5');
  }, [local.ui.themeMode, local.ui.accent]);

  // A light accent sweep across the shell when the player picks a new palette.
  useEffect(() => {
    if (seenAccentRef.current === null) {
      seenAccentRef.current = local.ui.accent;
      return;
    }
    if (seenAccentRef.current === local.ui.accent) return;
    seenAccentRef.current = local.ui.accent;
    sweepAnimRef.current?.cancel();
    sweepAnimRef.current = playOnce(
      accentSweepRef.current,
      [
        { opacity: 0, transform: 'translateX(-120%) skewX(-18deg)' },
        { opacity: 0.55, transform: 'translateX(-10%) skewX(-18deg)', offset: 0.4 },
        { opacity: 0, transform: 'translateX(130%) skewX(-18deg)' },
      ],
      { duration: 760, easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)' },
    );
  }, [local.ui.accent]);

  // Whole-board reaction to authoritative events: a short shake on busts and
  // snake eyes, a soft lift on holds. Dialogs, panels and confetti animate too.
  useEffect(() => {
    if (seenEventSeqRef.current === null) {
      seenEventSeqRef.current = viewMatch.eventSeq;
      return;
    }
    if (seenEventSeqRef.current === viewMatch.eventSeq) return;
    seenEventSeqRef.current = viewMatch.eventSeq;
    const type = viewEventType;
    if (!type) return;
    boardAnimRef.current?.cancel();
    if (type === 'bust' || type === 'snakeEyes') {
      const strong = type === 'snakeEyes';
      boardAnimRef.current = playOnce(
        boardRef.current,
        [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: `translate3d(${strong ? -5 : -3}px, 0, 0)`, offset: 0.16 },
          { transform: `translate3d(${strong ? 4 : 3}px, 0, 0)`, offset: 0.34 },
          { transform: `translate3d(${strong ? -2 : -1}px, 0, 0)`, offset: 0.54 },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: strong ? 460 : 360, easing: 'ease-out' },
      );
    } else if (type === 'hold' || type === 'undo') {
      boardAnimRef.current = playOnce(
        boardRef.current,
        [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: 'translate3d(0, -2px, 0)', offset: 0.35 },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: 360, easing: 'cubic-bezier(0.22, 1.2, 0.36, 1)' },
      );
    }
  }, [viewMatch.eventSeq, viewEventType]);

  useEffect(() => {
    return () => {
      boardAnimRef.current?.cancel();
      sweepAnimRef.current?.cancel();
    };
  }, []);

  // Online turn countdown is driven by the server's absolute deadline.
  const [onlineNow, setOnlineNow] = useState(() => Date.now());
  const onlineTimerActive =
    onlineView !== null &&
    onlineView.status === 'playing' &&
    onlineView.match.config.timerEnabled &&
    onlineView.turnEndsAt !== null;
  const onlineEndsAt = onlineTimerActive && onlineView ? onlineView.turnEndsAt : null;

  useEffect(() => {
    if (onlineEndsAt === null) return;
    setOnlineNow(Date.now());
    let lastSeconds: number | null = null;
    const id = window.setInterval(() => {
      const now = Date.now();
      const remaining = Math.max(0, onlineEndsAt - (now + online.clockOffsetMs));
      const seconds = Math.ceil(remaining / 1000);
      // Only re-render when the visible second changes (about 1 Hz), not on
      // every polling tick. This keeps lower-end mobile devices responsive.
      if (seconds !== lastSeconds) {
        lastSeconds = seconds;
        setOnlineNow(now);
      }
    }, 150);
    return () => window.clearInterval(id);
  }, [onlineEndsAt, online.clockOffsetMs]);

  const onlineRemainingMs =
    onlineEndsAt === null
      ? 0
      : Math.max(
          0,
          onlineEndsAt - (Math.max(onlineNow, Date.now()) + online.clockOffsetMs),
        );

  const timerView =
    inOnlineRoom && onlineView
      ? (() => {
          const visible =
            onlineView.status === 'playing' &&
            onlineView.match.config.timerEnabled &&
            onlineEndsAt !== null;
          const seconds = Math.ceil(onlineRemainingMs / 1000);
          const warnAt = Math.min(
            8,
            Math.ceil(onlineView.match.config.timerDuration / 3),
          );
          return {
            visible,
            seconds,
            totalSeconds: onlineView.match.config.timerDuration,
            warn: visible && seconds <= warnAt,
          };
        })()
      : local.timer;

  // Soft tick for the last seconds of an online turn.
  const previousOnlineSecondsRef = useRef<number | null>(null);
  useEffect(() => {
    const previous = previousOnlineSecondsRef.current;
    const current = timerView.visible ? timerView.seconds : null;
    if (
      current !== null &&
      previous !== null &&
      current > 0 &&
      current < previous &&
      timerView.warn
    ) {
      sfx.tick();
    }
    previousOnlineSecondsRef.current = current;
  }, [timerView.visible, timerView.seconds, timerView.warn]);

  const onlineRolling = onlineView !== null && online.pendingKind === 'roll';
  const rolling = (!inOnlineRoom && local.isRolling) || onlineRolling;
  const rollSeq = Math.max(local.rollSeq, online.rollSeq);
  const diceView = buildDiceView(viewConfig, viewMatch.dice, rolling, viewMatch.lastEvent);

  const canRoll = onlineView ? online.canRoll : local.canRoll;
  const canHold = onlineView ? online.canHold : local.canHold;
  const canUndo = onlineView ? false : local.canUndo;

  const handleRoll = (): void => {
    if (onlineView) online.roll();
    else local.roll();
  };
  const handleHold = (): void => {
    if (onlineView) online.hold();
    else local.hold();
  };
  const handleUndo = (): void => {
    if (!onlineView) local.undo();
  };

  const handleRename = useCallback(
    (seat: Seat, name: string): void => {
      if (online.active) {
        if (seat === online.seat) online.renamePlayer(name);
        return;
      }
      local.renamePlayer(seat, name);
    },
    [online.active, online.seat, online.renamePlayer, local.renamePlayer],
  );

  const handleConfigPatch = (patch: Partial<GameConfig>): void => {
    if (onlineView) online.updateSettings(patch);
    else local.setConfig(patch);
  };

  const makePanel = (seat: Seat) => {
    const player = viewMatch.players[seat];
    let meta = '';
    let presence: boolean | 'waiting' | undefined;
    let canRename = false;
    let aiThinking = false;
    let active = false;

    if (onlineView) {
      const me = online.seat ?? 0;
      const isMe = me === seat;
      const filled = seat === 0 || onlineView.status !== 'waiting';
      const onlineNowSeat = filled && onlineView.presence[seat];
      presence = filled ? onlineNowSeat : 'waiting';
      canRename = online.phase === 'connected' && isMe;
      active = onlineView.status === 'playing' && viewMatch.activeSeat === seat;

      if (!filled) {
        meta = 'Waiting for opponent…';
      } else if (onlineView.status === 'waiting') {
        meta = isMe ? 'You · Host' : 'Host';
      } else if (onlineView.status === 'finished') {
        meta =
          viewMatch.winner === seat
            ? isMe
              ? 'You · Winner'
              : 'Winner'
            : isMe
              ? 'You'
              : 'Opponent';
      } else if (!onlineNowSeat) {
        meta = isMe ? 'You · Offline' : 'Offline';
      } else if (viewMatch.activeSeat === seat) {
        if (isMe && online.pendingKind === 'roll') meta = 'Rolling…';
        else if (isMe && online.pendingKind === 'hold') meta = 'Holding…';
        else meta = isMe ? 'Your turn' : 'Opponent’s turn';
      } else {
        meta = isMe ? 'You · Waiting' : 'Opponent · Waiting';
      }
    } else {
      const aiSeat = local.ui.vsAi && seat === 1;
      aiThinking = aiSeat && local.aiThinking;
      canRename = !aiSeat;
      active = viewMatch.phase === 'playing' && viewMatch.activeSeat === seat;

      if (aiSeat) {
        meta = aiThinking
          ? 'Thinking…'
          : `AI · ${capitalize(local.ui.aiDifficulty)}`;
      } else if (viewMatch.phase === 'finished') {
        meta = viewMatch.winner === seat ? 'Winner' : 'Finished';
      } else if (active) {
        meta = local.isRolling ? 'Rolling…' : 'Your turn';
      } else {
        meta = 'Waiting';
      }
    }

    return {
      seat,
      name: player.name,
      score: player.score,
      current: player.current,
      targetScore: viewConfig.targetScore,
      active,
      winner: viewMatch.phase === 'finished' && viewMatch.winner === seat,
      phase: viewMatch.phase,
      meta,
      presence,
      canRename,
      onRename: handleRename,
      aiThinking,
      animateCurrentKey: player.current,
      eventSeq: viewMatch.eventSeq,
      eventType: viewEventType,
      eventSeat: viewEventSeat,
    };
  };

  const handleOnlineOpenChange = (open: boolean): void => {
    if (open) {
      setOnlineOpen(true);
      return;
    }
    if (
      !online.snapshot &&
      (online.phase === 'connecting' || online.phase === 'error')
    ) {
      online.leaveRoom();
    }
    setOnlineOpen(false);
  };

  const handleLeaveRoom = (): void => {
    online.leaveRoom();
    setOnlineOpen(false);
    stopConfetti();
    toast('Left the room', { duration: 1600 });
  };

  const hasLocalProgress =
    local.match.phase === 'playing' &&
    (local.match.players[0].score > 0 ||
      local.match.players[1].score > 0 ||
      local.match.players[0].current > 0 ||
      local.match.players[1].current > 0);

  const requestNewGame = (): void => {
    if (inOnlineRoom) {
      setConfirm('leave-room');
      return;
    }
    if (hasLocalProgress) {
      setConfirm('new-game');
      return;
    }
    local.newGame();
  };

  const handleConfirmAction = (): void => {
    if (confirm === 'new-game') {
      local.newGame();
      setConfirm(null);
      return;
    }
    if (confirm === 'leave-room') {
      setOnlineOpen(false);
      setConfirm(null);
      handleLeaveRoom();
    }
  };

  // Victory dialogs (local or online).
  const localVictory = local.victoryOpen && local.match.winner !== null;
  const onlineVictory =
    online.victoryOpen && onlineView !== null && onlineView.match.winner !== null;
  const victoryMatch = onlineVictory && onlineView ? onlineView.match : local.match;
  const victoryWinner = victoryMatch.winner;

  const handleVictoryOpenChange = (open: boolean): void => {
    if (open) return;
    stopConfetti();
    if (onlineVictory) online.dismissVictory();
    else local.dismissVictory();
  };

  const onlineRematch: OnlineRematchControls | undefined =
    onlineVictory && onlineView
      ? {
          seat: online.seat,
          rematchVotes: onlineView.rematchVotes,
          opponentPresent:
            online.seat === null ? false : onlineView.presence[online.seat === 0 ? 1 : 0],
          canRematch: online.canRematch,
          onVoteRematch: online.voteRematch,
          onLeaveRoom: handleLeaveRoom,
        }
      : undefined;

  // Online room info for the settings popover.
  const onlineRoomSettings = onlineView
    ? {
        active: true,
        code: onlineView.code,
        isHost: online.isHost,
        settingsEditable: online.settingsEditable && online.phase === 'connected',
        locked: onlineView.match.settingsLocked || onlineView.status === 'finished',
      }
    : null;

  // Header caption.
  let headerCaption: string;
  if (onlineView) {
    headerCaption =
      online.phase === 'reconnecting'
        ? `Room ${onlineView.code} · Reconnecting…`
        : `Room ${onlineView.code} · First to ${viewConfig.targetScore}`;
  } else {
    headerCaption = `First to ${local.match.config.targetScore} · ${
      local.match.config.twoDice ? '2 dice' : '1 die'
    }${local.match.config.timerEnabled ? ` · ${local.match.config.timerDuration}s` : ''}`;
  }

  const handleClearHistory = (): void => {
    if (inOnlineRoom) return;
    local.clearHistory();
    toast('History cleared', { duration: 1400 });
  };

  const handleResetStats = (): void => {
    if (inOnlineRoom) return;
    local.resetStats();
    toast('Lifetime stats reset', { duration: 1600 });
  };

  // Keyboard shortcuts: R/Space roll, H/Enter hold, U undo, N new game,
  // S settings, M mute. Escape is handled by Radix overlays.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'SELECT' ||
          tag === 'TEXTAREA' ||
          target.isContentEditable
        ) {
          return;
        }
      }

      const key = event.key.toLowerCase();

      if (key === 'm') {
        local.toggleMuted();
        return;
      }

      const modalOpen =
        activityOpen || onlineOpen || confirm !== null || localVictory || onlineVictory;

      if (key === 's') {
        if (modalOpen) return;
        event.preventDefault();
        setSettingsOpen(open => !open);
        return;
      }

      if (modalOpen || settingsOpen) return;

      const interactive =
        target?.closest(
          'button, a, [role="button"], [role="switch"], [role="combobox"], [role="tab"]',
        ) != null;

      if (key === 'r' || key === ' ') {
        if (key === ' ' && interactive) return;
        event.preventDefault();
        if (inOnlineRoom) online.roll();
        else local.roll();
      } else if (key === 'h' || key === 'enter') {
        if (key === 'enter' && interactive) return;
        event.preventDefault();
        if (inOnlineRoom) online.hold();
        else local.hold();
      } else if (key === 'u') {
        if (inOnlineRoom) return;
        event.preventDefault();
        local.undo();
      } else if (key === 'n') {
        if (inOnlineRoom) return;
        event.preventDefault();
        requestNewGame();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="pig-app">
      <ConfettiCanvas />
      <div ref={shellRef} className="pig-shell">
        <span ref={accentSweepRef} className="pig-accent-sweep" aria-hidden="true" />
        <Header
          caption={headerCaption}
          captionLabel={onlineView ? 'Open online room' : 'Game settings'}
          captionOnline={Boolean(onlineView)}
          onCaptionClick={() => {
            if (onlineView) setOnlineOpen(true);
            else setSettingsOpen(open => !open);
          }}
          inRoom={inOnlineRoom}
          newGameLabel={inOnlineRoom ? 'Leave room' : 'New game'}
          newGameTitle={inOnlineRoom ? 'Leave room' : 'New game (N)'}
          onNewGame={requestNewGame}
          activityOpen={activityOpen}
          onActivityOpenChange={setActivityOpen}
          muted={local.ui.muted}
          onToggleMute={local.toggleMuted}
          settingsControl={
            <SettingsPopover
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
              themeMode={local.ui.themeMode}
              accent={local.ui.accent}
              muted={local.ui.muted}
              vsAi={local.ui.vsAi}
              aiDifficulty={local.ui.aiDifficulty}
              config={viewConfig}
              onlineRoom={onlineRoomSettings}
              onThemeMode={local.setThemeMode}
              onAccent={local.setAccent}
              onMuted={local.setMuted}
              onVsAi={value => local.setVsAi(value)}
              onAiDifficulty={(value: AiDifficulty) => local.setAiDifficulty(value)}
              onConfigPatch={handleConfigPatch}
              onOpenOnline={() => {
                setSettingsOpen(false);
                setOnlineOpen(true);
              }}
              onOpenRoom={() => {
                setSettingsOpen(false);
                setOnlineOpen(true);
              }}
            />
          }
        />

        <main ref={boardRef} className="pig-board">
          <PlayerPanel {...makePanel(0)} />
          <CenterControls
            timer={timerView}
            dice={diceView}
            canRoll={canRoll}
            canHold={canHold}
            canUndo={canUndo}
            undoVisible={canUndo}
            rolling={rolling}
            rollTargetValues={!inOnlineRoom ? local.pendingDice : null}
            rollSeq={rollSeq}
            players={[
              {
                score: viewMatch.players[0].score,
                current: viewMatch.players[0].current,
              },
              {
                score: viewMatch.players[1].score,
                current: viewMatch.players[1].current,
              },
            ]}
            targetScore={viewConfig.targetScore}
            activeSeat={viewMatch.activeSeat}
            phase={viewPhase}
            winner={viewMatch.winner}
            eventSeq={viewMatch.eventSeq}
            eventType={viewEventType}
            eventSeat={viewEventSeat}
            onRoll={handleRoll}
            onHold={handleHold}
            onUndo={handleUndo}
          />
          <PlayerPanel {...makePanel(1)} />
        </main>
      </div>

      <span className="sr-only" role="status" aria-live="polite">
        {viewMatch.lastEvent?.message ?? ''}
      </span>

      <ActivityDialog
        open={activityOpen}
        onOpenChange={setActivityOpen}
        match={viewMatch}
        names={viewNames}
        lifetime={onlineView ? null : local.lifetime}
        online={Boolean(onlineView)}
        onClearHistory={handleClearHistory}
        onResetStats={handleResetStats}
      />

      {(localVictory || onlineVictory) && victoryWinner !== null && (
        <VictoryDialog
          open
          onOpenChange={handleVictoryOpenChange}
          winnerSeat={victoryWinner}
          names={[victoryMatch.players[0].name, victoryMatch.players[1].name]}
          winnerScore={victoryMatch.players[victoryWinner].score}
          targetScore={victoryMatch.config.targetScore}
          stats={victoryMatch.stats}
          mode={onlineVictory ? 'online' : 'local'}
          onPlayAgain={() => local.playAgain()}
          online={onlineRematch}
        />
      )}

      <OnlineDialog
        open={onlineOpen}
        onOpenChange={handleOnlineOpenChange}
        online={online}
        name={local.names[0]}
        onNameChange={name => local.renamePlayer(0, name)}
        config={local.match.config}
      />

      <AlertDialog
        open={confirm !== null}
        onOpenChange={open => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === 'leave-room' ? 'Leave this room?' : 'Start a new game?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'leave-room'
                ? `You will disconnect from room ${onlineView?.code ?? ''} on this tab. You can rejoin with the room code while the room is still open.`
                : 'Current scores, the turn in progress and the history for this match will be cleared.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={
                confirm === 'leave-room'
                  ? 'bg-destructive text-white hover:bg-destructive/90'
                  : undefined
              }
              onClick={handleConfirmAction}
            >
              {confirm === 'leave-room' ? 'Leave room' : 'Start new game'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Toaster theme={local.ui.themeMode} position="top-center" />
    </div>
  );
}
