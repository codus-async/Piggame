import type { ReactNode } from 'react';
import { History, LogOut, PiggyBank, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface HeaderProps {
  caption: string;
  captionLabel: string;
  captionOnline: boolean;
  onCaptionClick: () => void;
  inRoom: boolean;
  newGameLabel: string;
  newGameTitle: string;
  onNewGame: () => void;
  activityOpen: boolean;
  onActivityOpenChange: (open: boolean) => void;
  muted: boolean;
  onToggleMute: () => void;
  settingsControl: ReactNode;
}

export function Header({
  caption,
  captionLabel,
  captionOnline,
  onCaptionClick,
  inRoom,
  newGameLabel,
  newGameTitle,
  onNewGame,
  activityOpen,
  onActivityOpenChange,
  muted,
  onToggleMute,
  settingsControl,
}: HeaderProps) {
  return (
    <header className="pig-header">
      <div className="pig-brand">
        <PiggyBank size={18} aria-hidden="true" />
        <span>Pig</span>
      </div>

      <div className="pig-header-center">
        <button
          type="button"
          className="pig-target-button"
          onClick={onCaptionClick}
          title={captionLabel}
          aria-label={captionLabel}
        >
          <span
            key={caption}
            className="pig-target-caption"
            data-online={captionOnline}
          >
            {caption}
          </span>
        </button>
      </div>

      <div className="pig-header-actions">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="pig-icon-btn pig-icon-btn--new"
          onClick={onNewGame}
          aria-label={newGameLabel}
          title={newGameTitle}
        >
          {inRoom ? <LogOut aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="pig-icon-btn pig-icon-btn--activity"
          onClick={() => onActivityOpenChange(!activityOpen)}
          aria-label="Activity, stats and rules"
          aria-haspopup="dialog"
          aria-expanded={activityOpen}
          title="Activity, stats & rules"
        >
          <History aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="pig-icon-btn pig-icon-btn--mute"
          onClick={onToggleMute}
          aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
          aria-pressed={muted}
          data-muted={muted}
          title={muted ? 'Unmute sounds (M)' : 'Mute sounds (M)'}
        >
          {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
        </Button>
        {settingsControl}
      </div>
    </header>
  );
}
