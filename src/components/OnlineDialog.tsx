import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  WifiOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { OnlineGame } from '@/hooks/useOnlineGame';
import { buildRoomUrl, copyText } from '@/lib/online/client';
import {
  ROOM_CODE_ALPHABET,
  gameConfigSummary,
  normalizeRoomCode,
} from '@shared/protocol';
import type { GameConfig, Seat } from '@shared/types';

interface OnlineDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  online: OnlineGame;
  name: string;
  onNameChange: (name: string) => void;
  config: GameConfig;
}

function summarize(config: GameConfig): string {
  const base = gameConfigSummary(config);
  return config.timerEnabled ? `${base} · ${config.timerDuration}s timer` : base;
}

export function OnlineDialog({
  open,
  onOpenChange,
  online,
  name,
  onNameChange,
  config,
}: OnlineDialogProps) {
  const [joinCode, setJoinCode] = useState('');
  const [nameDraft, setNameDraft] = useState(name);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  // Follow renames made elsewhere (inline board editing) without clobbering typing.
  useEffect(() => {
    setNameDraft(name);
  }, [name]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const snapshot = online.snapshot;
  const roomCode = snapshot?.code ?? null;
  useEffect(() => {
    setCopied(null);
  }, [roomCode]);

  // Closed dialogs are still called on every parent render; skip building the
  // lobby / room markup until the user opens it.
  if (!open) return null;

  const cleanName = (): string => {
    const clean = nameDraft.replace(/\s+/g, ' ').trim().slice(0, 16);
    const next = clean || name || 'Player 1';
    if (next !== name) onNameChange(next);
    return next;
  };

  const handleCopy = async (kind: 'code' | 'link', text: string): Promise<void> => {
    const ok = await copyText(text);
    if (!ok) {
      toast.error('Could not copy automatically — select it and copy manually.');
      return;
    }
    setCopied(kind);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(null);
    }, 1800);
  };

  const handleCreate = (): void => {
    const playerName = cleanName();
    void online.createRoom(playerName, config);
  };

  const handleJoin = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const code = normalizeRoomCode(joinCode);
    if (!code) return;
    const playerName = cleanName();
    online.joinRoom(code, playerName);
  };

  const handleLeave = (): void => {
    online.leaveRoom();
    toast('Left the room', { duration: 1600 });
  };

  const showRoom = snapshot !== null && (online.phase === 'connected' || online.phase === 'reconnecting');
  const showConnecting = !showRoom && online.phase === 'connecting';
  const showError = online.phase === 'error' && online.error !== null;

  let description = 'Create a room and share the code, or join with a 5-character code. No account needed.';
  if (showRoom) description = 'Live room invite links, seats and connection status.';
  if (showConnecting) description = 'Connecting to the room server.';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pig-dialog pig-dialog--online">
        <DialogHeader>
          <DialogTitle className="pig-dialog-title">Play online</DialogTitle>
          <DialogDescription
            className={showRoom || showConnecting ? 'sr-only' : 'pig-dialog-desc'}
          >
            {description}
          </DialogDescription>
        </DialogHeader>

        {showError && online.error && (
          <div className="pig-online-error" role="alert">
            {online.error.message}
          </div>
        )}

        {showConnecting && (
          <>
            <div className="pig-connecting" role="status" aria-live="polite">
              <span className="pig-connecting-spinner" aria-hidden="true">
                <Loader2 className="animate-spin" size={22} />
              </span>
              <div>
                <div className="pig-connecting-title">
                  {online.roomCode ? `Joining room ${online.roomCode}…` : 'Creating your room…'}
                </div>
                <div className="pig-row-hint">Talking to the game server.</div>
              </div>
            </div>
            <div className="pig-dialog-footer">
              <Button type="button" variant="outline" size="sm" onClick={() => online.leaveRoom()}>
                Cancel
              </Button>
            </div>
          </>
        )}

        {showRoom && snapshot && (
          <RoomLobby
            online={online}
            name={name}
            copied={copied}
            onCopy={handleCopy}
            onLeave={handleLeave}
            summarizeConfig={summarize}
          />
        )}

        {!showRoom && !showConnecting && (
          <div className="pig-online-lobby">
            <div className="pig-field">
              <label className="pig-field-label" htmlFor="pig-online-name">
                Your name
              </label>
              <Input
                id="pig-online-name"
                value={nameDraft}
                maxLength={16}
                placeholder="Player 1"
                autoComplete="nickname"
                onChange={event => setNameDraft(event.target.value)}
                onBlur={() => {
                  const clean = nameDraft.replace(/\s+/g, ' ').trim().slice(0, 16);
                  if (clean && clean !== name) onNameChange(clean);
                }}
              />
            </div>

            <div className="pig-online-create">
              <p className="pig-row-hint">
                Current settings: {summarize(config)}. You&apos;ll be the host and can
                adjust settings until the first roll.
              </p>
              <Button type="button" className="w-full" onClick={handleCreate}>
                <Plus size={15} aria-hidden="true" />
                Create room
              </Button>
            </div>

            <div className="pig-or">or join a room</div>

            <form className="pig-join-row" onSubmit={handleJoin}>
              <Input
                value={joinCode}
                placeholder="Room code"
                maxLength={5}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                aria-label="Room code"
                onChange={event =>
                  setJoinCode(
                    event.target.value
                      .toUpperCase()
                      .split('')
                      .filter(character => ROOM_CODE_ALPHABET.includes(character))
                      .join('')
                      .slice(0, 5),
                  )
                }
              />
              <Button
                type="submit"
                variant="outline"
                disabled={normalizeRoomCode(joinCode) === null}
              >
                <LogIn size={14} aria-hidden="true" />
                Join
              </Button>
            </form>

            <p className="pig-row-hint px-0.5">
              Your seat is tied to this browser tab, so a refresh reconnects you
              automatically. Local play pauses while you&apos;re in an online room.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RoomLobby({
  online,
  name,
  copied,
  onCopy,
  onLeave,
  summarizeConfig,
}: {
  online: OnlineGame;
  name: string;
  copied: 'code' | 'link' | null;
  onCopy: (kind: 'code' | 'link', text: string) => Promise<void>;
  onLeave: () => void;
  summarizeConfig: (config: GameConfig) => string;
}) {
  const snapshot = online.snapshot;
  if (!snapshot) return null;

  const me: Seat = online.seat ?? 0;
  const inviteUrl = buildRoomUrl(snapshot.code);
  const newTabUrl = buildRoomUrl(snapshot.code, true);
  const canInviteInNewTab = me === 0 && snapshot.status === 'waiting';

  const occupied = (seat: Seat): boolean => seat === 0 || snapshot.status !== 'waiting';

  let statusText: string;
  if (snapshot.status === 'waiting') {
    statusText = 'Waiting for an opponent to join…';
  } else if (snapshot.status === 'playing') {
    const activeName = snapshot.match.players[snapshot.match.activeSeat].name;
    statusText =
      snapshot.match.activeSeat === me
        ? 'Live · your turn'
        : `Live · ${activeName}'s turn`;
  } else {
    const winner = snapshot.match.winner;
    statusText =
      winner !== null ? `Finished · ${snapshot.match.players[winner].name} wins` : 'Finished';
  }

  return (
    <>
      {online.phase === 'reconnecting' && (
        <div className="pig-online-note" role="status">
          <WifiOff size={13} aria-hidden="true" />
          Connection lost — reconnecting…
        </div>
      )}
      {online.phase === 'connected' && online.pending && (
        <div className="pig-online-note" role="status">
          <Loader2 className="animate-spin" size={13} aria-hidden="true" />
          Confirming your move with the server…
        </div>
      )}

      <div className="pig-room-hero">
        <div className="min-w-0">
          <div className="pig-room-hero-code">{snapshot.code}</div>
          <div className="pig-room-hero-status">{statusText}</div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void onCopy('code', snapshot.code)}
        >
          {copied === 'code' ? (
            <Check size={13} aria-hidden="true" />
          ) : (
            <Copy size={13} aria-hidden="true" />
          )}
          {copied === 'code' ? 'Copied' : 'Copy code'}
        </Button>
      </div>

      <div className="pig-online-seat-list">
        {([0, 1] as const).map(seat => {
          const filled = occupied(seat);
          const onlineNow = filled && snapshot.presence[seat];
          const playerName = filled ? snapshot.match.players[seat].name : 'Open seat';
          const tags: string[] = [];
          if (seat === me) tags.push('You');
          if (seat === 0) tags.push('Host');
          if (filled && !onlineNow) tags.push('Offline');
          if (!filled) tags.push('Waiting');
          return (
            <div className="pig-online-seat" key={seat}>
              <span
                className="pig-presence-dot"
                data-online={filled ? onlineNow : 'waiting'}
                aria-hidden="true"
              />
              <span className="pig-online-seat-name">{playerName}</span>
              <span className="pig-online-seat-tag">{tags.join(' · ')}</span>
            </div>
          );
        })}
      </div>

      <div className="pig-share-block">
        <div className="pig-share-row">
          <Input
            readOnly
            value={inviteUrl}
            aria-label="Invite link"
            onFocus={event => event.currentTarget.select()}
            onClick={event => event.currentTarget.select()}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void onCopy('link', inviteUrl)}
          >
            {copied === 'link' ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
            {copied === 'link' ? 'Copied' : 'Copy link'}
          </Button>
        </div>
        {canInviteInNewTab && (
          <div className="pig-share-actions">
            <Button type="button" variant="ghost" size="sm" asChild>
              <a href={newTabUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={13} aria-hidden="true" />
                Open in new tab
              </a>
            </Button>
            <span className="pig-row-hint">
              The new tab joins as the second player.
            </span>
          </div>
        )}
      </div>

      <div className="pig-dialog-online-footer">
        <span className="pig-row-hint">
          {summarizeConfig(snapshot.match.config)}
          {snapshot.match.settingsLocked
            ? ' · settings locked'
            : me === 0
              ? ' · you can edit settings'
              : ' · host edits settings'}
        </span>
        <Button type="button" variant="outline-danger" size="sm" onClick={onLeave}>
          <LogOut size={13} aria-hidden="true" />
          Leave room
        </Button>
      </div>

      <p className="pig-row-hint px-0.5">
        Playing as <strong>{name}</strong>
        {online.latencyMs !== null ? ` · ${online.latencyMs} ms latency` : ''}. Each
        player&apos;s seat is tied to their tab, so refreshing reconnects them
        automatically.
      </p>
    </>
  );
}
