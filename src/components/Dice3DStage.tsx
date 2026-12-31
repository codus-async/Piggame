import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EngineEventType, MatchPhase, Seat } from '@shared/types';
import type { DiceRollDirection } from '@/lib/diceRoll';
import type { DiceSceneHandle, DiceSceneState } from '@/three/diceScene';

export interface Dice3DDie {
  value: number | null;
  bust: boolean;
  dim: boolean;
}

export interface Dice3DPlayer {
  score: number;
  current: number;
}

interface Dice3DStageProps {
  dice: Dice3DDie[];
  rolling: boolean;
  targetValues?: number[] | null;
  rollSeq: number;
  rollStrength: number;
  rollDirection: DiceRollDirection;
  players: [Dice3DPlayer, Dice3DPlayer];
  targetScore: number;
  activeSeat: Seat;
  phase: MatchPhase | 'waiting';
  winner: Seat | null;
  eventSeq: number;
  eventType: EngineEventType | null;
  eventSeat: Seat | null;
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

function buildSceneState(props: Dice3DStageProps): DiceSceneState {
  return {
    dice: props.dice.map(die => ({
      value: die.value,
      bust: die.bust,
      dim: die.dim,
    })),
    rolling: props.rolling,
    targetValues: props.targetValues ?? null,
    rollSeq: props.rollSeq,
    rollStrength: props.rollStrength,
    rollDirection: props.rollDirection,
    players: [
      { score: props.players[0].score, current: props.players[0].current },
      { score: props.players[1].score, current: props.players[1].current },
    ],
    targetScore: props.targetScore,
    activeSeat: props.activeSeat,
    phase: props.phase,
    winner: props.winner,
    eventSeq: props.eventSeq,
    eventType: props.eventType,
    eventSeat: props.eventSeat,
  };
}

/**
 * Lazily mounts the Three.js tabletop scene (animated dice, tray, piggy banks
 * and coin stacks) over the SVG dice stage. The Three.js chunk only loads when
 * WebGL and motion are available; everything else keeps using the lightweight
 * SVG dice and CSS animations.
 */
export function Dice3DStage(props: Dice3DStageProps) {
  const { dice, rolling, targetValues, rollSeq, rollStrength, rollDirection, children } = props;
  const [enabled] = useState(supports3D);
  const [ready, setReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<DiceSceneHandle | null>(null);
  const latest = useRef<DiceSceneState>(buildSceneState(props));
  latest.current = buildSceneState(props);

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
        handle.update(latest.current);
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

  const {
    players,
    targetScore,
    activeSeat,
    phase,
    winner,
    eventSeq,
    eventType,
    eventSeat,
  } = props;

  useEffect(() => {
    handleRef.current?.update(
      buildSceneState({
        dice,
        rolling,
        targetValues,
        rollSeq,
        rollStrength,
        rollDirection,
        players,
        targetScore,
        activeSeat,
        phase,
        winner,
        eventSeq,
        eventType,
        eventSeat,
        children: null,
      }),
    );
  }, [
    dice,
    rolling,
    targetValues,
    rollSeq,
    rollStrength,
    rollDirection,
    players,
    targetScore,
    activeSeat,
    phase,
    winner,
    eventSeq,
    eventType,
    eventSeat,
  ]);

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
