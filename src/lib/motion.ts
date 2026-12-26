import { useEffect, useRef, useState } from 'react';

/** True when the user asked the OS/browser to minimize non-essential motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Runs a one-shot Web Animations API animation unless reduced motion is set.
 * Returns the Animation so callers can cancel an in-flight run.
 */
export function playOnce(
  element: Element | null | undefined,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): Animation | null {
  if (!element || prefersReducedMotion()) return null;
  const animatable = element as HTMLElement;
  if (typeof animatable.animate !== 'function') return null;
  return animatable.animate(keyframes, options);
}

/**
 * Smoothly counts a displayed integer toward `target`. The first render uses
 * the target immediately, and reduced-motion users always get exact values.
 * Changing the target mid-animation retargets from the current displayed value.
 */
export function useAnimatedNumber(target: number, duration = 380): number {
  const [display, setDisplay] = useState(target);
  const displayRef = useRef(target);
  const frameRef = useRef(0);

  useEffect(() => {
    if (displayRef.current === target) return;
    if (prefersReducedMotion() || typeof window.requestAnimationFrame !== 'function') {
      displayRef.current = target;
      setDisplay(target);
      return;
    }
    const from = displayRef.current;
    const start = performance.now();
    cancelAnimationFrame(frameRef.current);

    const tick = (now: number): void => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = Math.round(from + (target - from) * eased);
      displayRef.current = next;
      setDisplay(next);
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        displayRef.current = target;
        setDisplay(target);
      }
    };

    frameRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameRef.current);
  }, [target, duration]);

  return display;
}
