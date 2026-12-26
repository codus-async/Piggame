import { useState, type KeyboardEvent } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import type { MatchState, PlayerStats, Seat } from '@shared/types';

type ActivityTab = 'history' | 'stats' | 'rules';
const ACTIVITY_TABS: Array<{ value: ActivityTab; label: string }> = [
  { value: 'history', label: 'History' },
  { value: 'stats', label: 'Stats' },
  { value: 'rules', label: 'Rules' },
];

interface ActivityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  match: MatchState;
  names: [string, string];
  lifetime: [PlayerStats, PlayerStats] | null;
  online: boolean;
  onClearHistory: () => void;
  onResetStats: () => void;
}

function StatRow({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="pig-stat-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function RulesPanel({ match, online }: { match: MatchState; online: boolean }) {
  const { config } = match;
  const rules: Array<{ lead: string; text: string }> = [
    { lead: 'Roll or hold.', text: 'Roll to add to your current turn total; hold to bank it.' },
    { lead: 'A 1 busts.', text: 'Rolling a 1 wipes your current total and passes the turn.' },
    {
      lead: 'Snake eyes.',
      text: 'Two 1s wipe the roller’s whole banked score and current total, then pass the turn.',
    },
    config.twoDice
      ? {
          lead: 'Two dice.',
          text: config.doublesBonus
            ? 'Both dice are thrown each roll, and doubles are worth twice their sum.'
            : 'Both dice are thrown each roll. Doubles score their normal sum unless Doubles ×2 is on.',
        }
      : {
          lead: 'One die.',
          text: 'Turn on Two dice in Settings to bring doubles and snake eyes into play.',
        },
    { lead: 'Winning.', text: `First to ${config.targetScore} points wins the match.` },
    config.timerEnabled
      ? {
          lead: 'Turn timer.',
          text: `Each turn gets ${config.timerDuration} seconds. Running out auto-holds your current total, or skips you if you have none.`,
        }
      : { lead: 'Turn timer.', text: 'The turn timer is off for this match.' },
    online
      ? {
          lead: 'Online.',
          text: 'The room server rolls the dice, owns every turn and enforces the timer. Undo is disabled online, and a rematch starts when both players vote.',
        }
      : {
          lead: 'Undo.',
          text: 'Once per turn you can undo your last safe roll. Busts and snake eyes cannot be undone.',
        },
  ];

  return (
    <>
      <ul className="pig-rules-list">
        {rules.map(rule => (
          <li key={rule.lead}>
            <strong>{rule.lead}</strong> {rule.text}
          </li>
        ))}
      </ul>
      <div className="pig-shortcuts" aria-label="Keyboard shortcuts">
        <div className="pig-shortcut">
          <span className="pig-shortcut-keys">
            <kbd>R</kbd> / <kbd>Space</kbd>
          </span>
          <span>Roll</span>
        </div>
        <div className="pig-shortcut">
          <span className="pig-shortcut-keys">
            <kbd>H</kbd> / <kbd>Enter</kbd>
          </span>
          <span>Hold</span>
        </div>
        <div className="pig-shortcut">
          <span className="pig-shortcut-keys">
            <kbd>U</kbd>
          </span>
          <span>Undo (local)</span>
        </div>
        <div className="pig-shortcut">
          <span className="pig-shortcut-keys">
            <kbd>N</kbd>
          </span>
          <span>New game (local)</span>
        </div>
        <div className="pig-shortcut">
          <span className="pig-shortcut-keys">
            <kbd>S</kbd>
          </span>
          <span>Settings</span>
        </div>
        <div className="pig-shortcut">
          <span className="pig-shortcut-keys">
            <kbd>M</kbd>
          </span>
          <span>Mute</span>
        </div>
        <div className="pig-shortcut">
          <span className="pig-shortcut-keys">
            <kbd>Esc</kbd>
          </span>
          <span>Close menus</span>
        </div>
      </div>
    </>
  );
}

export function ActivityDialog({
  open,
  onOpenChange,
  match,
  names,
  lifetime,
  online,
  onClearHistory,
  onResetStats,
}: ActivityDialogProps) {
  const [tab, setTab] = useState<ActivityTab>('history');
  // Bail out before building the tab panels, history list and rules markup
  // when the dialog is closed. This component renders on every game update.
  if (!open) return null;
  const biggestTurnSeat: Seat = match.stats.biggestTurnSeat;

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const nextIndex =
      (index + (event.key === 'ArrowRight' ? 1 : -1) + ACTIVITY_TABS.length) %
      ACTIVITY_TABS.length;
    setTab(ACTIVITY_TABS[nextIndex].value);
    const tabs =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[nextIndex]?.focus();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pig-dialog pig-dialog--activity">
        <div className="pig-activity-head">
          <div className="min-w-0">
            <DialogTitle className="pig-dialog-title">Activity</DialogTitle>
            <DialogDescription className="sr-only">
              Match history, statistics, rules and keyboard shortcuts.
            </DialogDescription>
          </div>
          <div className="pig-activity-tabs" role="tablist" aria-label="Activity sections">
            {ACTIVITY_TABS.map((item, index) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                id={`pig-activity-tab-${item.value}`}
                className="pig-activity-tab"
                data-active={tab === item.value}
                aria-selected={tab === item.value}
                aria-controls={`pig-activity-panel-${item.value}`}
                tabIndex={tab === item.value ? 0 : -1}
                onClick={() => setTab(item.value)}
                onKeyDown={event => handleTabKeyDown(event, index)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'history' && (
          <div
            id="pig-activity-panel-history"
            role="tabpanel"
            aria-labelledby="pig-activity-tab-history"
            className="pig-activity-panel"
          >
            {match.history.length === 0 ? (
              <p className="pig-history-empty">
                No activity yet. Roll the dice to get things started.
              </p>
            ) : (
              <ol className="pig-history-list">
                {match.history.map(entry => (
                  <li
                    key={entry.id}
                    className="pig-history-item"
                    data-type={entry.type}
                    title={new Date(entry.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  >
                    {entry.text}
                  </li>
                ))}
              </ol>
            )}
            <div className="pig-dialog-footer pig-dialog-footer--split">
              <span className="pig-row-hint">
                {online
                  ? 'History is managed by the room server.'
                  : 'The latest 30 events are kept on this device.'}
              </span>
              {!online && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={onClearHistory}
                  disabled={match.history.length === 0}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  Clear history
                </Button>
              )}
            </div>
          </div>
        )}

        {tab === 'stats' && (
          <div
            id="pig-activity-panel-stats"
            role="tabpanel"
            aria-labelledby="pig-activity-tab-stats"
            className="pig-activity-panel"
          >
            <div className="pig-stats-grid">
              <div className="pig-stat-card pig-stat-card--wide">
                <h3>This match</h3>
                <dl>
                  <StatRow label="Turns played" value={match.stats.turns} />
                  <StatRow label="Rolls" value={match.stats.rolls} />
                  <StatRow label="Busts" value={match.stats.busts} />
                  <StatRow
                    label="Biggest turn"
                    value={`${match.stats.biggestTurn} · ${names[biggestTurnSeat]}`}
                  />
                </dl>
              </div>

              {lifetime &&
                lifetime.map((stats, index) => (
                  <div className="pig-stat-card" key={index}>
                    <h3>{names[index]}</h3>
                    <dl>
                      <StatRow label="Wins" value={stats.wins} />
                      <StatRow label="Current streak" value={stats.streak} />
                      <StatRow label="Best streak" value={stats.bestStreak} />
                      <StatRow label="Best turn" value={stats.bestTurn} />
                      <StatRow label="Total rolls" value={stats.totalRolls} />
                      <StatRow label="Busts" value={stats.busts} />
                      <StatRow label="Snake eyes" value={stats.snakeEyes} />
                    </dl>
                  </div>
                ))}
            </div>

            <div className="pig-dialog-footer pig-dialog-footer--split">
              <span className="pig-row-hint">
                {lifetime
                  ? 'Lifetime stats count offline games on this device.'
                  : 'Lifetime stats are tracked for offline games on this device.'}
              </span>
              {lifetime && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="outline" size="xs">
                      <RotateCcw size={13} aria-hidden="true" />
                      Reset stats
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Reset lifetime stats?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Wins, streaks, rolls, busts and snake eyes for both local players
                        will be cleared. This cannot be undone.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={onResetStats}>Reset stats</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
          </div>
        )}

        {tab === 'rules' && (
          <div
            id="pig-activity-panel-rules"
            role="tabpanel"
            aria-labelledby="pig-activity-tab-rules"
            className="pig-activity-panel"
          >
            <RulesPanel match={match} online={online} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
