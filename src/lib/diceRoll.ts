/**
 * Local rolls pause before applying the authoritative result so the 3D dice
 * finish their bounce and the landing sound / score update line up with the
 * settle animation. The 3D scene uses the same value as its minimum tumble
 * time, so local and online rolls feel equally snappy.
 */
export const ROLL_ANIMATION_MS = 400;

/** Guided landing duration after the result (or live tap) arrives. */
export const ROLL_SETTLE_MS = 220;

/** Screen-space flick direction (right and down are positive). */
export interface DiceRollDirection {
  x: number;
  y: number;
}
