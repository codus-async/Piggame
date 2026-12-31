/**
 * Local rolls pause before applying the authoritative result so the 3D dice
 * can tumble, bounce and settle naturally — roughly the duration of a real
 * throw, like the dice in mobile Ludo games. The 3D scene pre-simulates the
 * throw to land on the result faces within about this window, so the landing
 * sound and score update line up with the dice coming to rest.
 */
export const ROLL_ANIMATION_MS = 1200;

/** Guided glide duration for idle changes (Undo, New Game) and rare fallbacks. */
export const ROLL_SETTLE_MS = 260;

/** Screen-space flick direction (right and down are positive). */
export interface DiceRollDirection {
  x: number;
  y: number;
}

let rollSequence = 0;

/**
 * Monotonic throw id shared by local and online play. Using one counter means
 * the 3D scene sees a fresh id for every throw and never mistakes a mode
 * switch (online.rollSeq resetting to 0) for a roll.
 */
export function nextRollSequence(): number {
  rollSequence += 1;
  return rollSequence;
}
