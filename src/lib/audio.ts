type AudioContextCtor = typeof AudioContext;

let audioCtx: AudioContext | null = null;
let muted = false;
let initScheduled = false;
let warmHandle: number | null = null;
const pendingSounds: Array<(ctx: AudioContext) => void> = [];

function getCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

function ensureAudioContext(): AudioContext | null {
  const Ctor = getCtor();
  if (!Ctor) return null;
  try {
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

function flushPending(ctx: AudioContext | null): void {
  const queued = pendingSounds.splice(0);
  if (!ctx) return;
  for (const play of queued) {
    if (muted) continue;
    try {
      play(ctx);
    } catch {
      // Audio is a progressive enhancement.
    }
  }
}

/**
 * Creates the AudioContext on a later task so constructing it never blocks the
 * click/tap or the first paint of the visual feedback. User activation remains
 * valid for this short window in mobile browsers.
 */
function scheduleInit(delayMs = 0): void {
  if (audioCtx || initScheduled) return;
  initScheduled = true;
  const start = (): void => {
    window.setTimeout(() => {
      initScheduled = false;
      if (audioCtx) {
        flushPending(audioCtx);
        return;
      }
      flushPending(ensureAudioContext());
    }, delayMs);
  };
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(start);
  } else {
    start();
  }
}

/**
 * Optional warm-up after the first user gesture. It runs when the browser is
 * idle (or after pending animations finish), so the first Roll sound is ready
 * without stalling the gesture or dice animation.
 */
export function warmSfx(): void {
  if (typeof window === 'undefined' || audioCtx || initScheduled) return;
  if (warmHandle !== null) return;
  const w = window as typeof window & {
    requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number;
  };
  const run = (): void => {
    warmHandle = null;
    if (audioCtx || initScheduled) return;
    flushPending(ensureAudioContext());
  };
  if (typeof w.requestIdleCallback === 'function') {
    warmHandle = w.requestIdleCallback(run, { timeout: 1500 });
  } else {
    warmHandle = window.setTimeout(run, 250);
  }
}

/** Kept for callers that explicitly want an immediate, blocking unlock. */
export function unlockSfx(): void {
  flushPending(ensureAudioContext());
}

export function setSfxMuted(value: boolean): void {
  muted = value;
}

type ToneOptions = {
  frequency: number;
  duration?: number;
  type?: OscillatorType;
  gainValue?: number;
  endFrequency?: number | null;
};

function startTone(
  ctx: AudioContext,
  { frequency, duration = 0.09, type = 'sine', gainValue = 0.11, endFrequency = null }: ToneOptions,
): void {
  const now = ctx.currentTime;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, now);
  if (endFrequency !== null) {
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, endFrequency), now + duration);
  }
  gain.gain.setValueAtTime(gainValue, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(now);
  oscillator.stop(now + duration);
}

function playTone(options: ToneOptions): void {
  if (muted) return;
  if (audioCtx) {
    try {
      startTone(ensureAudioContext() ?? audioCtx, options);
    } catch {
      // Audio is a progressive enhancement.
    }
    return;
  }
  pendingSounds.push(ctx => startTone(ctx, options));
  scheduleInit(0);
}

function later(delay: number, callback: () => void): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(callback, delay);
}

export const sfx = {
  roll(): void {
    playTone({ frequency: 300, duration: 0.05, type: 'triangle', gainValue: 0.09 });
    later(50, () => playTone({ frequency: 430, duration: 0.05, type: 'triangle', gainValue: 0.09 }));
    later(100, () => playTone({ frequency: 520, duration: 0.055, type: 'triangle', gainValue: 0.08 }));
  },
  hold(): void {
    playTone({ frequency: 523, duration: 0.09, type: 'sine', gainValue: 0.1 });
    later(70, () => playTone({ frequency: 659, duration: 0.14, type: 'sine', gainValue: 0.1 }));
  },
  double(): void {
    playTone({ frequency: 587, duration: 0.09, type: 'triangle', gainValue: 0.11 });
    later(75, () => playTone({ frequency: 880, duration: 0.16, type: 'triangle', gainValue: 0.12 }));
  },
  bust(): void {
    playTone({ frequency: 230, duration: 0.2, type: 'sawtooth', gainValue: 0.09, endFrequency: 110 });
  },
  snakeEyes(): void {
    playTone({ frequency: 180, duration: 0.18, type: 'sawtooth', gainValue: 0.12, endFrequency: 90 });
    later(140, () =>
      playTone({ frequency: 120, duration: 0.32, type: 'sawtooth', gainValue: 0.12, endFrequency: 65 }),
    );
  },
  undo(): void {
    playTone({ frequency: 380, duration: 0.09, type: 'square', gainValue: 0.06, endFrequency: 260 });
  },
  tick(): void {
    playTone({ frequency: 760, duration: 0.035, type: 'sine', gainValue: 0.045 });
  },
  win(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      later(index * 105, () =>
        playTone({
          frequency,
          duration: index === 3 ? 0.38 : 0.15,
          type: 'triangle',
          gainValue: 0.11,
        }),
      );
    });
  },
};
