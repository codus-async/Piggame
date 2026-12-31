import * as CANNON from 'cannon-es';
import {
  ROLL_SETTLE_MS,
  type DiceRollDirection,
} from '../lib/diceRoll';

export interface SimQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface SimPose {
  position: { x: number; y: number; z: number };
  quaternion: SimQuat;
}

export interface SimImpact {
  die: number;
  kind: 'floor' | 'wall' | 'die';
  /** Normalised 0–1 impact energy for camera, tray and sound feedback. */
  strength: number;
  x: number;
  z: number;
}

export type SimPhase = 'idle' | 'tumbling' | 'replaying' | 'settling';

export interface DicePhysicsLayout {
  floorY: number;
  innerHalfX: number;
  innerHalfZ: number;
  dieHalf: number;
  baseSeparation: number;
}

export interface DiceRollSimOptions {
  layout?: Partial<DicePhysicsLayout>;
  random?: () => number;
}

export interface LaunchOptions {
  count: 1 | 2;
  baseXs: readonly [number, number];
  startQuats: readonly [SimQuat, SimQuat];
  strength: number;
  direction: DiceRollDirection;
  /**
   * Authoritative result orientations, when already known at launch (local
   * rolls and remote online rolls). Knowing the result up front lets the
   * throw be pre-simulated so the dice settle naturally on the right faces.
   */
  targetQuats?: readonly SimQuat[];
}

/** Shortest natural roll we accept from the pre-simulation search. */
export const MIN_TUMBLE_MS = 600;
/** Guided glide duration, only used for idle changes and rare fallbacks. */
export const SETTLE_MS = ROLL_SETTLE_MS;

const DEFAULT_LAYOUT: DicePhysicsLayout = {
  floorY: -0.588,
  innerHalfX: 1.98,
  innerHalfZ: 0.9,
  dieHalf: 0.4,
  baseSeparation: 0.52,
};

const FIXED_STEP = 1 / 60;
const MAX_FRAME_DT = 0.05;
const MAX_SUBSTEPS = 4;
/** Largest wall-clock gap credited to a single frame (e.g. tab wake-up). */
const MAX_ELAPSED_DT = 0.25;

// Tuned to feel like a real die on a board rather than a billiard ball on
// ice: the felt grips (high friction), bounces die quickly (low restitution),
// and gravity is scaled to the tray so arcs and clatter read at tabletop
// speed. Energy drains through contact, the way a real throw settles.
const GRAVITY = 28;
const LINEAR_DAMPING = 0.12;
const ANGULAR_DAMPING = 0.07;
const FLOOR_FRICTION = 0.18;
const FLOOR_RESTITUTION = 0.32;
const WALL_FRICTION = 0.2;
const WALL_RESTITUTION = 0.45;
const DIE_FRICTION = 0.25;
const DIE_RESTITUTION = 0.4;

const SPREAD_ANGLE = 0.45;
const KEEPALIVE_INTERVAL_MS = 320;
const KEEPALIVE_AFTER_MS = 1000;

const WALL_THICKNESS = 0.24;
const WALL_HEIGHT = 1.2;

// Pre-simulation attempts, used to pick a throw with a natural duration and
// a clean rest. The authoritative faces are guaranteed by the orientation
// offset described in planReplay, not by searching for a lucky landing.
const MAX_ATTEMPTS = 5;
const MAX_ATTEMPT_MS = 1900;
const PREFERRED_ROLL_MS: readonly [number, number] = [650, 1000];

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const cloneQuat = (q: SimQuat): SimQuat => ({ x: q.x, y: q.y, z: q.z, w: q.w });

const clonePose = (pose: SimPose): SimPose => ({
  position: { ...pose.position },
  quaternion: cloneQuat(pose.quaternion),
});

function sameQuat(a: SimQuat, b: SimQuat): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-5 &&
    Math.abs(a.y - b.y) < 1e-5 &&
    Math.abs(a.z - b.z) < 1e-5 &&
    Math.abs(a.w - b.w) < 1e-5
  );
}

/**
 * Local face normals of the die model (opposite faces sum to 7). The result
 * face is the one pointing at the camera (+Z) when the die rests, matching
 * the scene's FACE_TO_QUATERNION orientations.
 */
const FACE_NORMALS: ReadonlyArray<{ value: number; x: number; y: number; z: number }> = [
  { value: 1, x: 0, y: 0, z: 1 },
  { value: 6, x: 0, y: 0, z: -1 },
  { value: 2, x: 1, y: 0, z: 0 },
  { value: 5, x: -1, y: 0, z: 0 },
  { value: 3, x: 0, y: 1, z: 0 },
  { value: 4, x: 0, y: -1, z: 0 },
];

/** Rotate a local vector by a quaternion, returning the requested component. */
function rotatedComponent(q: SimQuat, x: number, y: number, z: number, axis: 'y' | 'z'): number {
  if (axis === 'z') {
    return (
      2 * (q.x * q.z - q.w * q.y) * x +
      2 * (q.y * q.z + q.w * q.x) * y +
      (1 - 2 * (q.x * q.x + q.y * q.y)) * z
    );
  }
  return (
    2 * (q.x * q.y + q.w * q.z) * x +
    (1 - 2 * (q.x * q.x + q.z * q.z)) * y +
    2 * (q.y * q.z - q.w * q.x) * z
  );
}

/** The face value pointing toward the camera (+Z) at this orientation. */
export function frontFaceValue(q: SimQuat): number {
  let best = 1;
  let bestZ = -Infinity;
  for (const face of FACE_NORMALS) {
    const z = rotatedComponent(q, face.x, face.y, face.z, 'z');
    if (z > bestZ) {
      bestZ = z;
      best = face.value;
    }
  }
  return best;
}

/** True when a face is flat against the felt (not leaning on a wall or die). */
function isFlat(q: SimQuat): boolean {
  let best = 0;
  for (const face of FACE_NORMALS) {
    const y = Math.abs(rotatedComponent(q, face.x, face.y, face.z, 'y'));
    if (y > best) best = y;
  }
  return best > 0.93;
}

interface BodyState {
  position: { x: number; y: number; z: number };
  quaternion: SimQuat;
  velocity: { x: number; y: number; z: number };
  angularVelocity: { x: number; y: number; z: number };
}

const cloneBodyState = (state: BodyState): BodyState => ({
  position: { ...state.position },
  quaternion: cloneQuat(state.quaternion),
  velocity: { ...state.velocity },
  angularVelocity: { ...state.angularVelocity },
});

interface WorldRig {
  world: CANNON.World;
  bodies: [CANNON.Body, CANNON.Body];
  bodyKinds: Map<number, 'floor' | 'wall'>;
  bodyDieIndex: Map<number, number>;
}

function createWorld(layout: DicePhysicsLayout): WorldRig {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -GRAVITY, 0),
    allowSleep: false,
  });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.quatNormalizeFast = false;
  world.quatNormalizeSkip = 0;
  const solver = world.solver as CANNON.GSSolver;
  solver.iterations = 6;
  solver.tolerance = 0.001;

  const dieMat = new CANNON.Material('die');
  const floorMat = new CANNON.Material('floor');
  const wallMat = new CANNON.Material('wall');
  const contact = (
    a: CANNON.Material,
    b: CANNON.Material,
    friction: number,
    restitution: number,
  ): void => {
    world.addContactMaterial(
      new CANNON.ContactMaterial(a, b, {
        friction,
        restitution,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 3,
        frictionEquationStiffness: 1e7,
        frictionEquationRelaxation: 3,
      }),
    );
  };
  contact(dieMat, floorMat, FLOOR_FRICTION, FLOOR_RESTITUTION);
  contact(dieMat, wallMat, WALL_FRICTION, WALL_RESTITUTION);
  contact(dieMat, dieMat, DIE_FRICTION, DIE_RESTITUTION);

  const bodyKinds = new Map<number, 'floor' | 'wall'>();
  const bodyDieIndex = new Map<number, number>();

  // Felt floor (top face at floorY).
  const floor = new CANNON.Body({
    mass: 0,
    shape: new CANNON.Plane(),
    material: floorMat,
  });
  floor.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
  floor.position.set(0, layout.floorY, 0);
  world.addBody(floor);
  bodyKinds.set(floor.id, 'floor');

  // Physical walls sit behind the visual tray walls and are tall enough that
  // a tumbling die can never hop out of the play area.
  const wallY = layout.floorY + WALL_HEIGHT / 2;
  const addWall = (x: number, z: number, halfX: number, halfZ: number): void => {
    const wall = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(halfX, WALL_HEIGHT / 2, halfZ)),
      material: wallMat,
    });
    wall.position.set(x, wallY, z);
    world.addBody(wall);
    bodyKinds.set(wall.id, 'wall');
  };
  const { innerHalfX, innerHalfZ } = layout;
  addWall(-(innerHalfX + WALL_THICKNESS / 2), 0, WALL_THICKNESS / 2, innerHalfZ + WALL_THICKNESS);
  addWall(innerHalfX + WALL_THICKNESS / 2, 0, WALL_THICKNESS / 2, innerHalfZ + WALL_THICKNESS);
  addWall(0, -(innerHalfZ + WALL_THICKNESS / 2), innerHalfX + WALL_THICKNESS, WALL_THICKNESS / 2);
  addWall(0, innerHalfZ + WALL_THICKNESS / 2, innerHalfX + WALL_THICKNESS, WALL_THICKNESS / 2);

  const shape = new CANNON.Box(
    new CANNON.Vec3(layout.dieHalf, layout.dieHalf, layout.dieHalf),
  );
  const makeBody = (): CANNON.Body =>
    new CANNON.Body({
      mass: 1,
      shape,
      material: dieMat,
      linearDamping: LINEAR_DAMPING,
      angularDamping: ANGULAR_DAMPING,
      allowSleep: false,
    });
  const bodies: [CANNON.Body, CANNON.Body] = [makeBody(), makeBody()];
  bodies.forEach((body, index) => bodyDieIndex.set(body.id, index));

  return { world, bodies, bodyKinds, bodyDieIndex };
}

function applyBodyState(body: CANNON.Body, state: BodyState): void {
  body.position.set(state.position.x, state.position.y, state.position.z);
  body.previousPosition.copy(body.position);
  body.interpolatedPosition.copy(body.position);
  body.quaternion.set(
    state.quaternion.x,
    state.quaternion.y,
    state.quaternion.z,
    state.quaternion.w,
  );
  body.previousQuaternion.copy(body.quaternion);
  body.interpolatedQuaternion.copy(body.quaternion);
  body.velocity.set(state.velocity.x, state.velocity.y, state.velocity.z);
  body.angularVelocity.set(
    state.angularVelocity.x,
    state.angularVelocity.y,
    state.angularVelocity.z,
  );
  body.force.setZero();
  body.torque.setZero();
  body.aabbNeedsUpdate = true;
  body.wakeUp();
}

function readBodyState(body: CANNON.Body): BodyState {
  return {
    position: { x: body.position.x, y: body.position.y, z: body.position.z },
    quaternion: {
      x: body.quaternion.x,
      y: body.quaternion.y,
      z: body.quaternion.z,
      w: body.quaternion.w,
    },
    velocity: { x: body.velocity.x, y: body.velocity.y, z: body.velocity.z },
    angularVelocity: {
      x: body.angularVelocity.x,
      y: body.angularVelocity.y,
      z: body.angularVelocity.z,
    },
  };
}

interface TimedImpact {
  atMs: number;
  impact: SimImpact;
}

interface AttemptResult {
  /** Recorded poses, one entry per physics step (frame 0 is the start). */
  frames: Array<[SimPose, SimPose]>;
  finalFrame: [SimPose, SimPose];
  impacts: TimedImpact[];
  durationMs: number;
  /** Per-die: came to rest flat (face is fixed by the orientation offset). */
  correct: [boolean, boolean];
  rested: boolean;
}


function quatMultiply(a: SimQuat, b: SimQuat): SimQuat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function axisAngleQuat(x: number, y: number, z: number, angle: number): SimQuat {
  const len = Math.hypot(x, y, z) || 1;
  const s = Math.sin(angle / 2) / len;
  return { x: x * s, y: y * s, z: z * s, w: Math.cos(angle / 2) };
}

/** The 24 rotational symmetries of a cube. */
const CUBE_ROTATIONS: SimQuat[] = (() => {
  const rotations: SimQuat[] = [{ x: 0, y: 0, z: 0, w: 1 }];
  for (const axis of [[1,0,0],[0,1,0],[0,0,1]] as const) {
    for (const angle of [Math.PI/2, Math.PI, -Math.PI/2]) {
      rotations.push(axisAngleQuat(axis[0], axis[1], axis[2], angle));
    }
  }
  for (const axis of [[1,1,0],[1,-1,0],[1,0,1],[1,0,-1],[0,1,1],[0,1,-1]] as const) {
    rotations.push(axisAngleQuat(axis[0], axis[1], axis[2], Math.PI));
  }
  for (const axis of [[1,1,1],[1,1,-1],[1,-1,1],[-1,1,1]] as const) {
    for (const angle of [(2*Math.PI)/3, -(2*Math.PI)/3]) {
      rotations.push(axisAngleQuat(axis[0], axis[1], axis[2], angle));
    }
  }
  return rotations;
})();

/**
 * Local rotation offset that makes a die resting at `finalQuat` show
 * `targetFace` toward the camera, choosing the cube symmetry closest to the
 * natural resting orientation so the landing keeps its natural yaw.
 */
function faceOffset(finalQuat: SimQuat, targetFace: number): SimQuat {
  let best: SimQuat = { x: 0, y: 0, z: 0, w: 1 };
  let bestDot = -Infinity;
  for (const rotation of CUBE_ROTATIONS) {
    const visual = quatMultiply(finalQuat, rotation);
    if (frontFaceValue(visual) !== targetFace) continue;
    const dot = Math.abs(
      visual.x * finalQuat.x + visual.y * finalQuat.y +
      visual.z * finalQuat.z + visual.w * finalQuat.w,
    );
    if (dot > bestDot) {
      bestDot = dot;
      best = rotation;
    }
  }
  return best;
}

interface CollisionEvent {
  body?: CANNON.Body | null;
  contact?: CANNON.ContactEquation | null;
}

/**
 * Rigid-body dice rollout built on cannon-es, with pre-simulated landings.
 *
 * A throw is simulated headlessly first, choosing a trajectory with a
 * natural duration and a clean rest, then replayed in real time — so the
 * bounce, grip, rocking and final rest are all genuine physics. The
 * authoritative faces are guaranteed by a fixed local orientation offset
 * per die (a cube symmetry, i.e. a valid relabelling of the die net) chosen
 * so the natural resting orientation shows the result face; the offset is
 * blended in during the opening scoop/tumble, where it is invisible. When
 * the result is not known at launch (an online roll awaiting the server),
 * the dice tumble live and the same planning runs from wherever they are
 * when it arrives.
 */
export class DiceRollSim {
  readonly poses: [SimPose, SimPose] = [
    {
      position: { x: 0, y: DEFAULT_LAYOUT.floorY + DEFAULT_LAYOUT.dieHalf, z: 0 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
    },
    {
      position: { x: 0, y: DEFAULT_LAYOUT.floorY + DEFAULT_LAYOUT.dieHalf, z: 0 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
    },
  ];

  private readonly layout: DicePhysicsLayout;
  private readonly restY: number;
  private readonly random: () => number;
  private readonly rig: WorldRig;
  private readonly bodyInWorld: [boolean, boolean] = [false, false];

  private _phase: SimPhase = 'idle';
  private _activeCount: 1 | 2 = 1;
  private baseXs: [number, number] = [0, 0];
  private elapsedMs = 0;
  private accumulator = 0;
  private targets: SimQuat[] = [];
  private targetsKnown = false;
  private nextNudgeAt = KEEPALIVE_AFTER_MS;

  // Replay state.
  private replayFrames: Array<[SimPose, SimPose]> = [];
  private replayImpacts: TimedImpact[] = [];
  private replayImpactIndex = 0;
  private replayElapsedMs = 0;
  private replayDurationMs = 0;
  private replayFallback: [boolean, boolean] = [false, false];

  // Guided glide state (idle changes and rare replay fallbacks).
  private settleFrom: [pose: SimPose, pose: SimPose] | null = null;
  private settleTargets: [SimQuat, SimQuat] | null = null;
  private settleMask: [boolean, boolean] = [true, true];
  private settleElapsedMs = 0;
  private settleDurationMs = SETTLE_MS;

  /** Attempts the last pre-simulation search needed (diagnostics/tests). */
  lastPlanAttempts = 0;
  /** Whether the last search found a fully natural landing. */
  lastPlanNatural = false;

  // Live-launch scoop (result unknown): lift into the throw before physics.
  private scoopFrom: [SimPose, SimPose] | null = null;
  private scoopInitial: BodyState[] | null = null;
  private scoopElapsedMs = 0;

  // Reused headless rig for pre-simulation attempts (allocating a fresh
  // cannon world per attempt caused a visible hitch at launch).
  private attemptRig: WorldRig | null = null;
  private attemptBodyInWorld: [boolean, boolean] = [false, false];
  private attemptStepImpacts = new Map<string, SimImpact>();

  private pendingImpacts: SimImpact[] = [];
  private stepImpacts = new Map<string, SimImpact>();

  constructor(options: DiceRollSimOptions = {}) {
    this.layout = { ...DEFAULT_LAYOUT, ...options.layout };
    this.restY = this.layout.floorY + this.layout.dieHalf;
    this.random = options.random ?? Math.random;
    for (const pose of this.poses) pose.position.y = this.restY;

    this.rig = createWorld(this.layout);
    this.rig.bodies.forEach((body, index) => {
      body.addEventListener('collide', (event: unknown) => {
        this.handleCollision(
          this.rig,
          index,
          event as CollisionEvent,
          this.stepImpacts,
        );
      });
    });
  }

  get phase(): SimPhase {
    return this._phase;
  }

  get activeCount(): 1 | 2 {
    return this._activeCount;
  }

  get rollingElapsedMs(): number {
    return this.elapsedMs;
  }

  get isTumbling(): boolean {
    return this._phase === 'tumbling' || this._phase === 'replaying';
  }

  /** Place the dice in their idle slots with exact target orientations. */
  snapToRest(
    count: 1 | 2,
    baseXs: readonly [number, number],
    targetQuats: readonly [SimQuat, SimQuat],
  ): void {
    this._activeCount = count;
    this.baseXs = [baseXs[0], baseXs[1]];
    this.targets = [cloneQuat(targetQuats[0]), cloneQuat(targetQuats[1])].slice(0, count);
    this.targetsKnown = true;
    this._phase = 'idle';
    this.elapsedMs = 0;
    this.accumulator = 0;
    this.pendingImpacts = [];
    this.stepImpacts.clear();
    this.replayFrames = [];

    for (let i = 0; i < 2; i += 1) {
      const pose = this.poses[i];
      pose.position.x = i < count ? this.baseXs[i] : 0;
      pose.position.y = this.restY;
      pose.position.z = 0;
      const q = targetQuats[Math.min(i, count - 1)];
      pose.quaternion = cloneQuat(q);
    }
  }

  /** Start a new throw from wherever the dice currently rest. */
  launch(options: LaunchOptions): void {
    const count = options.count;
    this._activeCount = count;
    this.baseXs = [options.baseXs[0], options.baseXs[1]];
    this.elapsedMs = 0;
    this.accumulator = 0;
    this.targets = [];
    this.targetsKnown = false;
    this.nextNudgeAt = KEEPALIVE_AFTER_MS;
    this.settleFrom = null;
    this.settleTargets = null;
    this.pendingImpacts = [];
    this.stepImpacts.clear();
    this.replayFrames = [];

    const initial = this.throwStates(options);

    if (options.targetQuats && options.targetQuats.length > 0) {
      this.targets = options.targetQuats.slice(0, count).map(cloneQuat);
      this.targetsKnown = true;
      this.planReplay(initial, 'launch', (attempt, states) =>
        attempt === 0 ? states : this.varyThrow(states),
      );
      return;
    }

    // Result unknown: scoop into the throw, then tumble live until
    // setTargets arrives.
    this._phase = 'tumbling';
    this.scoopFrom = [clonePose(this.poses[0]), clonePose(this.poses[1])];
    this.scoopInitial = initial;
    this.scoopElapsedMs = 0;
    for (let i = 0; i < 2; i += 1) this.setBodyActive(i, i < count);
  }

  /**
   * Supply the authoritative faces. During a live tumble this triggers the
   * pre-simulation search from the dice's current state; the remainder of
   * the roll is then a replayed natural landing.
   */
  setTargets(targetQuats: readonly SimQuat[]): void {
    if (this._phase === 'idle') return;
    const next: SimQuat[] = [];
    for (let i = 0; i < this._activeCount; i += 1) {
      next.push(cloneQuat(targetQuats[Math.min(i, targetQuats.length - 1)]));
    }
    const unchanged =
      this.targetsKnown &&
      this.targets.length === next.length &&
      next.every((q, i) => sameQuat(q, this.targets[i]));
    if (unchanged) return;

    this.targets = next;
    this.targetsKnown = true;

    if (this._phase === 'tumbling') {
      const initial: BodyState[] = this.scoopInitial
        ? this.scoopInitial.map(cloneBodyState)
        : [];
      if (!this.scoopInitial) {
        for (let i = 0; i < this._activeCount; i += 1) {
          initial.push(readBodyState(this.rig.bodies[i]));
        }
      }
      const mode = this.scoopInitial ? 'launch' : 'continuation';
      this.scoopInitial = null;
      this.scoopFrom = null;
      this.planReplay(initial, mode, (attempt, states) =>
        attempt === 0 ? states : this.varyContinuation(states, attempt),
      );
    } else {
      // Result changed mid-replay/landing (e.g. Undo): glide to the new face.
      this.beginSettleFromPoses(this.poses, [true, true]);
    }
  }

  /**
   * Guided glide from wherever the dice are (Undo, New Game, dice-count
   * changes). Not used for rolls themselves.
   */
  settleFromCurrent(
    count: 1 | 2,
    baseXs: readonly [number, number],
    targetQuats: readonly [SimQuat, SimQuat],
  ): void {
    this._activeCount = count;
    this.baseXs = [baseXs[0], baseXs[1]];
    this.targets = [cloneQuat(targetQuats[0]), cloneQuat(targetQuats[1])].slice(0, count);
    this.targetsKnown = true;
    this.elapsedMs = MIN_TUMBLE_MS;
    this.accumulator = 0;
    this.beginSettleFromPoses(this.poses, [true, true]);
  }

  /** Advance the simulation by a frame delta; drain impacts separately. */
  step(deltaSeconds: number): void {
    if (this._phase === 'idle') return;
    const rawDt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
    const elapsedDt = Math.min(rawDt, MAX_ELAPSED_DT);

    if (this._phase === 'settling') {
      this.elapsedMs += elapsedDt * 1000;
      this.stepSettling(elapsedDt);
      return;
    }
    if (this._phase === 'replaying') {
      this.stepReplay(elapsedDt);
      return;
    }

    // Live tumble while waiting for the authoritative result.
    this.elapsedMs += elapsedDt * 1000;
    if (this.scoopInitial && this.scoopFrom) {
      this.scoopElapsedMs += elapsedDt * 1000;
      const t = clamp(this.scoopElapsedMs / 70, 0, 1);
      const eased = 1 - Math.pow(1 - t, 2);
      for (let i = 0; i < this._activeCount; i += 1) {
        const from = this.scoopFrom[i];
        const to = this.scoopInitial[i];
        const pose = this.poses[i];
        pose.position.x = from.position.x + (to.position.x - from.position.x) * eased;
        pose.position.y = from.position.y + (to.position.y - from.position.y) * eased;
        pose.position.z = from.position.z + (to.position.z - from.position.z) * eased;
        slerpQuat(from.quaternion, to.quaternion, eased, pose.quaternion);
      }
      if (t >= 1) {
        for (let i = 0; i < this._activeCount; i += 1) {
          applyBodyState(this.rig.bodies[i], this.scoopInitial[i]);
        }
        this.scoopInitial = null;
        this.scoopFrom = null;
      }
      return;
    }
    this.accumulator += Math.min(rawDt, MAX_FRAME_DT);
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < MAX_SUBSTEPS) {
      this.stepPhysics(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }
    if (steps === MAX_SUBSTEPS) this.accumulator = 0;

    if (this.elapsedMs >= this.nextNudgeAt) {
      this.keepAlive();
      this.nextNudgeAt = this.elapsedMs + KEEPALIVE_INTERVAL_MS;
    }
  }

  /** Returns and clears impacts collected since the previous call. */
  drainImpacts(): SimImpact[] {
    if (this.pendingImpacts.length === 0) return [];
    const impacts = this.pendingImpacts;
    this.pendingImpacts = [];
    return impacts;
  }

  // -- Throw construction ---------------------------------------------------

  private throwStates(options: LaunchOptions): BodyState[] {
    const count = options.count;
    const power = clamp((options.strength - 0.65) / 0.9, 0, 1);
    const directionLength = Math.hypot(options.direction.x, options.direction.y);
    const hasDirection = directionLength > 0.1;
    const baseAngle = hasDirection
      ? Math.atan2(options.direction.x / directionLength, options.direction.y / directionLength)
      : this.random() * Math.PI * 2;
    const splaySign = Math.cos(baseAngle) >= 0 ? 1 : -1;

    const states: BodyState[] = [];
    for (let i = 0; i < count; i += 1) {
      const pose = this.poses[i];
      const angle =
        baseAngle + (count > 1 ? (i === 0 ? 1 : -1) * SPREAD_ANGLE * splaySign : 0);
      const speed = 2.5 + power * 1.5;
      const lift = 2.6 + power * 0.7;
      states.push({
        position: {
          x: pose.position.x,
          y: this.restY + 0.34,
          z: pose.position.z,
        },
        quaternion: cloneQuat(options.startQuats[i]),
        velocity: {
          x: Math.sin(angle) * speed,
          y: lift,
          z: Math.cos(angle) * speed,
        },
        angularVelocity: this.spinFor(angle, power),
      });
    }
    return states;
  }

  /**
   * Spin that matches the travel direction, like a real thrown die: mostly
   * rotation about the horizontal axis perpendicular to travel, at roughly
   * rolling rate, with a little random wobble.
   */
  private spinFor(angle: number, power: number): BodyState['angularVelocity'] {
    const spin = 9.5 + power * 4.5;
    const dirX = Math.sin(angle);
    const dirZ = Math.cos(angle);
    return {
      x: dirZ * spin + (this.random() - 0.5) * spin * 0.95,
      y: (this.random() - 0.5) * spin * 0.8,
      z: -dirX * spin + (this.random() - 0.5) * spin * 0.95,
    };
  }

  /** A fresh variation of the launch throw for the next search attempt. */
  private varyThrow(base: BodyState[]): BodyState[] {
    return base.map(state => {
      const speed = Math.hypot(state.velocity.x, state.velocity.z);
      const angle = Math.atan2(state.velocity.x, state.velocity.z) +
        (this.random() - 0.5) * 0.75;
      const nextSpeed = speed * (0.82 + this.random() * 0.4);
      return {
        position: { ...state.position },
        quaternion: cloneQuat(state.quaternion),
        velocity: {
          x: Math.sin(angle) * nextSpeed,
          y: state.velocity.y * (0.75 + this.random() * 0.55),
          z: Math.cos(angle) * nextSpeed,
        },
        angularVelocity: {
          x: state.angularVelocity.x * (0.55 + this.random() * 1.1) +
            (this.random() - 0.5) * 6,
          y: (this.random() - 0.5) * 8,
          z: state.angularVelocity.z * (0.55 + this.random() * 1.1) +
            (this.random() - 0.5) * 6,
        },
      };
    });
  }

  /**
   * A variation of a mid-tumble state: a small extra impulse, growing with
   * the attempt number so early attempts stay close to the live trajectory.
   */
  private varyContinuation(base: BodyState[], attempt: number): BodyState[] {
    const scale = Math.min(1, 0.2 + attempt / 22);
    return base.map(state => ({
      position: { ...state.position },
      quaternion: cloneQuat(state.quaternion),
      velocity: {
        x: state.velocity.x + (this.random() - 0.5) * 1.7 * scale,
        y: state.velocity.y + this.random() * 1.35 * scale,
        z: state.velocity.z + (this.random() - 0.5) * 1.7 * scale,
      },
      angularVelocity: {
        x: state.angularVelocity.x + (this.random() - 0.5) * 7.5 * scale,
        y: state.angularVelocity.y + (this.random() - 0.5) * 5 * scale,
        z: state.angularVelocity.z + (this.random() - 0.5) * 7.5 * scale,
      },
    }));
  }

  // -- Pre-simulation search ------------------------------------------------

  private planReplay(
    initial: BodyState[],
    mode: 'launch' | 'continuation',
    vary: (attempt: number, states: BodyState[]) => BodyState[],
  ): void {
    const targetFaces = this.targets.map(q => frontFaceValue(q));
    const elapsedBefore = this.elapsedMs;
    let bestStates: BodyState[] | null = null;
    let bestScore = -Infinity;
    let attemptCount = 0;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      attemptCount = attempt + 1;
      const states = vary(attempt, initial.map(cloneBodyState));
      const result = this.simulateAttempt(states, false);
      const totalMs = elapsedBefore + result.durationMs;
      const flatCount = result.correct
        .slice(0, this._activeCount)
        .filter(Boolean).length;

      const durationPenalty =
        totalMs < PREFERRED_ROLL_MS[0]
          ? (PREFERRED_ROLL_MS[0] - totalMs) / 1000
          : totalMs > PREFERRED_ROLL_MS[1]
            ? (totalMs - PREFERRED_ROLL_MS[1]) / 1000
            : 0;
      const score =
        (result.rested ? 10 : 0) + flatCount * 2 - durationPenalty * 4;
      if (score > bestScore) {
        bestScore = score;
        bestStates = states;
      }
      if (
        result.rested &&
        flatCount === this._activeCount &&
        totalMs >= PREFERRED_ROLL_MS[0] &&
        totalMs <= PREFERRED_ROLL_MS[1]
      ) {
        break;
      }
    }

    // Re-run the winning throw recording frames (deterministic, so the
    // trajectory is identical to the scored attempt).
    const chosen = this.simulateAttempt(bestStates as BodyState[], true);
    this.lastPlanAttempts = attemptCount;
    this.lastPlanNatural = chosen.rested;

    // Orientation offsets: rotate each die's visual orientation by a fixed
    // cube symmetry so its natural resting pose shows the authoritative
    // face. The offset blends in over the opening scoop (launch) or the
    // first moments of the remaining tumble (continuation).
    const finalFrame = chosen.finalFrame;
    const offsets: SimQuat[] = [];
    for (let i = 0; i < 2; i += 1) {
      offsets.push(
        i < this._activeCount
          ? faceOffset(finalFrame[i].quaternion, targetFaces[i])
          : { x: 0, y: 0, z: 0, w: 1 },
      );
    }
    const identity: SimQuat = { x: 0, y: 0, z: 0, w: 1 };
    const blendMs = mode === 'launch' ? 0 : 200;
    const frames = chosen.frames.map((frame, frameIndex) => {
      const atMs = frameIndex * FIXED_STEP * 1000;
      const blend = blendMs === 0 ? 1 : clamp(atMs / blendMs, 0, 1);
      return frame.map((pose, i) => {
        if (i >= this._activeCount) return clonePose(pose);
        const offset: SimQuat = { ...identity };
        slerpQuat(identity, offsets[i], blend, offset);
        return {
          position: { ...pose.position },
          quaternion: quatMultiply(pose.quaternion, offset),
        };
      }) as [SimPose, SimPose];
    });

    if (mode === 'launch') {
      // Scoop: lift the dice from rest into the throw over ~100ms, turning
      // them in hand, instead of teleporting to the release height.
      const scoopFrames: Array<[SimPose, SimPose]> = [];
      const scoopSteps = 4;
      for (let step = 0; step < scoopSteps; step += 1) {
        const t = step / scoopSteps;
        const eased = 1 - Math.pow(1 - t, 2);
        scoopFrames.push(
          frames[0].map((pose, i) => {
            const from = this.poses[i];
            const quaternion: SimQuat = { ...from.quaternion };
            slerpQuat(from.quaternion, pose.quaternion, eased, quaternion);
            return {
              position: {
                x: from.position.x + (pose.position.x - from.position.x) * eased,
                y: from.position.y + (pose.position.y - from.position.y) * eased,
                z: from.position.z + (pose.position.z - from.position.z) * eased,
              },
              quaternion,
            };
          }) as [SimPose, SimPose],
        );
      }
      this.replayFrames = [...scoopFrames, ...frames];
      this.replayDurationMs = chosen.durationMs + scoopSteps * FIXED_STEP * 1000;
      this.replayImpacts = chosen.impacts.map(timed => ({
        atMs: timed.atMs + scoopSteps * FIXED_STEP * 1000,
        impact: timed.impact,
      }));
    } else {
      this.replayFrames = frames;
      this.replayDurationMs = chosen.durationMs;
      this.replayImpacts = chosen.impacts;
    }
    this.replayImpactIndex = 0;
    this.replayElapsedMs = 0;
    // Glide only if a die came to rest leaning (not flat); the face itself
    // is already correct via the offset.
    this.replayFallback = [
      this._activeCount > 0 && !chosen.correct[0],
      this._activeCount > 1 && !chosen.correct[1],
    ];
    this._phase = 'replaying';
    this.applyReplayPose(0);
  }

  private simulateAttempt(states: BodyState[], record = true): AttemptResult {
    if (!this.attemptRig) {
      this.attemptRig = createWorld(this.layout);
      const rig = this.attemptRig;
      rig.bodies.forEach((body, index) => {
        body.addEventListener('collide', (event: unknown) => {
          this.handleCollision(rig, index, event as CollisionEvent, this.attemptStepImpacts);
        });
      });
    }
    const rig = this.attemptRig;
    const count = this._activeCount;
    const impacts: TimedImpact[] = [];
    const stepImpacts = this.attemptStepImpacts;
    let clockMs = 0;

    rig.bodies.forEach((body, index) => {
      if (index < count) {
        if (!this.attemptBodyInWorld[index]) {
          rig.world.addBody(body);
          this.attemptBodyInWorld[index] = true;
        }
        applyBodyState(body, states[index]);
      } else if (this.attemptBodyInWorld[index]) {
        rig.world.removeBody(body);
        this.attemptBodyInWorld[index] = false;
      }
    });

    const frameOf = (): [SimPose, SimPose] => {
      const poses: SimPose[] = [];
      for (let i = 0; i < 2; i += 1) {
        if (i < count) {
          const body = rig.bodies[i];
          poses.push({
            position: { x: body.position.x, y: body.position.y, z: body.position.z },
            quaternion: {
              x: body.quaternion.x,
              y: body.quaternion.y,
              z: body.quaternion.z,
              w: body.quaternion.w,
            },
          });
        } else {
          poses.push(clonePose(this.poses[i]));
        }
      }
      return [poses[0], poses[1]];
    };

    const frames: Array<[SimPose, SimPose]> = record ? [frameOf()] : [];
    let calmSteps = 0;
    let rested = false;
    const maxSteps = Math.round(MAX_ATTEMPT_MS / (FIXED_STEP * 1000));
    for (let step = 0; step < maxSteps; step += 1) {
      stepImpacts.clear();
      rig.world.step(FIXED_STEP);
      clockMs += FIXED_STEP * 1000;
      for (const impact of stepImpacts.values()) {
        impacts.push({ atMs: clockMs, impact });
      }
      if (record) frames.push(frameOf());

      const calm = rig.bodies.slice(0, count).every(body =>
        body.velocity.length() < 0.14 &&
        body.angularVelocity.length() < 0.5 &&
        Math.abs(body.position.y - this.restY) < 0.045,
      );
      calmSteps = calm ? calmSteps + 1 : 0;
      if (calmSteps >= 5 && clockMs > 380) {
        rested = true;
        break;
      }
    }

    const finalFrame = frameOf();
    const correct: [boolean, boolean] = [false, false];
    for (let i = 0; i < count; i += 1) {
      correct[i] = isFlat(finalFrame[i].quaternion);
    }

    return { frames, finalFrame, impacts, durationMs: clockMs, correct, rested };
  }

  private stepReplay(dt: number): void {
    this.replayElapsedMs += dt * 1000;
    this.elapsedMs += dt * 1000;

    while (
      this.replayImpactIndex < this.replayImpacts.length &&
      this.replayImpacts[this.replayImpactIndex].atMs <= this.replayElapsedMs
    ) {
      this.pendingImpacts.push(this.replayImpacts[this.replayImpactIndex].impact);
      this.replayImpactIndex += 1;
    }

    if (this.replayElapsedMs >= this.replayDurationMs) {
      this.applyReplayPose(this.replayFrames.length - 1);
      this.replayFrames = [];
      if (this.replayFallback[0] || this.replayFallback[1]) {
        // Rare: no searched throw landed every face. Glide only the wrong
        // die the last few degrees; the other rests where physics left it.
        this.beginSettleFromPoses(this.poses, this.replayFallback);
      } else {
        this._phase = 'idle';
      }
      return;
    }

    const frameFloat = this.replayElapsedMs / (FIXED_STEP * 1000);
    const index = Math.min(Math.floor(frameFloat), this.replayFrames.length - 2);
    const t = clamp(frameFloat - index, 0, 1);
    const from = this.replayFrames[index];
    const to = this.replayFrames[index + 1];
    for (let i = 0; i < this._activeCount; i += 1) {
      const pose = this.poses[i];
      pose.position.x = from[i].position.x + (to[i].position.x - from[i].position.x) * t;
      pose.position.y = from[i].position.y + (to[i].position.y - from[i].position.y) * t;
      pose.position.z = from[i].position.z + (to[i].position.z - from[i].position.z) * t;
      slerpQuat(from[i].quaternion, to[i].quaternion, t, pose.quaternion);
    }
  }

  private applyReplayPose(frameIndex: number): void {
    const frame = this.replayFrames[frameIndex];
    if (!frame) return;
    for (let i = 0; i < this._activeCount; i += 1) {
      this.poses[i] = clonePose(frame[i]);
    }
  }

  // -- Live tumble (result not yet known) ------------------------------------

  private setBodyActive(index: number, active: boolean): void {
    const body = this.rig.bodies[index];
    if (active && !this.bodyInWorld[index]) {
      this.rig.world.addBody(body);
      this.bodyInWorld[index] = true;
    } else if (!active && this.bodyInWorld[index]) {
      this.rig.world.removeBody(body);
      this.bodyInWorld[index] = false;
    }
  }

  private stepPhysics(dt: number): void {
    this.stepImpacts.clear();
    this.rig.world.step(dt);
    for (let i = 0; i < this._activeCount; i += 1) {
      const body = this.rig.bodies[i];
      const pose = this.poses[i];
      pose.position.x = body.position.x;
      pose.position.y = body.position.y;
      pose.position.z = body.position.z;
      const q = body.quaternion;
      const invLen = 1 / (Math.hypot(q.x, q.y, q.z, q.w) || 1);
      pose.quaternion.x = q.x * invLen;
      pose.quaternion.y = q.y * invLen;
      pose.quaternion.z = q.z * invLen;
      pose.quaternion.w = q.w * invLen;
    }
    for (const impact of this.stepImpacts.values()) {
      this.pendingImpacts.push(impact);
    }
    if (this.pendingImpacts.length > 12) {
      this.pendingImpacts = this.pendingImpacts.slice(-12);
    }
    this.stepImpacts.clear();
  }

  private handleCollision(
    rig: WorldRig,
    index: number,
    event: CollisionEvent,
    into: Map<string, SimImpact>,
  ): void {
    if (index >= this._activeCount) return;
    const contact = event?.contact;
    const other = event?.body;
    if (!contact || !other) return;

    let kind: SimImpact['kind'] | null = null;
    const otherKind = rig.bodyKinds.get(other.id);
    if (otherKind) {
      kind = otherKind;
    } else {
      const otherDie = rig.bodyDieIndex.get(other.id);
      if (otherDie !== undefined && otherDie !== index) {
        if (otherDie < index) return;
        kind = 'die';
      }
    }
    if (!kind) return;

    const impactVelocity = Math.abs(contact.getImpactVelocityAlongNormal());
    if (impactVelocity < 0.65) return;
    const strength = clamp((impactVelocity - 0.45) / 3.2, 0.08, 1);
    const key = `${index}:${kind}`;
    const existing = into.get(key);
    if (existing && existing.strength >= strength) return;

    const body = rig.bodies[index];
    into.set(key, {
      die: index,
      kind,
      strength,
      x: body.position.x,
      z: body.position.z,
    });
  }

  private keepAlive(): void {
    const impulseSign = (): number => (this.random() < 0.5 ? -1 : 1);
    for (let i = 0; i < this._activeCount; i += 1) {
      const body = this.rig.bodies[i];
      if (body.position.y > this.restY + 0.24) continue;
      body.velocity.y = Math.max(body.velocity.y, 1.0 + this.random() * 0.25);
      body.velocity.x += (this.random() - 0.5) * 1.0;
      body.velocity.z += (this.random() - 0.5) * 1.0;
      body.angularVelocity.x += impulseSign() * (3 + this.random() * 2.5);
      body.angularVelocity.y += impulseSign() * (1.5 + this.random() * 1.5);
      body.angularVelocity.z += impulseSign() * (3 + this.random() * 2.5);
    }
  }

  // -- Guided glide ----------------------------------------------------------

  private beginSettleFromPoses(
    startPoses: readonly SimPose[],
    mask: [boolean, boolean],
  ): void {
    const from: SimPose[] = [];
    for (let i = 0; i < this._activeCount; i += 1) {
      from.push(clonePose(startPoses[i]));
    }
    this.settleFrom = from as [SimPose, SimPose];
    this.settleTargets = [
      cloneQuat(this.targets[0]),
      cloneQuat(this.targets[this.targets.length > 1 ? 1 : 0]),
    ];
    this.settleMask = mask;
    this.settleElapsedMs = 0;
    this.settleDurationMs = SETTLE_MS;
    this.accumulator = 0;
    this._phase = 'settling';
  }

  private stepSettling(dt: number): void {
    this.settleElapsedMs += dt * 1000;
    const t = Math.min(1, this.settleElapsedMs / this.settleDurationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    const hop = Math.sin(Math.PI * eased) * 0.032;

    for (let i = 0; i < this._activeCount; i += 1) {
      if (!this.settleMask[i]) continue;
      const from = this.settleFrom?.[i];
      const target = this.settleTargets?.[i];
      if (!from || !target) continue;
      const pose = this.poses[i];
      const targetX = this.baseXs[i];
      pose.position.x = from.position.x + (targetX - from.position.x) * eased;
      pose.position.z = from.position.z * (1 - eased);
      slerpQuat(from.quaternion, target, eased, pose.quaternion);
      const halfHeight = this.layout.dieHalf * verticalExtentFactor(pose.quaternion);
      pose.position.y = Math.max(
        from.position.y + (this.restY - from.position.y) * eased + hop,
        this.layout.floorY + halfHeight,
      );
    }

    if (t >= 1) {
      for (let i = 0; i < this._activeCount; i += 1) {
        if (!this.settleMask[i]) continue;
        const target = this.settleTargets?.[i];
        if (!target) continue;
        const pose = this.poses[i];
        pose.position.x = this.baseXs[i];
        pose.position.y = this.restY;
        pose.position.z = 0;
        pose.quaternion = cloneQuat(target);
      }
      this._phase = 'idle';
      this.settleFrom = null;
      this.settleTargets = null;
    }
  }
}

/** Vertical support width of a unit cube at the given orientation, in [1, √3]. */
function verticalExtentFactor(q: SimQuat): number {
  const { x, y, z, w } = q;
  const xy = 2 * (x * y + w * z);
  const yy = 1 - 2 * (x * x + z * z);
  const zy = 2 * (y * z - w * x);
  return Math.abs(xy) + Math.abs(yy) + Math.abs(zy);
}

function slerpQuat(a: SimQuat, b: SimQuat, t: number, out: SimQuat): void {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  if (dot > 0.9995) {
    const x = a.x + (bx - a.x) * t;
    const y = a.y + (by - a.y) * t;
    const z = a.z + (bz - a.z) * t;
    const w = a.w + (bw - a.w) * t;
    const invLen = 1 / (Math.hypot(x, y, z, w) || 1);
    out.x = x * invLen;
    out.y = y * invLen;
    out.z = z * invLen;
    out.w = w * invLen;
    return;
  }

  const theta = Math.acos(clamp(dot, -1, 1));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  out.x = a.x * wa + bx * wb;
  out.y = a.y * wa + by * wb;
  out.z = a.z * wa + bz * wb;
  out.w = a.w * wa + bw * wb;
}
