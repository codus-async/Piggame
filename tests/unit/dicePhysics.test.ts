import { describe, expect, it } from 'vitest';
import {
  DiceRollSim,
  MIN_TUMBLE_MS,
  SETTLE_MS,
  type SimQuat,
} from '../../src/three/dicePhysics';

const IDENTITY: SimQuat = { x: 0, y: 0, z: 0, w: 1 };
const QUARTER_TURN: SimQuat = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
const FLOOR_Y = -0.55;
const DIE_HALF = 0.49;
const REST_Y = FLOOR_Y + DIE_HALF;
const BASE_XS = [-0.61, 0.61] as const;
const STEP = 1 / 60;

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function verticalExtentFactor(q: SimQuat): number {
  const { x, y, z, w } = q;
  const xy = 2 * (x * y + w * z);
  const yy = 1 - 2 * (x * x + z * z);
  const zy = 2 * (y * z - w * x);
  return Math.abs(xy) + Math.abs(yy) + Math.abs(zy);
}

function advanceUntilIdle(sim: DiceRollSim, limitMs = 2500): number {
  let elapsed = 0;
  while (sim.phase !== 'idle' && elapsed < limitMs) {
    sim.step(STEP);
    elapsed += STEP * 1000;
  }
  return elapsed;
}

function expectQuat(actual: SimQuat, expected: SimQuat): void {
  expect(actual.x).toBeCloseTo(expected.x, 5);
  expect(actual.y).toBeCloseTo(expected.y, 5);
  expect(actual.z).toBeCloseTo(expected.z, 5);
  expect(actual.w).toBeCloseTo(expected.w, 5);
}

describe('cannon-es dice roll simulation', () => {
  it('tumbles for the minimum time, then lands on the authored faces and slots', () => {
    const sim = new DiceRollSim({ random: seededRandom(7) });
    const targets = [IDENTITY, QUARTER_TURN];
    sim.snapToRest(2, BASE_XS, [IDENTITY, IDENTITY]);
    sim.launch({
      count: 2,
      baseXs: BASE_XS,
      startQuats: [IDENTITY, IDENTITY],
      strength: 0.9,
      direction: { x: 0, y: -1 },
    });
    // An instant server/local result still waits for the minimum tumble.
    sim.setTargets(targets);

    let elapsed = 0;
    while (sim.phase !== 'idle' && elapsed < 2000) {
      sim.step(STEP);
      elapsed += STEP * 1000;
      if (elapsed < MIN_TUMBLE_MS - 40) {
        expect(sim.phase).toBe('tumbling');
      }
    }

    expect(sim.phase).toBe('idle');
    expect(sim.rollingElapsedMs).toBeGreaterThanOrEqual(MIN_TUMBLE_MS - 1);
    expect(elapsed).toBeGreaterThanOrEqual(MIN_TUMBLE_MS + SETTLE_MS - 30);
    expect(elapsed).toBeLessThanOrEqual(MIN_TUMBLE_MS + SETTLE_MS + 60);

    for (let i = 0; i < 2; i += 1) {
      expect(sim.poses[i].position.x).toBeCloseTo(BASE_XS[i], 5);
      expect(sim.poses[i].position.y).toBeCloseTo(REST_Y, 5);
      expect(sim.poses[i].position.z).toBeCloseTo(0, 5);
      expectQuat(sim.poses[i].quaternion, targets[i]);
    }
  });

  it('guides corners over the felt during landing instead of clipping through it', () => {
    const sim = new DiceRollSim({ random: seededRandom(3) });
    sim.snapToRest(2, BASE_XS, [IDENTITY, IDENTITY]);
    sim.launch({
      count: 2,
      baseXs: BASE_XS,
      startQuats: [IDENTITY, IDENTITY],
      strength: 1.15,
      direction: { x: 0.3, y: -1 },
    });
    sim.setTargets([QUARTER_TURN, IDENTITY]);

    let settledFrames = 0;
    let raisedOnCorner = false;
    let elapsed = 0;
    while (sim.phase !== 'idle' && elapsed < 2000) {
      const wasSettling = sim.phase === 'settling';
      sim.step(STEP);
      elapsed += STEP * 1000;
      // The frame that switches into settling still shows the last raw physics
      // pose; the scene clamps that visually. Subsequent frames are guided.
      if (sim.phase === 'settling' && !wasSettling) continue;
      if (sim.phase === 'settling') settledFrames += 1;
      if (sim.phase !== 'settling') continue;
      for (let i = 0; i < 2; i += 1) {
        const pose = sim.poses[i];
        const minY = FLOOR_Y + DIE_HALF * verticalExtentFactor(pose.quaternion);
        expect(pose.position.y).toBeGreaterThanOrEqual(minY - 0.001);
        if (pose.position.y > REST_Y + 0.01) raisedOnCorner = true;
      }
    }
    expect(settledFrames).toBeGreaterThan(0);
    expect(sim.phase).toBe('idle');
    expect(raisedOnCorner).toBe(true);
  });

  it('uses the flick direction and strength for the launch velocity', () => {
    const launch = (
      direction: { x: number; y: number },
      strength: number,
      steps: number,
    ): DiceRollSim => {
      const sim = new DiceRollSim({ random: () => 0.5 });
      sim.snapToRest(1, [0, 0], [IDENTITY, IDENTITY]);
      sim.launch({
        count: 1,
        baseXs: [0, 0],
        startQuats: [IDENTITY, IDENTITY],
        strength,
        direction,
      });
      for (let i = 0; i < steps; i += 1) {
        sim.step(i === 0 ? 1 / 120 : STEP);
      }
      return sim;
    };

    const up = launch({ x: 0, y: -1 }, 0.9, 3).poses[0].position;
    const right = launch({ x: 1, y: 0 }, 0.9, 3).poses[0].position;
    const gentle = launch({ x: 1, y: 0 }, 0.75, 1).poses[0].position;
    const hard = launch({ x: 1, y: 0 }, 1.55, 1).poses[0].position;

    expect(up.z).toBeLessThan(-0.1);
    expect(Math.abs(up.z)).toBeGreaterThan(Math.abs(up.x) * 4);
    expect(right.x).toBeGreaterThan(0.1);
    expect(Math.abs(right.x)).toBeGreaterThan(Math.abs(right.z) * 4);
    expect(hard.x).toBeGreaterThan(gentle.x + 0.004);
  });

  it('lets two dice collide and bounce off the tray walls', () => {
    const sim = new DiceRollSim({ random: seededRandom(2) });
    sim.snapToRest(2, BASE_XS, [IDENTITY, IDENTITY]);
    sim.launch({
      count: 2,
      baseXs: BASE_XS,
      startQuats: [IDENTITY, IDENTITY],
      strength: 0.9,
      direction: { x: 0, y: -1 },
    });

    const kinds = { floor: 0, wall: 0, die: 0 };
    let elapsed = 0;
    while (elapsed < MIN_TUMBLE_MS && sim.phase === 'tumbling') {
      sim.step(STEP);
      elapsed += STEP * 1000;
      for (const impact of sim.drainImpacts()) kinds[impact.kind] += 1;
    }

    expect(kinds.floor).toBeGreaterThan(0);
    expect(kinds.wall).toBeGreaterThan(0);
    expect(kinds.die).toBeGreaterThan(0);
  });

  it('keeps late-arriving dice lively and then lands once the result arrives', () => {
    const sim = new DiceRollSim({ random: seededRandom(11) });
    sim.snapToRest(2, BASE_XS, [IDENTITY, IDENTITY]);
    sim.launch({
      count: 2,
      baseXs: BASE_XS,
      startQuats: [IDENTITY, IDENTITY],
      strength: 1.0,
      direction: { x: 0, y: 0.4 },
    });

    for (let i = 0; i < 66; i += 1) sim.step(STEP); // ~1.1s without a result
    expect(sim.phase).toBe('tumbling');
    expect(sim.rollingElapsedMs).toBeGreaterThan(1000);

    sim.setTargets([QUARTER_TURN, IDENTITY]);
    expect(sim.phase).toBe('settling');
    const remaining = advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expect(remaining).toBeGreaterThanOrEqual(SETTLE_MS - 30);
    expect(remaining).toBeLessThanOrEqual(SETTLE_MS + 50);
    expectQuat(sim.poses[0].quaternion, QUARTER_TURN);
    expectQuat(sim.poses[1].quaternion, IDENTITY);
    expect(sim.poses[0].position.x).toBeCloseTo(BASE_XS[0], 5);
    expect(sim.poses[1].position.x).toBeCloseTo(BASE_XS[1], 5);
  });

  it('restarts the landing on a mid-settle retarget and handles one/two dice changes', () => {
    const sim = new DiceRollSim({ random: seededRandom(5) });
    sim.snapToRest(1, [0, 0], [IDENTITY, IDENTITY]);
    sim.launch({
      count: 1,
      baseXs: [0, 0],
      startQuats: [IDENTITY, IDENTITY],
      strength: 0.85,
      direction: { x: 1, y: 0.2 },
    });
    sim.setTargets([QUARTER_TURN]);
    for (let i = 0; i < 27; i += 1) sim.step(STEP); // mid-landing
    expect(sim.phase).toBe('settling');

    sim.setTargets([IDENTITY]);
    expect(sim.phase).toBe('settling');
    advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expectQuat(sim.poses[0].quaternion, IDENTITY);
    expect(sim.poses[0].position.y).toBeCloseTo(REST_Y, 5);

    // Switching from one die to two while idle eases the second die into place.
    sim.settleFromCurrent(2, BASE_XS, [QUARTER_TURN, IDENTITY]);
    expect(sim.phase).toBe('settling');
    advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expect(sim.poses[0].position.x).toBeCloseTo(BASE_XS[0], 5);
    expect(sim.poses[1].position.x).toBeCloseTo(BASE_XS[1], 5);
    expectQuat(sim.poses[0].quaternion, QUARTER_TURN);
    expectQuat(sim.poses[1].quaternion, IDENTITY);
  });

  it('keeps the roll clock on wall time across a stalled frame', () => {
    const sim = new DiceRollSim({ random: seededRandom(9) });
    sim.snapToRest(1, [0, 0], [IDENTITY, IDENTITY]);
    sim.launch({
      count: 1,
      baseXs: [0, 0],
      startQuats: [IDENTITY, IDENTITY],
      strength: 0.9,
      direction: { x: 0, y: 0 },
    });
    // A result can already be attached (fast server reply) before any frame.
    sim.setTargets([QUARTER_TURN]);
    sim.step(0.02);
    expect(sim.phase).toBe('tumbling');
    expect(sim.rollingElapsedMs).toBeCloseTo(20, 3);

    // A slow frame / background hiccup must not stretch the tumble far past
    // the game's result timer.
    sim.step(0.2);
    expect(sim.rollingElapsedMs).toBeCloseTo(220, 3);
    expect(sim.phase).toBe('tumbling');
    sim.step(0.25);
    expect(sim.rollingElapsedMs).toBeGreaterThanOrEqual(MIN_TUMBLE_MS);
    expect(sim.phase).toBe('settling');
    const remaining = advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expect(remaining).toBeLessThanOrEqual(SETTLE_MS + 20);
    expectQuat(sim.poses[0].quaternion, QUARTER_TURN);
  });

  it('re-launches cleanly while the previous roll is still landing', () => {
    const sim = new DiceRollSim({ random: seededRandom(13) });
    sim.snapToRest(1, [0, 0], [IDENTITY, IDENTITY]);
    sim.launch({
      count: 1,
      baseXs: [0, 0],
      startQuats: [IDENTITY, IDENTITY],
      strength: 0.9,
      direction: { x: 0, y: -1 },
    });
    sim.setTargets([QUARTER_TURN]);
    for (let i = 0; i < 27; i += 1) sim.step(STEP);
    expect(sim.phase).toBe('settling');

    sim.launch({
      count: 1,
      baseXs: [0, 0],
      startQuats: [QUARTER_TURN, QUARTER_TURN],
      strength: 1.2,
      direction: { x: 1, y: 0 },
    });
    expect(sim.isTumbling).toBe(true);
    expect(sim.rollingElapsedMs).toBe(0);
    sim.step(STEP);
    for (let i = 0; i < 40; i += 1) sim.step(STEP);

    // The old target did not leak into the new throw.
    expect(sim.phase).toBe('tumbling');
    sim.setTargets([IDENTITY]);
    expect(sim.phase).toBe('settling');
    advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expectQuat(sim.poses[0].quaternion, IDENTITY);
    expect(sim.poses[0].position.x).toBeCloseTo(0, 5);
  });
});
