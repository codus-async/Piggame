type AudioContextCtor = typeof AudioContext;

let audioCtx: AudioContext | null = null;
let muted = false;

function getCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

function getAudioContext(): AudioContext | null {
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

/**
 * Creates/resumes the shared AudioContext on an early user gesture so the first
 * sound effect does not stall the click that triggers it (some mobile browsers
 * take hundreds of milliseconds to initialize audio).
 */
export function unlockSfx(): void {
  getAudioContext();
}

export function setSfxMuted(value: boolean): void {
  muted = value;
}

function playTone(
  frequency: number,
  duration = 0.09,
  type: OscillatorType = 'sine',
  gainValue = 0.11,
  endFrequency: number | null = null,
): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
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
  } catch {
    // Audio is a progressive enhancement.
  }
}

function later(delay: number, callback: () => void): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(callback, delay);
}

export const sfx = {
  roll(): void {
    playTone(300, 0.05, 'triangle', 0.09);
    later(50, () => playTone(430, 0.05, 'triangle', 0.09));
    later(100, () => playTone(520, 0.055, 'triangle', 0.08));
  },
  hold(): void {
    playTone(523, 0.09, 'sine', 0.1);
    later(70, () => playTone(659, 0.14, 'sine', 0.1));
  },
  double(): void {
    playTone(587, 0.09, 'triangle', 0.11);
    later(75, () => playTone(880, 0.16, 'triangle', 0.12));
  },
  bust(): void {
    playTone(230, 0.2, 'sawtooth', 0.09, 110);
  },
  snakeEyes(): void {
    playTone(180, 0.18, 'sawtooth', 0.12, 90);
    later(140, () => playTone(120, 0.32, 'sawtooth', 0.12, 65));
  },
  undo(): void {
    playTone(380, 0.09, 'square', 0.06, 260);
  },
  tick(): void {
    playTone(760, 0.035, 'sine', 0.045);
  },
  win(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      later(index * 105, () =>
        playTone(frequency, index === 3 ? 0.38 : 0.15, 'triangle', 0.11),
      );
    });
  },
};
