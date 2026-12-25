import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Pencil } from 'lucide-react';
import type { Seat } from '@shared/types';
import { Button } from '@/components/ui/button';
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

export function PlayerPanel({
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
    const node = currentRef.current;
    if (!node) return;
    node.classList.remove('pig-current-bump');
    void node.offsetWidth;
    node.classList.add('pig-current-bump');
  }, [animateCurrentKey]);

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
        <div className="pig-progress-pending" style={{ width: `${pendingPct}%` }} />
        <div className="pig-progress-banked" style={{ width: `${bankedPct}%` }} />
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

      <p className="pig-score" aria-label={`${name} score ${score}`}>
        {score}
      </p>

      <div
        ref={currentRef}
        className="pig-current"
        aria-label={`${name} current turn ${shownCurrent}`}
      >
        <span className="pig-current-label">Current</span>
        <span className="pig-current-value">{shownCurrent}</span>
      </div>
    </section>
  );
}
