import type { ReactNode } from 'react';
import { Check, Moon, Settings, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  TARGET_SCORES,
  TIMER_DURATIONS,
  type Accent,
  type AiDifficulty,
  type GameConfig,
  type ThemeMode,
} from '@shared/types';

export interface OnlineRoomSettings {
  active: boolean;
  code: string | null;
  isHost: boolean;
  settingsEditable: boolean;
  locked: boolean;
}

interface SettingsPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  themeMode: ThemeMode;
  accent: Accent;
  muted: boolean;
  vsAi: boolean;
  aiDifficulty: AiDifficulty;
  config: GameConfig;
  onlineRoom: OnlineRoomSettings | null;
  onThemeMode: (mode: ThemeMode) => void;
  onAccent: (accent: Accent) => void;
  onMuted: (muted: boolean) => void;
  onVsAi: (value: boolean) => void;
  onAiDifficulty: (difficulty: AiDifficulty) => void;
  onConfigPatch: (patch: Partial<GameConfig>) => void;
  onOpenOnline: () => void;
  onOpenRoom: () => void;
}

const ACCENTS: Accent[] = ['rose', 'zinc', 'blue', 'emerald'];
const ACCENT_COLORS: Record<Accent, string> = {
  rose: '#e11d48',
  zinc: '#52525b',
  blue: '#2563eb',
  emerald: '#059669',
};
const DIFFICULTIES: Array<{ value: AiDifficulty; label: string }> = [
  { value: 'easy', label: 'Easy' },
  { value: 'medium', label: 'Medium' },
  { value: 'hard', label: 'Hard' },
];

function Segment({
  active,
  disabled = false,
  onClick,
  children,
  title,
}: {
  active: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="pig-segment"
      data-active={active}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      title={title}
    >
      {children}
    </button>
  );
}

export function SettingsPopover({
  open,
  onOpenChange,
  themeMode,
  accent,
  muted,
  vsAi,
  aiDifficulty,
  config,
  onlineRoom,
  onThemeMode,
  onAccent,
  onMuted,
  onVsAi,
  onAiDifficulty,
  onConfigPatch,
  onOpenOnline,
  onOpenRoom,
}: SettingsPopoverProps) {
  const inRoom = Boolean(onlineRoom?.active);
  const gameplayDisabled = inRoom && !onlineRoom?.settingsEditable;
  const doublesDisabled = gameplayDisabled || !config.twoDice;
  const timerLengthDisabled = gameplayDisabled || !config.timerEnabled;

  let roomNote: string | null = null;
  if (inRoom && onlineRoom) {
    if (!onlineRoom.isHost) {
      roomNote = 'Only the host can change game settings in an online room.';
    } else if (onlineRoom.locked) {
      roomNote = 'Settings lock after the first roll.';
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="pig-icon-btn"
          aria-label="Settings"
          title="Settings (S)"
        >
          <Settings aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="pig-settings-content"
        aria-label="Settings"
      >
        {inRoom && onlineRoom?.code && (
          <div className="mb-3">
            <div className="pig-room-strip">
              <span>
                Room <span className="pig-room-code">{onlineRoom.code}</span>
              </span>
              <Button type="button" variant="outline" size="xs" onClick={onOpenRoom}>
                Open room
              </Button>
            </div>
          </div>
        )}

        <div className="pig-section">
          <div className="pig-section-title">Appearance</div>

          <div className="pig-row">
            <span className="pig-row-label">Theme</span>
            <div className="pig-segmented" role="group" aria-label="Theme">
              <Segment
                active={themeMode === 'light'}
                onClick={() => onThemeMode('light')}
                title="Light theme"
              >
                <Sun size={12} aria-hidden="true" />
                Light
              </Segment>
              <Segment
                active={themeMode === 'dark'}
                onClick={() => onThemeMode('dark')}
                title="Dark theme"
              >
                <Moon size={12} aria-hidden="true" />
                Dark
              </Segment>
            </div>
          </div>

          <div className="pig-row">
            <span className="pig-row-label">Accent</span>
            <div className="pig-swatches" role="group" aria-label="Accent color">
              {ACCENTS.map(value => (
                <button
                  key={value}
                  type="button"
                  className="pig-swatch flex items-center justify-center text-white"
                  style={{ backgroundColor: ACCENT_COLORS[value] }}
                  data-active={accent === value}
                  aria-label={`${value} accent`}
                  aria-pressed={accent === value}
                  title={`${value[0].toUpperCase()}${value.slice(1)} accent`}
                  onClick={() => onAccent(value)}
                >
                  {accent === value && <Check size={11} strokeWidth={3} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="pig-divider" />

        <div className="pig-section">
          <div className="pig-section-title">Play</div>

          <div className="pig-row">
            <span className="pig-row-label">Mode</span>
            <div className="pig-segmented" role="group" aria-label="Play mode">
              <Segment
                active={!inRoom && !vsAi}
                disabled={inRoom}
                onClick={() => onVsAi(false)}
                title="Play locally with a friend on this device"
              >
                Local
              </Segment>
              <Segment
                active={!inRoom && vsAi}
                disabled={inRoom}
                onClick={() => onVsAi(true)}
                title="Play offline against the computer"
              >
                vs AI
              </Segment>
              <Segment
                active={inRoom}
                onClick={() => (inRoom ? onOpenRoom() : onOpenOnline())}
                title="Play live against a friend in another tab or device"
              >
                Online
              </Segment>
            </div>
          </div>

          {!inRoom && (
            <p className="pig-row-hint px-0.5">
              Local and vs AI stay offline. Online uses a live room server.
            </p>
          )}

          {!inRoom && vsAi && (
            <div className="pig-row">
              <span className="pig-row-label">AI difficulty</span>
              <div className="pig-segmented" role="group" aria-label="AI difficulty">
                {DIFFICULTIES.map(item => (
                  <Segment
                    key={item.value}
                    active={aiDifficulty === item.value}
                    onClick={() => onAiDifficulty(item.value)}
                  >
                    {item.label}
                  </Segment>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="pig-divider" />

        <div className="pig-section">
          <div className="pig-section-title">Gameplay</div>

          <div className="pig-row" data-disabled={gameplayDisabled}>
            <label className="pig-row-label" htmlFor="pig-setting-target">
              Target score
            </label>
            <Select
              value={String(config.targetScore)}
              onValueChange={value =>
                onConfigPatch({ targetScore: Number(value) as GameConfig['targetScore'] })
              }
              disabled={gameplayDisabled}
            >
              <SelectTrigger
                id="pig-setting-target"
                size="sm"
                className="pig-settings-select"
                aria-label="Target score"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TARGET_SCORES.map(score => (
                  <SelectItem key={score} value={String(score)}>
                    {score}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="pig-row" data-disabled={gameplayDisabled}>
            <div>
              <label className="pig-row-label" htmlFor="pig-setting-two-dice">
                Two dice
              </label>
              <div className="pig-row-hint">Throw two dice each roll.</div>
            </div>
            <Switch
              id="pig-setting-two-dice"
              checked={config.twoDice}
              disabled={gameplayDisabled}
              onCheckedChange={checked =>
                onConfigPatch({ twoDice: checked, doublesBonus: checked ? config.doublesBonus : false })
              }
              aria-label="Two dice"
            />
          </div>

          <div className="pig-row" data-disabled={doublesDisabled}>
            <div>
              <label className="pig-row-label" htmlFor="pig-setting-doubles">
                Doubles ×2
              </label>
              <div className="pig-row-hint">Doubles add twice their sum.</div>
            </div>
            <Switch
              id="pig-setting-doubles"
              checked={config.twoDice && config.doublesBonus}
              disabled={doublesDisabled}
              onCheckedChange={checked => onConfigPatch({ doublesBonus: checked })}
              aria-label="Doubles ×2"
            />
          </div>

          <div className="pig-row" data-disabled={gameplayDisabled}>
            <div>
              <label className="pig-row-label" htmlFor="pig-setting-timer">
                Turn timer
              </label>
              <div className="pig-row-hint">Auto-hold when time runs out.</div>
            </div>
            <Switch
              id="pig-setting-timer"
              checked={config.timerEnabled}
              disabled={gameplayDisabled}
              onCheckedChange={checked => onConfigPatch({ timerEnabled: checked })}
              aria-label="Turn timer"
            />
          </div>

          <div className="pig-row" data-disabled={timerLengthDisabled}>
            <label className="pig-row-label" htmlFor="pig-setting-timer-length">
              Timer length
            </label>
            <Select
              value={String(config.timerDuration)}
              onValueChange={value =>
                onConfigPatch({ timerDuration: Number(value) as GameConfig['timerDuration'] })
              }
              disabled={timerLengthDisabled}
            >
              <SelectTrigger
                id="pig-setting-timer-length"
                size="sm"
                className="pig-settings-select"
                aria-label="Timer length"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIMER_DURATIONS.map(duration => (
                  <SelectItem key={duration} value={String(duration)}>
                    {duration}s
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {inRoom && onlineRoom && (
            <div className="pig-rule-note">
              {roomNote ?? 'As host, settings changes apply instantly to the whole room.'}
            </div>
          )}
        </div>

        <div className="pig-divider" />

        <div className="pig-section">
          <div className="pig-section-title">Sound</div>
          <div className="pig-row">
            <div>
              <label className="pig-row-label" htmlFor="pig-setting-sound">
                Sound effects
              </label>
              <div className="pig-row-hint">Rolls, holds, busts and wins. Toggle with M.</div>
            </div>
            <Switch
              id="pig-setting-sound"
              checked={!muted}
              onCheckedChange={checked => onMuted(!checked)}
              aria-label="Sound effects"
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
