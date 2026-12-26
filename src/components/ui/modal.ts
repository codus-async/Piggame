import { useEffect, useRef, type RefObject } from 'react';
import { lastInputWasKeyboard } from '@/lib/inputModality';

const stack: symbol[] = [];
let scrollLocks = 0;
let previousBodyOverflow = '';

function lockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  if (scrollLocks === 0) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLocks += 1;
}

function unlockBodyScroll(): void {
  if (typeof document === 'undefined' || scrollLocks === 0) return;
  scrollLocks -= 1;
  if (scrollLocks === 0) {
    document.body.style.overflow = previousBodyOverflow;
  }
}

function getFocusable(container: HTMLElement): HTMLElement[] {
  const selectors = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(container.querySelectorAll<HTMLElement>(selectors)).filter(
    element => element.getClientRects().length > 0,
  );
}

/**
 * Lightweight modal behavior shared by dialogs and alert dialogs: portal
 * focus, Escape handling (only for the topmost layer), Tab containment, body
 * scroll lock and focus restoration. This avoids the hundreds of global
 * listeners that Radix's dismissable/focus-scope layers attach per dialog.
 */
export function useModalLayer(
  open: boolean,
  onOpenChange: ((open: boolean) => void) | undefined,
  panelRef: RefObject<HTMLElement | null>,
): void {
  const idRef = useRef<symbol>(Symbol('modal'));
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    if (!open) return;
    const id = idRef.current;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    stack.push(id);
    lockBodyScroll();

    const panel = panelRef.current;
    // Move focus only when the dialog was opened from the keyboard (button
    // activation or a shortcut). Touching a dialog open should not pay for a
    // forced style/layout/focus pass on mobile; Tab and Escape are still
    // handled at document level below while the dialog is open.
    const keyboardOpened = lastInputWasKeyboard();
    let focusFrame = 0;
    if (keyboardOpened && typeof window.requestAnimationFrame === 'function') {
      focusFrame = window.requestAnimationFrame(() => {
        if (stack[stack.length - 1] === id) panelRef.current?.focus({ preventScroll: true });
      });
    } else if (keyboardOpened) {
      panel?.focus({ preventScroll: true });
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (stack[stack.length - 1] !== id) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onOpenChangeRef.current?.(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const currentPanel = panelRef.current;
      if (!currentPanel) return;
      const focusable = getFocusable(currentPanel);
      if (focusable.length === 0) {
        event.preventDefault();
        currentPanel.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === currentPanel || !currentPanel.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !currentPanel.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      if (focusFrame) window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleKeyDown);
      const index = stack.indexOf(id);
      if (index >= 0) stack.splice(index, 1);
      unlockBodyScroll();
      if (
        previousFocus &&
        previousFocus.isConnected &&
        document.activeElement !== previousFocus
      ) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, panelRef]);
}
