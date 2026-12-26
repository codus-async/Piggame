import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DiceSceneHandle } from '@/three/diceScene';

export interface Dice3DDie {
  value: number | null;
  bust: boolean;
  dim: boolean;
}

interface Dice3DStageProps {
  dice: Dice3DDie[];
  rolling: boolean;
  /** Existing SVG dice, kept in the DOM for accessibility and as fallback. */
  children: ReactNode;
}

function supports3D(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    const probe = document.createElement('canvas');
    const gl =
      probe.getContext('webgl2') ??
      probe.getContext('webgl') ??
      probe.getContext('experimental-webgl');
    if (!gl) return false;
    const context = gl as WebGLRenderingContext;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * Lazily mounts the Three.js dice scene over the SVG dice stage. The Three.js
 * chunk only loads when WebGL and motion are available; everything else keeps
 * using the lightweight SVG dice.
 */
export function Dice3DStage({ dice, rolling, children }: Dice3DStageProps) {
  const [enabled] = useState(supports3D);
  const [ready, setReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<DiceSceneHandle | null>(null);
  const latest = useRef({ dice, rolling });
  latest.current = { dice, rolling };

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let handle: DiceSceneHandle | null = null;

    void import('@/three/diceScene')
      .then(({ createDiceScene }) => {
        if (cancelled) return;
        handle = createDiceScene(canvas);
        if (!handle) return;
        handleRef.current = handle;
        handle.update(latest.current.dice, latest.current.rolling);
        setReady(true);
      })
      .catch(() => {
        // Keep the SVG fallback if the chunk or WebGL context fails.
      });

    return () => {
      cancelled = true;
      handleRef.current = null;
      handle?.dispose();
      handle = null;
    };
  }, [enabled]);

  useEffect(() => {
    handleRef.current?.update(dice, rolling);
  }, [dice, rolling]);

  return (
    <>
      <div className="pig-dice-fallback" data-hidden={ready}>
        {children}
      </div>
      {enabled ? (
        <canvas
          ref={canvasRef}
          className="pig-dice-canvas"
          data-ready={ready}
          aria-hidden="true"
        />
      ) : null}
    </>
  );
}
