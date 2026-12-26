import { Timer, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Die, type DieAnimation } from './Die';
import { Dice3DStage } from './Dice3DStage';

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
  onRoll,
  onHold,
  onUndo,
}: CenterControlsProps) {
  const timerPct =
    timer.totalSeconds > 0
      ? Math.max(0, Math.min(1, timer.seconds / timer.totalSeconds))
      : 0;
  const busting = dice.some(die => die.bust && die.animation === 'bust');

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
          <Timer size={12} aria-hidden="true" />
          <span className="pig-timer-value">{timer.seconds}s</span>
        </span>
      </div>

      <div
        className="pig-dice-stage"
        role="group"
        aria-label="Dice"
        aria-busy={rolling}
        data-rolling={rolling || undefined}
        data-bust={busting || undefined}
        data-count={dice.length}
      >
        <Dice3DStage dice={dice} rolling={rolling}>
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
          className="w-full justify-between"
          onClick={onRoll}
          disabled={!canRoll}
          title="Roll the dice (R or Space)"
        >
          <span>Roll</span>
          <kbd className="pig-btn-kbd" aria-hidden="true">
            R
          </kbd>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full justify-between"
          onClick={onHold}
          disabled={!canHold}
          title="Bank your current turn (H or Enter)"
        >
          <span>Hold</span>
          <kbd className="pig-btn-kbd" aria-hidden="true">
            H
          </kbd>
        </Button>
        <div className="pig-undo-slot">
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
            <Undo2 size={13} aria-hidden="true" />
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
