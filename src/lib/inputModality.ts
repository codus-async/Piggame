let lastKeyboard = false;
let installed = false;

/**
 * Tracks whether the most recent user interaction came from the keyboard or a
 * pointer/touch. Dialogs use this to decide whether opening should move focus
 * into the panel: keyboard and screen-reader users need it, while a touch tap
 * should not pay for an extra focus/layout pass on slower phones.
 */
export function trackInputModality(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener(
    'pointerdown',
    () => {
      lastKeyboard = false;
    },
    { capture: true, passive: true },
  );
  window.addEventListener(
    'keydown',
    () => {
      lastKeyboard = true;
    },
    { capture: true },
  );
}

export function lastInputWasKeyboard(): boolean {
  return lastKeyboard;
}
