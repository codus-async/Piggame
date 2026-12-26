import { toast } from 'sonner';
import type { EngineEvent } from '@shared/types';
import { sfx } from './audio';
import { launchConfetti } from './confetti';

export type FeedbackSource = 'local' | 'online';

export function emitDiceLandingFeedback(): void {
  sfx.landing();
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(18);
    } catch {
      // Haptics are optional and browser controlled.
    }
  }
}

/**
 * Presentation-only reactions to authoritative engine events. Toasts, sounds
 * and confetti never mutate game state.
 */
export function emitGameEventFeedback(event: EngineEvent, source: FeedbackSource): void {
  switch (event.type) {
    case 'roll':
      if (source === 'online') sfx.roll();
      emitDiceLandingFeedback();
      break;
    case 'doubles':
      emitDiceLandingFeedback();
      if (source === 'local') {
        // Local play already played the roll sound when the throw started.
      }
      sfx.double();
      toast(event.message, { duration: 2000 });
      break;
    case 'bust':
      emitDiceLandingFeedback();
      sfx.bust();
      toast.error(event.message, { duration: 2200 });
      break;
    case 'snakeEyes':
      emitDiceLandingFeedback();
      sfx.snakeEyes();
      toast.error(event.message, { duration: 2500 });
      break;
    case 'hold':
      sfx.hold();
      if (event.reason === 'timeout') {
        toast(event.message, { duration: 2400 });
      } else if (source === 'local') {
        toast(event.message, { duration: 1400 });
      }
      break;
    case 'win':
      sfx.win();
      launchConfetti();
      if (event.reason === 'timeout') toast(event.message, { duration: 2600 });
      break;
    case 'timeout':
      toast(event.message, { duration: 2200 });
      break;
    case 'undo':
      sfx.undo();
      toast(event.message, { duration: 1400 });
      break;
    case 'rematch':
      if (source === 'online') toast(event.message, { duration: 1600 });
      break;
    case 'matchStart':
      break;
    default:
      break;
  }
}
