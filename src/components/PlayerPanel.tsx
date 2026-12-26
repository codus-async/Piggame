import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Pencil } from 'lucide-react';
import type { Seat } from '@shared/types';
import { Button } from '@/components/ui/button';
import { playOnce, prefersReducedMotion, useAnimatedNumber } from '@/lib/motion';
import { cn } from '@/lib/utils';

type Presence = boolean | 'waiting' | undefined;

interface PlayerPanelProps {
  seat: Seat;
  name: string;
  score: number;
  current: number;
  targetScore: number;
  active: boolean;
  winner: boolean;
  phase: 'waiting' | 'playing' | 'finished';
  meta: string;
  presence?: Presence;
  canRename: boolean;
  onRename: (seat: Seat, name: string) => void;
  aiThinking: boolean;
  animateCurrentKey?: number;
}

export const PlayerPanel = memo(function PlayerPanel({
  seat,
  name,
  score,
  current,
  targetScore,
  active,
  winner,
  phase,
  meta,
  presence,
  canRename,
  onRename,
  aiThinking,
  animateCurrentKey,
}: PlayerPanelProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const skipCommitRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLParagraphElement>(null);
  const bumpAnimationRef = useRef<Animation | null>(null);
  const scoreAnimationRef = useRef<Animation | null>(null);
  const didMountRef = useRef(false);
  const previousScoreRef = useRef(score);

  useEffect(() => {
    if (!editing) setDraft(name);
  }, [name, editing]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  useEffect(() => {
    if (animateCurrentKey === undefined) return;
    // Skip the initial mount so loading a saved game does not animate.
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    const node = currentRef.current;
    if (!node) return;
    bumpAnimationRef.current?.cancel();
    if (prefersReducedMotion()) return;
    if (typeof node.animate === 'function') {
      bumpAnimationRef.current = node.animate(
        [
          { transform: 'scale(1)' },
          { transform: 'scale(1.07) translateY(-2px)', offset: 0.35 },
          { transform: 'scale(0.99) translateY(0)', offset: 0.7 },
          { transform: 'scale(1)' },
        ],
        { duration: 320, easing: 'cubic-bezier(0.22, 1.35, 0.36, 1)' },
      );
    } else {
      node.classList.remove('pig-current-bump');
      node.classList.add('pig-current-bump');
    }
  }, [animateCurrentKey]);

  // Banked scores get a springy bump whenever they change.
  useEffect(() => {
    if (previousScoreRef.current === score) return;
    previousScoreRef.current = score;
    scoreAnimationRef.current?.cancel();
    scoreAnimationRef.current = playOnce(
      scoreRef.current,
      [
        { transform: 'scale(1) translateY(0)' },
        { transform: 'scale(1.16) translateY(-5px)', offset: 0.38 },
        { transform: 'scale(0.97) translateY(1px)', offset: 0.72 },
        { transform: 'scale(1) translateY(0)' },
      ],
      { duration: 460, easing: 'cubic-bezier(0.22, 1.4, 0.36, 1)' },
    );
  }, [score]);

  useEffect(() => {
    return () => {
      bumpAnimationRef.current?.cancel();
      scoreAnimationRef.current?.cancel();
    };
  }, []);

  const startEditing = (): void => {
    if (!canRename) return;
    skipCommitRef.current = false;
    setDraft(name);
    setEditing(true);
  };

  const commit = (): void => {
    if (skipCommitRef.current) {
      skipCommitRef.current = false;
      setEditing(false);
      return;
    }
    const clean = draft.replace(/\s+/g, ' ').trim().slice(0, 16);
    onRename(seat, clean || name);
    setEditing(false);
  };

  const cancel = (): void => {
    skipCommitRef.current = true;
    setDraft(name);
    setEditing(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };

  const bankedPct = Math.min(100, Math.max(0, (score / targetScore) * 100));
  const pendingValue = active && phase !== 'finished' ? score + current : score;
  const pendingPct = Math.min(100, Math.max(0, (pendingValue / targetScore) * 100));
  const shownCurrent = active && phase === 'playing' ? current : 0;
  const animatedScore = useAnimatedNumber(score, 420);
  const animatedCurrent = useAnimatedNumber(shownCurrent, 340);

  return (
    <section
      className={cn('pig-panel', seat === 0 ? 'pig-panel--0' : 'pig-panel--1')}
      data-active={active}
      data-winner={winner}
      data-ai-thinking={aiThinking}
      aria-label={`${name || `Player ${seat + 1}`} panel`}
      aria-current={active ? 'true' : undefined}
    >
      <div className="pig-progress" aria-hidden="true">
        <div
          className="pig-progress-pending"
          style={{ transform: `scaleX(${pendingPct / 100})` }}
        />
        <div
          className="pig-progress-banked"
          style={{ transform: `scaleX(${bankedPct / 100})` }}
        />
      </div>

      <div className="pig-player-info">
        <div className="pig-name-row">
          {editing ? (
            <input
              ref={inputRef}
              className="pig-name-input"
              value={draft}
              maxLength={16}
              aria-label={`Rename ${name}`}
              onChange={event => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={handleKeyDown}
            />
          ) : canRename ? (
            <button
              type="button"
              className="pig-name"
              title="Click to rename"
              onClick={startEditing}
            >
              {name}
            </button>
          ) : (
            <h2 className="pig-name" title={name}>
              {name}
            </h2>
          )}
          {canRename && !editing && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="pig-edit-name"
              aria-label={`Rename ${name}`}
              title={`Rename ${name}`}
              onClick={startEditing}
            >
              <Pencil className="size-3" />
            </Button>
          )}
        </div>

        <p className="pig-meta" title={meta}>
          {presence !== undefined && (
            <span
              className="pig-presence-dot"
              data-online={presence === 'waiting' ? 'waiting' : presence}
              aria-hidden="true"
            />
          )}
          <span>{meta}</span>
        </p>
      </div>

      <p ref={scoreRef} className="pig-score" aria-label={`${name} score ${score}`}>
        {animatedScore}
      </p>

      <div
        ref={currentRef}
        className="pig-current"
        aria-label={`${name} current turn ${shownCurrent}`}
      >
        <span className="pig-current-label">Current</span>
        <span className="pig-current-value">{animatedCurrent}</span>
      </div>
    </section>
  );
});
