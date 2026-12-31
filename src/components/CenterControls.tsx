import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Dices, PiggyBank, Timer, Undo2 } from 'lucide-react';
import type { EngineEventType, MatchPhase, Seat } from '@shared/types';
import type { DiceRollDirection } from '@/lib/diceRoll';
import { Button } from '@/components/ui/button';
import { Die, type DieAnimation } from './Die';
import { Dice3DStage, type Dice3DPlayer } from './Dice3DStage';

export interface DieView {
  value: number | null;
  bust: boolean;
  dim: boolean;
  animation: DieAnimation;
  tumble: boolean;
}

interface CenterControlsProps {
  timer: {
    visible: boolean;
    seconds: number;
    totalSeconds: number;
    warn: boolean;
  };
  dice: DieView[];
  canRoll: boolean;
  canHold: boolean;
  canUndo: boolean;
  undoVisible: boolean;
  rolling: boolean;
  /** Result faces known at launch (local rolls), for physics pre-simulation. */
  rollTargetValues?: number[] | null;
  /** Increments for every roll so the 3D dice start physics even on fast replies. */
  rollSeq: number;
  players: [Dice3DPlayer, Dice3DPlayer];
  targetScore: number;
  activeSeat: Seat;
  phase: MatchPhase | 'waiting';
  winner: Seat | null;
  eventSeq: number;
  eventType: EngineEventType | null;
  eventSeat: Seat | null;
  onRoll: () => void;
  onHold: () => void;
  onUndo: () => void;
}

export function CenterControls({
  timer,
  dice,
  canRoll,
  canHold,
  canUndo,
  undoVisible,
  rolling,
  rollTargetValues,
  rollSeq,
  players,
  targetScore,
  activeSeat,
  phase,
  winner,
  eventSeq,
  eventType,
  eventSeat,
  onRoll,
  onHold,
  onUndo,
}: CenterControlsProps) {
  const [rollStrength, setRollStrength] = useState(0.9);
  const [rollDirection, setRollDirection] = useState<DiceRollDirection>({ x: 0, y: 0 });
  const flickStart = useRef<{
    pointerId: number;
    x: number;
    y: number;
    time: number;
  } | null>(null);
  const wasRolling = useRef(rolling);

  // Direction and strength describe the throw that was just made; clear them
  // once it lands so AI/opponent/keyboard throws use the neutral launch.
  useEffect(() => {
    if (wasRolling.current && !rolling) {
      setRollStrength(0.9);
      setRollDirection({ x: 0, y: 0 });
    }
    wasRolling.current = rolling;
  }, [rolling]);

  function beginDiceFlick(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!canRoll || rolling || event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button')) return;
    flickStart.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: performance.now(),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function finishDiceFlick(event: ReactPointerEvent<HTMLDivElement>): void {
    const start = flickStart.current;
    flickStart.current = null;
    if (!start || start.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const elapsed = performance.now() - start.time;
    const distance = Math.hypot(dx, dy);
    if (canRoll && !rolling && elapsed <= 500 && distance >= 30 && distance / elapsed >= 0.16) {
      const speed = distance / Math.max(1, elapsed);
      const flickPower = Math.max(0, Math.min(1, (speed - 0.16) / 0.95));
      setRollStrength(0.75 + flickPower * 0.8);
      setRollDirection({ x: dx / distance, y: dy / distance });
      onRoll();
    }
  }

  function rollFromButton(): void {
    // Zero direction asks the physics launch to pick a random throw angle.
    setRollStrength(0.9);
    setRollDirection({ x: 0, y: 0 });
    onRoll();
  }

  const timerPct =
    timer.totalSeconds > 0
      ? Math.max(0, Math.min(1, timer.seconds / timer.totalSeconds))
      : 0;
  const busting = dice.some(die => die.bust && die.animation === 'bust');
  const dangerEvent = eventType === 'bust' || eventType === 'snakeEyes';

  return (
    <div className="pig-center">
      <div className="pig-timer-slot">
        <span
          className="pig-timer"
          data-visible={timer.visible}
          data-warn={timer.visible && timer.warn}
          aria-hidden={!timer.visible}
          aria-label={
            timer.visible
              ? `${timer.seconds} seconds left in this turn`
              : undefined
          }
        >
          <span
            className="pig-timer-fill"
            aria-hidden="true"
            style={{ transform: `scaleX(${timerPct})` }}
          />
          <Timer className="pig-timer-icon" size={12} aria-hidden="true" />
          <span
            className="pig-timer-value"
            key={timer.visible ? timer.seconds : 'idle'}
          >
            {timer.seconds}s
          </span>
        </span>
      </div>

      <div
        className="pig-dice-stage"
        role="group"
        aria-label={canRoll && !rolling ? 'Dice. Flick to roll.' : 'Dice'}
        aria-busy={rolling}
        data-flickable={canRoll && !rolling || undefined}
        data-rolling={rolling || undefined}
        data-bust={busting || undefined}
        data-result={dangerEvent ? 'danger' : eventSeq > 0 ? 'accent' : undefined}
        data-count={dice.length}
        onPointerDown={beginDiceFlick}
        onPointerUp={finishDiceFlick}
        onPointerCancel={() => { flickStart.current = null; }}
      >
        <Dice3DStage
          dice={dice}
          rolling={rolling}
          targetValues={rollTargetValues}
          rollSeq={rollSeq}
          rollStrength={rollStrength}
          rollDirection={rollDirection}
          players={players}
          targetScore={targetScore}
          activeSeat={activeSeat}
          phase={phase}
          winner={winner}
          eventSeq={eventSeq}
          eventType={eventType}
          eventSeat={eventSeat}
        >
          {dice.map((die, index) => (
            <Die
              key={index}
              value={die.value}
              bust={die.bust}
              dim={die.dim}
              animation={die.animation}
              tumble={die.tumble}
            />
          ))}
        </Dice3DStage>
      </div>

      <div className="pig-actions">
        <Button
          type="button"
          size="lg"
          className="pig-action-btn pig-action-btn--roll w-full justify-between"
          data-busy={rolling || undefined}
          onClick={rollFromButton}
          disabled={!canRoll}
          title="Roll the dice (R or Space)"
        >
          <span className="pig-action-label">
            <Dices className="pig-action-icon" size={16} aria-hidden="true" />
            <span>Roll</span>
          </span>
          <kbd className="pig-btn-kbd" aria-hidden="true">
            R
          </kbd>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="pig-action-btn pig-action-btn--hold w-full justify-between"
          onClick={onHold}
          disabled={!canHold}
          title="Bank your current turn (H or Enter)"
        >
          <span className="pig-action-label">
            <PiggyBank className="pig-action-icon" size={16} aria-hidden="true" />
            <span>Hold</span>
          </span>
          <kbd className="pig-btn-kbd" aria-hidden="true">
            H
          </kbd>
        </Button>
        <div className="pig-undo-slot" data-visible={undoVisible}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="pig-undo-btn"
            data-visible={undoVisible}
            disabled={!canUndo}
            tabIndex={undoVisible ? 0 : -1}
            aria-hidden={!undoVisible}
            onClick={onUndo}
            title="Undo last safe roll (U)"
          >
            <Undo2 className="pig-undo-icon" size={13} aria-hidden="true" />
            <span>Undo</span>
            <kbd className="pig-btn-kbd" aria-hidden="true">
              U
            </kbd>
          </Button>
        </div>
      </div>
    </div>
  );
}
