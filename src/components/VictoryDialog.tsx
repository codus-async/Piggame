import { Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import type { MatchState, Seat } from '@shared/types';

export interface OnlineRematchControls {
  seat: Seat | null;
  rematchVotes: [boolean, boolean];
  opponentPresent: boolean;
  canRematch: boolean;
  onVoteRematch: () => void;
  onLeaveRoom: () => void;
}

interface VictoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  winnerSeat: Seat;
  names: [string, string];
  winnerScore: number;
  targetScore: number;
  stats: MatchState['stats'];
  mode: 'local' | 'online';
  onPlayAgain: () => void;
  online?: OnlineRematchControls;
}

function SummaryTile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="pig-summary-tile">
      <span>{label}</span>
      <strong title={String(value)}>{value}</strong>
    </div>
  );
}

export function VictoryDialog({
  open,
  onOpenChange,
  winnerSeat,
  names,
  winnerScore,
  targetScore,
  stats,
  mode,
  onPlayAgain,
  online,
}: VictoryDialogProps) {
  const winnerName = names[winnerSeat];
  const biggestTurnName = names[stats.biggestTurnSeat];

  let rematchNote = '';
  if (mode === 'online' && online) {
    const me = online.seat ?? 0;
    const myVote = online.rematchVotes[me];
    const theirVote = online.rematchVotes[me === 0 ? 1 : 0];
    if (myVote && theirVote) {
      rematchNote = 'Both players voted — starting the rematch…';
    } else if (myVote) {
      rematchNote = online.opponentPresent
        ? 'Rematch requested — waiting for your opponent.'
        : 'Rematch requested — your opponent is offline.';
    } else if (theirVote) {
      rematchNote = 'Your opponent wants a rematch.';
    } else if (!online.opponentPresent) {
      rematchNote = 'Your opponent is offline. They can rejoin with the room code.';
    } else {
      rematchNote = 'Both players need to vote for a rematch.';
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="pig-dialog pig-dialog--sm pig-victory"
        showCloseButton={false}
      >
        <div className="pig-victory-mark" aria-hidden="true">
          <Trophy size={24} />
        </div>
        <DialogTitle className="pig-victory-title">{winnerName} wins!</DialogTitle>
        <DialogDescription className="pig-victory-desc">
          First to {targetScore} · {winnerScore} points banked
        </DialogDescription>

        <div className="pig-summary-grid">
          <SummaryTile label="Winner" value={winnerName} />
          <SummaryTile label="Final score" value={winnerScore} />
          <SummaryTile label="Turns played" value={stats.turns} />
          <SummaryTile label="Biggest turn" value={`${stats.biggestTurn} · ${biggestTurnName}`} />
        </div>

        {mode === 'online' && online && (
          <>
            <p className="pig-rematch-note">{rematchNote}</p>
            <div className="pig-dialog-actions pig-dialog-actions--center pig-dialog-actions--wrap">
              <Button
                type="button"
                size="sm"
                onClick={online.onVoteRematch}
                disabled={
                  !online.canRematch ||
                  online.rematchVotes[online.seat ?? 0] ||
                  (online.rematchVotes[0] && online.rematchVotes[1])
                }
              >
                {online.rematchVotes[online.seat ?? 0]
                  ? 'Rematch requested'
                  : online.rematchVotes[online.seat === 0 ? 1 : 0]
                    ? 'Accept rematch'
                    : 'Vote rematch'}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={online.onLeaveRoom}
              >
                Leave room
              </Button>
            </div>
          </>
        )}

        {mode === 'local' && (
          <div className="pig-dialog-actions pig-dialog-actions--center">
            <Button type="button" size="sm" onClick={onPlayAgain}>
              Play again
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
