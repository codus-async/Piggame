import { useEffect, useRef } from 'react';
import { Dices, PiggyBank, Timer, Undo2 } from 'lucide-react';
import type { EngineEventType, MatchPhase, Seat } from '@shared/types';
import { Button } from '@/components/ui/button';
import { playOnce } from '@/lib/motion';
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
  const burstRef = useRef<HTMLSpanElement>(null);
  const burstAnimRef = useRef<Animation | null>(null);
  const seenEventSeqRef = useRef(eventSeq);

  // DOM-side result ripple for the SVG fallback and reduced-motion users.
  // (The 3D tabletop renders its own shockwave rings on the WebGL layer.)
  useEffect(() => {
    if (eventSeq === seenEventSeqRef.current) return;
    seenEventSeqRef.current = eventSeq;
    if (!eventType || eventType === 'matchStart' || eventType === 'rematch') {
      return;
    }
    const danger = eventType === 'bust' || eventType === 'snakeEyes';
    const big = eventType === 'win' || eventType === 'hold' || eventType === 'snakeEyes';
    burstAnimRef.current?.cancel();
    burstAnimRef.current = playOnce(
      burstRef.current,
      [
        { opacity: 0, transform: 'scale(0.42)' },
        { opacity: danger ? 0.7 : 0.5, transform: 'scale(0.72)', offset: 0.18 },
        {
          opacity: 0,
          transform: `scale(${big ? 1.5 : 1.2})`,
        },
      ],
      { duration: big ? 640 : 480, easing: 'cubic-bezier(0.16, 0.8, 0.3, 1)' },
    );
  }, [eventSeq, eventType]);

  useEffect(() => {
    return () => burstAnimRef.current?.cancel();
  }, []);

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
        aria-label="Dice"
        aria-busy={rolling}
        data-rolling={rolling || undefined}
        data-bust={busting || undefined}
        data-result={dangerEvent ? 'danger' : eventSeq > 0 ? 'accent' : undefined}
        data-count={dice.length}
      >
        <span
          ref={burstRef}
          className="pig-stage-burst"
          data-kind={dangerEvent ? 'danger' : 'accent'}
          aria-hidden="true"
        />
        <Dice3DStage
          dice={dice}
          rolling={rolling}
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
          onClick={onRoll}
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
