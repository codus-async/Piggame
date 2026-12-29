import * as CANNON from 'cannon-es';
import {
  ROLL_ANIMATION_MS,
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

export type SimPhase = 'idle' | 'tumbling' | 'settling';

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
}

/** How long physics tumbles before the result is allowed to pull the dice in. */
export const MIN_TUMBLE_MS = ROLL_ANIMATION_MS;
/** Guided landing duration once the authoritative face is known. */
export const SETTLE_MS = ROLL_SETTLE_MS;

const DEFAULT_LAYOUT: DicePhysicsLayout = {
  floorY: -0.55,
  innerHalfX: 1.21,
  innerHalfZ: 0.86,
  dieHalf: 0.49,
  baseSeparation: 0.61,
};

const FIXED_STEP = 1 / 120;
const MAX_FRAME_DT = 0.05;
const MAX_SUBSTEPS = 6;
/** Largest wall-clock gap credited to a single frame (e.g. tab wake-up). */
const MAX_ELAPSED_DT = 0.25;

// The tray is compact, so the dice are intentionally low-friction and rely on
// damping plus wall/die impacts to drain energy. This keeps them lively and
// sliding/bouncing for the full roll without sliding forever.
const GRAVITY = 27;
const LINEAR_DAMPING = 0.22;
const ANGULAR_DAMPING = 0.16;
const FLOOR_FRICTION = 0.002;
const FLOOR_RESTITUTION = 0.3;
const WALL_FRICTION = 0.008;
const WALL_RESTITUTION = 0.74;
const DIE_FRICTION = 0.004;
const DIE_RESTITUTION = 0.64;

const SPREAD_ANGLE = 0.55;
const DIRECTION_JITTER = 0.28;
const KEEPALIVE_INTERVAL_MS = 280;

const WALL_THICKNESS = 0.24;
const WALL_HEIGHT = 1.2;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const cloneQuat = (q: SimQuat): SimQuat => ({ x: q.x, y: q.y, z: q.z, w: q.w });

function sameQuat(a: SimQuat, b: SimQuat): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-5 &&
    Math.abs(a.y - b.y) < 1e-5 &&
    Math.abs(a.z - b.z) < 1e-5 &&
    Math.abs(a.w - b.w) < 1e-5
  );
}

/**
 * Deterministic rigid-body dice rollout built on cannon-es.
 *
 * The dice tumble, bounce off the felt and tray walls and collide with each
 * other under real rigid-body physics. Because the authoritative face is owned
 * by the game engine, the final few centimetres are a short guided landing
 * (slerp/lerp) into the exact target pose: physics provides the roll feel, the
 * engine always provides the result.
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
  private readonly world: CANNON.World;
  private readonly bodies: [CANNON.Body, CANNON.Body];
  private readonly bodyInWorld: [boolean, boolean] = [false, false];
  private readonly bodyKinds = new Map<number, 'floor' | 'wall'>();
  private readonly bodyDieIndex = new Map<number, number>();

  private _phase: SimPhase = 'idle';
  private _activeCount: 1 | 2 = 1;
  private baseXs: [number, number] = [0, 0];
  private elapsedMs = 0;
  private accumulator = 0;
  private targets: SimQuat[] = [];
  private targetsKnown = false;
  private nextNudgeAt = MIN_TUMBLE_MS;

  private settleFrom: [pose: SimPose, pose: SimPose] | null = null;
  private settleTargets: [SimQuat, SimQuat] | null = null;
  private settleElapsedMs = 0;
  private settleDurationMs = SETTLE_MS;

  private pendingImpacts: SimImpact[] = [];
  private stepImpacts = new Map<string, SimImpact>();

  constructor(options: DiceRollSimOptions = {}) {
    this.layout = { ...DEFAULT_LAYOUT, ...options.layout };
    this.restY = this.layout.floorY + this.layout.dieHalf;
    this.random = options.random ?? Math.random;

    for (const pose of this.poses) {
      pose.position.y = this.restY;
    }

    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -GRAVITY, 0),
      allowSleep: false,
    });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.quatNormalizeFast = false;
    this.world.quatNormalizeSkip = 0;
    const solver = this.world.solver as CANNON.GSSolver;
    solver.iterations = 10;
    solver.tolerance = 0.001;

    const dieMat = new CANNON.Material('die');
    const floorMat = new CANNON.Material('floor');
    const wallMat = new CANNON.Material('wall');
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(dieMat, floorMat, {
        friction: FLOOR_FRICTION,
        restitution: FLOOR_RESTITUTION,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 3,
        frictionEquationStiffness: 1e7,
        frictionEquationRelaxation: 3,
      }),
    );
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(dieMat, wallMat, {
        friction: WALL_FRICTION,
        restitution: WALL_RESTITUTION,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 3,
        frictionEquationStiffness: 1e7,
        frictionEquationRelaxation: 3,
      }),
    );
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(dieMat, dieMat, {
        friction: DIE_FRICTION,
        restitution: DIE_RESTITUTION,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 3,
        frictionEquationStiffness: 1e7,
        frictionEquationRelaxation: 3,
      }),
    );

    // Felt floor (top face at floorY).
    const floor = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Plane(),
      material: floorMat,
    });
    floor.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    floor.position.set(0, this.layout.floorY, 0);
    this.world.addBody(floor);
    this.bodyKinds.set(floor.id, 'floor');

    // The physical walls sit behind the visual tray walls and are tall enough
    // that a tumbling die can never hop out of the play area.
    const wallY = this.layout.floorY + WALL_HEIGHT / 2;
    const addWall = (
      x: number,
      z: number,
      halfX: number,
      halfZ: number,
    ): void => {
      const wall = new CANNON.Body({
        mass: 0,
        shape: new CANNON.Box(
          new CANNON.Vec3(halfX, WALL_HEIGHT / 2, halfZ),
        ),
        material: wallMat,
      });
      wall.position.set(x, wallY, z);
      this.world.addBody(wall);
      this.bodyKinds.set(wall.id, 'wall');
    };
    const { innerHalfX, innerHalfZ } = this.layout;
    addWall(
      -(innerHalfX + WALL_THICKNESS / 2),
      0,
      WALL_THICKNESS / 2,
      innerHalfZ + WALL_THICKNESS,
    );
    addWall(
      innerHalfX + WALL_THICKNESS / 2,
      0,
      WALL_THICKNESS / 2,
      innerHalfZ + WALL_THICKNESS,
    );
    addWall(
      0,
      -(innerHalfZ + WALL_THICKNESS / 2),
      innerHalfX + WALL_THICKNESS,
      WALL_THICKNESS / 2,
    );
    addWall(
      0,
      innerHalfZ + WALL_THICKNESS / 2,
      innerHalfX + WALL_THICKNESS,
      WALL_THICKNESS / 2,
    );

    const shape = new CANNON.Box(
      new CANNON.Vec3(this.layout.dieHalf, this.layout.dieHalf, this.layout.dieHalf),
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
    this.bodies = [makeBody(), makeBody()];
    this.bodies.forEach((body, index) => {
      this.bodyDieIndex.set(body.id, index);
      body.addEventListener('collide', (event: unknown) => {
        this.handleCollision(index, event as CollisionEvent);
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
    return this._phase === 'tumbling';
  }

  /** Place the dice in their idle slots with exact target orientations. */
  snapToRest(
    count: 1 | 2,
    baseXs: readonly [number, number],
    targetQuats: readonly [SimQuat, SimQuat],
  ): void {
    this._activeCount = count;
    this.baseXs = [baseXs[0], baseXs[1]];
    this.targets = [cloneQuat(targetQuats[0]), cloneQuat(targetQuats[1])].slice(
      0,
      count,
    );
    this.targetsKnown = true;
    this._phase = 'idle';
    this.elapsedMs = 0;
    this.accumulator = 0;
    this.pendingImpacts = [];
    this.stepImpacts.clear();

    for (let i = 0; i < 2; i += 1) {
      const pose = this.poses[i];
      pose.position.x = i < count ? this.baseXs[i] : 0;
      pose.position.y = this.restY;
      pose.position.z = 0;
      const q = targetQuats[Math.min(i, count - 1)];
      pose.quaternion.x = q.x;
      pose.quaternion.y = q.y;
      pose.quaternion.z = q.z;
      pose.quaternion.w = q.w;
    }
  }

  /** Start a new physical roll from the resting slots. */
  launch(options: LaunchOptions): void {
    const count = options.count;
    this._activeCount = count;
    this.baseXs = [options.baseXs[0], options.baseXs[1]];
    this._phase = 'tumbling';
    this.elapsedMs = 0;
    this.accumulator = 0;
    this.targets = [];
    this.targetsKnown = false;
    this.nextNudgeAt = MIN_TUMBLE_MS;
    this.settleFrom = null;
    this.settleTargets = null;
    this.pendingImpacts = [];
    this.stepImpacts.clear();

    for (let i = 0; i < 2; i += 1) {
      this.setBodyActive(i, i < count);
    }

    const power = clamp((options.strength - 0.65) / 0.9, 0, 1);
    const directionLength = Math.hypot(options.direction.x, options.direction.y);
    const hasDirection = directionLength > 0.1;
    const dirX = hasDirection ? options.direction.x / directionLength : 0;
    const dirZ = hasDirection ? options.direction.y / directionLength : 0;
    const randomAngle = this.random() * Math.PI * 2;
    const baseAngle = hasDirection
      ? Math.atan2(dirX, dirZ)
      : randomAngle;

    const launchSpeed = (3.6 + power * 1.5) * (0.92 + this.random() * 0.16);
    const launchLift = (2.2 + power * 1.15) * (0.9 + this.random() * 0.2);
    const spinScale = (11 + power * 5) * (0.86 + this.random() * 0.28);
    // Fan the two dice toward one another so their paths cross and collide,
    // no matter which way the tray was flicked. A die that starts on the left
    // is sent slightly right for a forward flick (and vice versa), which keeps
    // the two-dice roll lively without making the launch direction ambiguous.
    const splaySign = Math.cos(baseAngle) >= 0 ? 1 : -1;

    for (let i = 0; i < 2; i += 1) {
      const pose = this.poses[i];
      const q = options.startQuats[Math.min(i, count - 1)];
      pose.quaternion.x = q.x;
      pose.quaternion.y = q.y;
      pose.quaternion.z = q.z;
      pose.quaternion.w = q.w;
      pose.position.x = i < count ? this.baseXs[i] : 0;
      pose.position.y = this.restY;
      pose.position.z = 0;
    }

    for (let i = 0; i < count; i += 1) {
      const body = this.bodies[i];
      const pose = this.poses[i];
      const startQuat = options.startQuats[i];
      // A small yaw keeps the resting face down while varying the launch.
      // Rotating about X here would tilt the cube into the felt and make the
      // solver pop it upward on the first step, so keep the tweak around Y.
      const yaw = (this.random() - 0.5) * 0.2;
      const yawQuat = new CANNON.Quaternion(
        0,
        Math.sin(yaw / 2),
        0,
        Math.cos(yaw / 2),
      );
      const baseQuat = new CANNON.Quaternion(
        startQuat.x,
        startQuat.y,
        startQuat.z,
        startQuat.w,
      );
      const launchQuat = yawQuat.mult(baseQuat);
      launchQuat.normalize();

      body.position.set(this.baseXs[i], this.restY + 0.02, 0);
      body.previousPosition.copy(body.position);
      body.interpolatedPosition.copy(body.position);
      body.quaternion.copy(launchQuat);
      body.previousQuaternion.copy(launchQuat);
      body.interpolatedQuaternion.copy(launchQuat);
      body.force.setZero();
      body.torque.setZero();
      body.aabbNeedsUpdate = true;
      body.wakeUp();

      pose.position.x = body.position.x;
      pose.position.y = body.position.y;
      pose.position.z = body.position.z;
      pose.quaternion.x = body.quaternion.x;
      pose.quaternion.y = body.quaternion.y;
      pose.quaternion.z = body.quaternion.z;
      pose.quaternion.w = body.quaternion.w;

      const splay =
        count > 1 ? (i === 0 ? 1 : -1) * SPREAD_ANGLE * splaySign : 0;
      const angle =
        baseAngle + splay + (this.random() - 0.5) * DIRECTION_JITTER;
      const speed = launchSpeed * (0.94 + this.random() * 0.12);
      body.velocity.set(
        Math.sin(angle) * speed,
        launchLift * (0.92 + this.random() * 0.16),
        Math.cos(angle) * speed,
      );

      const signX = this.random() < 0.5 ? -1 : 1;
      const signY = this.random() < 0.5 ? -1 : 1;
      const signZ = this.random() < 0.5 ? -1 : 1;
      body.angularVelocity.set(
        signX * spinScale * (0.55 + this.random() * 0.55),
        signY * spinScale * (0.2 + this.random() * 0.5),
        signZ * spinScale * (0.55 + this.random() * 0.55),
      );
    }
  }

  /**
   * Supply the authoritative face for each active die. If the minimum tumble
   * time has already elapsed the guided landing starts immediately; otherwise
   * the dice keep tumbling physically until it has.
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
      if (this.elapsedMs >= MIN_TUMBLE_MS) this.beginSettleFromPoses(this.poses);
    } else if (this._phase === 'settling') {
      // A result changed mid-landing (for example Undo during the landing).
      this.beginSettleFromPoses(this.poses);
    }
  }

  /**
   * Start a guided landing from wherever the dice currently are (used for
   * idle changes such as Undo, New Game or switching between one/two dice).
   */
  settleFromCurrent(
    count: 1 | 2,
    baseXs: readonly [number, number],
    targetQuats: readonly [SimQuat, SimQuat],
  ): void {
    this._activeCount = count;
    this.baseXs = [baseXs[0], baseXs[1]];
    this.targets = [
      cloneQuat(targetQuats[0]),
      cloneQuat(targetQuats[1]),
    ].slice(0, count);
    this.targetsKnown = true;
    this.elapsedMs = MIN_TUMBLE_MS;
    this.accumulator = 0;
    this.beginSettleFromPoses(this.poses);
  }

  /** Advance the simulation by a frame delta and return nothing; drain impacts separately. */
  step(deltaSeconds: number): void {
    if (this._phase === 'idle') return;
    const rawDt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
    const elapsedDt = Math.min(rawDt, MAX_ELAPSED_DT);

    if (this._phase === 'settling') {
      this.stepSettling(elapsedDt);
      return;
    }

    // The roll clock follows real time while physics integration is capped per
    // frame, so a slow frame or background tab never stretches the tumble far
    // past the game's result timer.
    this.elapsedMs += elapsedDt * 1000;
    this.accumulator += Math.min(rawDt, MAX_FRAME_DT);
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < MAX_SUBSTEPS) {
      this.stepPhysics(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }
    if (steps === MAX_SUBSTEPS) this.accumulator = 0;

    if (this.targetsKnown) {
      if (this.elapsedMs >= MIN_TUMBLE_MS) {
        this.beginSettleFromPoses(this.poses);
      }
      return;
    }

    // The authoritative result has not arrived yet (for example high-latency
    // online play). Keep the dice lively with small low hops until it does.
    if (this.elapsedMs >= MIN_TUMBLE_MS && this.elapsedMs >= this.nextNudgeAt) {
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

  private setBodyActive(index: number, active: boolean): void {
    const body = this.bodies[index];
    if (active && !this.bodyInWorld[index]) {
      this.world.addBody(body);
      this.bodyInWorld[index] = true;
    } else if (!active && this.bodyInWorld[index]) {
      this.world.removeBody(body);
      this.bodyInWorld[index] = false;
    }
  }

  private stepPhysics(dt: number): void {
    this.stepImpacts.clear();
    this.world.step(dt);
    for (let i = 0; i < this._activeCount; i += 1) {
      const body = this.bodies[i];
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
    if (this.stepImpacts.size > 0) {
      for (const impact of this.stepImpacts.values()) {
        this.pendingImpacts.push(impact);
      }
      if (this.pendingImpacts.length > 12) {
        this.pendingImpacts = this.pendingImpacts.slice(-12);
      }
    }
    this.stepImpacts.clear();
  }

  private handleCollision(index: number, event: CollisionEvent): void {
    if (this._phase !== 'tumbling' || index >= this._activeCount) return;
    const contact = event?.contact;
    const other = event?.body;
    if (!contact || !other) return;

    let kind: SimImpact['kind'] | null = null;
    const otherKind = this.bodyKinds.get(other.id);
    if (otherKind) {
      kind = otherKind;
    } else {
      const otherDie = this.bodyDieIndex.get(other.id);
      if (otherDie !== undefined && otherDie !== index) {
        // Die-vs-die contact is dispatched on both bodies; report it once.
        if (otherDie < index) return;
        kind = 'die';
      }
    }
    if (!kind) return;

    const impactVelocity = Math.abs(contact.getImpactVelocityAlongNormal());
    if (impactVelocity < 0.75) return;
    const strength = clamp((impactVelocity - 0.55) / 3.6, 0.08, 1);
    const key = `${index}:${kind}`;
    const existing = this.stepImpacts.get(key);
    if (existing && existing.strength >= strength) return;

    const body = this.bodies[index];
    this.stepImpacts.set(key, {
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
      const body = this.bodies[i];
      // Only add energy when the die is near the felt; if it is already in the
      // air, physics is still providing motion on its own.
      if (body.position.y > this.restY + 0.24) continue;
      body.velocity.y = Math.max(body.velocity.y, 1.1 + this.random() * 0.25);
      body.velocity.x += (this.random() - 0.5) * 1.1;
      body.velocity.z += (this.random() - 0.5) * 1.1;
      body.angularVelocity.x += impulseSign() * (3.5 + this.random() * 3);
      body.angularVelocity.y += impulseSign() * (2 + this.random() * 2);
      body.angularVelocity.z += impulseSign() * (3.5 + this.random() * 3);
    }
  }

  private beginSettleFromPoses(startPoses: readonly SimPose[]): void {
    const from: SimPose[] = [];
    for (let i = 0; i < this._activeCount; i += 1) {
      const pose = startPoses[i];
      from.push({
        position: { x: pose.position.x, y: pose.position.y, z: pose.position.z },
        quaternion: cloneQuat(pose.quaternion),
      });
    }
    this.settleFrom = from as [SimPose, SimPose];
    this.settleTargets = [
      cloneQuat(this.targets[0]),
      cloneQuat(this.targets[this.targets.length > 1 ? 1 : 0]),
    ];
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
      const from = this.settleFrom?.[i];
      const target = this.settleTargets?.[i];
      if (!from || !target) continue;
      const pose = this.poses[i];
      const targetX = this.baseXs[i];
      pose.position.x = from.position.x + (targetX - from.position.x) * eased;
      pose.position.z = from.position.z * (1 - eased);
      slerpQuat(from.quaternion, target, eased, pose.quaternion);
      // A rotating cube's corners reach further down than its faces, so ride
      // the guided landing over the felt instead of letting corners clip it.
      const halfHeight = this.layout.dieHalf * verticalExtentFactor(pose.quaternion);
      pose.position.y = Math.max(
        from.position.y + (this.restY - from.position.y) * eased + hop,
        this.layout.floorY + halfHeight,
      );
    }

    if (t >= 1) {
      for (let i = 0; i < this._activeCount; i += 1) {
        const target = this.settleTargets?.[i];
        if (!target) continue;
        const pose = this.poses[i];
        pose.position.x = this.baseXs[i];
        pose.position.y = this.restY;
        pose.position.z = 0;
        pose.quaternion.x = target.x;
        pose.quaternion.y = target.y;
        pose.quaternion.z = target.z;
        pose.quaternion.w = target.w;
      }
      this._phase = 'idle';
      this.settleFrom = null;
      this.settleTargets = null;
    }
  }
}

interface CollisionEvent {
  body?: CANNON.Body | null;
  contact?: CANNON.ContactEquation | null;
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
  // Shortest arc.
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
