import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Pencil } from 'lucide-react';
import type { EngineEventType, Seat } from '@shared/types';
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
  eventSeq?: number;
  eventType?: EngineEventType | null;
  eventSeat?: Seat | null;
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
  eventSeq = 0,
  eventType = null,
  eventSeat = null,
}: PlayerPanelProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const skipCommitRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLParagraphElement>(null);
  const sheenRef = useRef<HTMLSpanElement>(null);
  const flashRef = useRef<HTMLSpanElement>(null);
  const bumpAnimationRef = useRef<Animation | null>(null);
  const scoreAnimationRef = useRef<Animation | null>(null);
  const eventAnimationRef = useRef<Animation | null>(null);
  const flashAnimationRef = useRef<Animation | null>(null);
  const didMountRef = useRef(false);
  const didActiveMountRef = useRef(false);
  const previousActiveRef = useRef(active);
  const previousScoreRef = useRef(score);
  const previousEventSeqRef = useRef(eventSeq);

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

  // A newly active player's Current card gently pops into focus.
  useEffect(() => {
    if (!didActiveMountRef.current) {
      didActiveMountRef.current = true;
      previousActiveRef.current = active;
      return;
    }
    if (previousActiveRef.current === active) return;
    previousActiveRef.current = active;
    if (!active) return;
    bumpAnimationRef.current?.cancel();
    bumpAnimationRef.current = playOnce(
      currentRef.current,
      [
        { transform: 'scale(0.94) translateY(3px)' },
        { transform: 'scale(1.06) translateY(-2px)', offset: 0.55 },
        { transform: 'scale(1) translateY(0)' },
      ],
      { duration: 420, easing: 'cubic-bezier(0.22, 1.35, 0.36, 1)' },
    );
  }, [active]);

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

  // Panel-level reaction to authoritative game events for this seat.
  useEffect(() => {
    if (eventSeq === previousEventSeqRef.current) return;
    previousEventSeqRef.current = eventSeq;
    if (!eventType || eventSeat !== seat) return;

    if (eventType === 'bust' || eventType === 'snakeEyes') {
      const strong = eventType === 'snakeEyes';
      eventAnimationRef.current?.cancel();
      eventAnimationRef.current = playOnce(
        panelRef.current,
        [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: `translate3d(${strong ? -6 : -4}px, 0, 0)`, offset: 0.16 },
          { transform: `translate3d(${strong ? 5 : 4}px, 0, 0)`, offset: 0.34 },
          { transform: `translate3d(${strong ? -3 : -2}px, 0, 0)`, offset: 0.52 },
          { transform: 'translate3d(1px, 0, 0)', offset: 0.72 },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: strong ? 480 : 380, easing: 'ease-out' },
      );
      flashAnimationRef.current?.cancel();
      flashAnimationRef.current = playOnce(
        flashRef.current,
        [
          { opacity: 0 },
          { opacity: strong ? 0.85 : 0.6, offset: 0.12 },
          { opacity: 0 },
        ],
        { duration: strong ? 720 : 560, easing: 'ease-out' },
      );
      return;
    }

    if (
      eventType === 'hold' ||
      eventType === 'win' ||
      eventType === 'doubles' ||
      eventType === 'undo'
    ) {
      eventAnimationRef.current?.cancel();
      eventAnimationRef.current = playOnce(
        sheenRef.current,
        [
          { opacity: 0, transform: 'translate3d(-130%, 0, 0) skewX(-16deg)' },
          {
            opacity: 0.85,
            transform: 'translate3d(20%, 0, 0) skewX(-16deg)',
            offset: 0.45,
          },
          { opacity: 0, transform: 'translate3d(150%, 0, 0) skewX(-16deg)' },
        ],
        { duration: eventType === 'undo' ? 420 : 680, easing: 'ease-out' },
      );
    }
  }, [eventSeq, eventType, eventSeat, seat]);

  useEffect(() => {
    return () => {
      bumpAnimationRef.current?.cancel();
      scoreAnimationRef.current?.cancel();
      eventAnimationRef.current?.cancel();
      flashAnimationRef.current?.cancel();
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
      ref={panelRef}
      className={cn('pig-panel', seat === 0 ? 'pig-panel--0' : 'pig-panel--1')}
      data-active={active}
      data-winner={winner}
      data-ai-thinking={aiThinking}
      data-seat={seat}
      data-event={
        eventType && eventSeat === seat ? eventType : undefined
      }
      aria-label={`${name || `Player ${seat + 1}`} panel`}
      aria-current={active ? 'true' : undefined}
    >
      <span ref={sheenRef} className="pig-panel-sheen" aria-hidden="true" />
      <span ref={flashRef} className="pig-panel-flash" aria-hidden="true" />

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
        <span className="pig-current-label">
          <span className="pig-current-dot" aria-hidden="true" />
          Current
        </span>
        <span className="pig-current-value">{animatedCurrent}</span>
      </div>
    </section>
  );
});
