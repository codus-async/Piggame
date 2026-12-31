import { describe, expect, it } from 'vitest';
import {
  DiceRollSim,
  frontFaceValue,
  type SimQuat,
} from '../../src/three/dicePhysics';

const IDENTITY: SimQuat = { x: 0, y: 0, z: 0, w: 1 };
const FLOOR_Y = -0.55;
const DIE_HALF = 0.49;
const REST_Y = FLOOR_Y + DIE_HALF;
const BASE_XS = [-0.61, 0.61] as const;
const STEP = 1 / 60;

/** Canonical orientation showing `value` toward the camera, as in the scene. */
function quatForFace(value: number): SimQuat {
  const s = Math.SQRT1_2;
  switch (value) {
    case 1:
      return { x: 0, y: 0, z: 0, w: 1 };
    case 6:
      return { x: 0, y: 1, z: 0, w: 0 };
    case 2:
      return { x: 0, y: -s, z: 0, w: s };
    case 5:
      return { x: 0, y: s, z: 0, w: s };
    case 3:
      return { x: s, y: 0, z: 0, w: s };
    default:
      return { x: -s, y: 0, z: 0, w: s };
  }
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function advanceUntilIdle(sim: DiceRollSim, limitMs = 4000): number {
  let elapsed = 0;
  while (sim.phase !== 'idle' && elapsed < limitMs) {
    sim.step(STEP);
    elapsed += STEP * 1000;
  }
  return elapsed;
}

function launchWithTargets(
  seed: number,
  values: number[],
  direction = { x: 0, y: -1 },
): DiceRollSim {
  const count = (values.length > 1 ? 2 : 1) as 1 | 2;
  const sim = new DiceRollSim({ random: seededRandom(seed) });
  sim.snapToRest(count, BASE_XS, [IDENTITY, IDENTITY]);
  sim.launch({
    count,
    baseXs: BASE_XS,
    startQuats: [IDENTITY, IDENTITY],
    strength: 0.9,
    direction,
    targetQuats: values.map(quatForFace),
  });
  return sim;
}

describe('pre-simulated dice roll', () => {
  it('maps canonical orientations to their front faces', () => {
    for (let value = 1; value <= 6; value += 1) {
      expect(frontFaceValue(quatForFace(value))).toBe(value);
    }
  });

  it('settles naturally on the target faces over a realistic duration', () => {
    const sim = launchWithTargets(7, [3, 6]);
    expect(sim.phase).toBe('replaying');

    const elapsed = advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    // A real throw, not the old 620ms tumble-plus-glide.
    expect(elapsed).toBeGreaterThanOrEqual(800);
    expect(elapsed).toBeLessThanOrEqual(1900);

    expect(frontFaceValue(sim.poses[0].quaternion)).toBe(3);
    expect(frontFaceValue(sim.poses[1].quaternion)).toBe(6);
    for (let i = 0; i < 2; i += 1) {
      expect(sim.poses[i].position.y).toBeCloseTo(REST_Y, 1);
      expect(Math.abs(sim.poses[i].position.x)).toBeLessThanOrEqual(1.21);
      expect(Math.abs(sim.poses[i].position.z)).toBeLessThanOrEqual(0.86);
    }
  });

  it('lands the requested faces across seeds and combinations', () => {
    const combos: number[][] = [
      [1], [6], [4],
      [1, 1], [6, 6], [2, 5], [3, 4], [1, 6], [5, 2],
    ];
    let seed = 100;
    for (const values of combos) {
      for (let trial = 0; trial < 3; trial += 1) {
        seed += 17;
        const sim = launchWithTargets(seed, values, {
          x: (trial - 1) * 0.6,
          y: trial === 1 ? 0.4 : -1,
        });
        advanceUntilIdle(sim);
        expect(sim.phase).toBe('idle');
        values.forEach((value, i) => {
          expect(frontFaceValue(sim.poses[i].quaternion)).toBe(value);
        });
      }
    }
  });

  it('throws from where the dice rest instead of snapping back to slots', () => {
    const sim = launchWithTargets(21, [2, 4]);
    advanceUntilIdle(sim);
    const restPositions = sim.poses.map(pose => ({ ...pose.position }));
    const restQuats = sim.poses.map(pose => ({ ...pose.quaternion }));

    sim.launch({
      count: 2,
      baseXs: BASE_XS,
      startQuats: [restQuats[0], restQuats[1]],
      strength: 0.9,
      direction: { x: 0.4, y: -1 },
      targetQuats: [quatForFace(5), quatForFace(1)],
    });
    // First replay frame is exactly where the dice came to rest.
    expect(sim.poses[0].position.x).toBeCloseTo(restPositions[0].x, 5);
    expect(sim.poses[0].position.z).toBeCloseTo(restPositions[0].z, 5);
    expect(sim.poses[1].position.x).toBeCloseTo(restPositions[1].x, 5);

    advanceUntilIdle(sim);
    expect(frontFaceValue(sim.poses[0].quaternion)).toBe(5);
    expect(frontFaceValue(sim.poses[1].quaternion)).toBe(1);
  });

  it('produces floor, wall and die impacts during the replay', () => {
    const kinds = { floor: 0, wall: 0, die: 0 };
    // Impacts depend on the searched trajectory; aggregate a few seeds.
    for (const seed of [2, 3, 5, 8, 13]) {
      const sim = launchWithTargets(seed, [4, 2]);
      let elapsed = 0;
      while (sim.phase !== 'idle' && elapsed < 4000) {
        sim.step(STEP);
        elapsed += STEP * 1000;
        for (const impact of sim.drainImpacts()) kinds[impact.kind] += 1;
      }
    }
    expect(kinds.floor).toBeGreaterThan(0);
    expect(kinds.wall).toBeGreaterThan(0);
    expect(kinds.die).toBeGreaterThan(0);
  });

  it('tumbles live while the result is unknown, then lands on it', () => {
    const sim = new DiceRollSim({ random: seededRandom(11) });
    sim.snapToRest(2, BASE_XS, [IDENTITY, IDENTITY]);
    sim.launch({
      count: 2,
      baseXs: BASE_XS,
      startQuats: [IDENTITY, IDENTITY],
      strength: 1.0,
      direction: { x: 0, y: 0.4 },
    });
    expect(sim.phase).toBe('tumbling');

    for (let i = 0; i < 36; i += 1) sim.step(STEP); // ~600ms awaiting server
    expect(sim.phase).toBe('tumbling');

    sim.setTargets([quatForFace(6), quatForFace(3)]);
    expect(sim.phase).toBe('replaying');
    advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expect(frontFaceValue(sim.poses[0].quaternion)).toBe(6);
    expect(frontFaceValue(sim.poses[1].quaternion)).toBe(3);
  });

  it('keeps late-arriving dice lively instead of freezing', () => {
    const sim = new DiceRollSim({ random: seededRandom(31) });
    sim.snapToRest(1, [0, 0], [IDENTITY, IDENTITY]);
    sim.launch({
      count: 1,
      baseXs: [0, 0],
      startQuats: [IDENTITY, IDENTITY],
      strength: 0.9,
      direction: { x: 0, y: -1 },
    });
    for (let i = 0; i < 150; i += 1) sim.step(STEP); // 2.5s, no result yet
    expect(sim.phase).toBe('tumbling');
    expect(sim.rollingElapsedMs).toBeGreaterThan(2000);

    sim.setTargets([quatForFace(2)]);
    advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expect(frontFaceValue(sim.poses[0].quaternion)).toBe(2);
  });

  it('glides into place for idle changes and mid-roll retargets', () => {
    const sim = launchWithTargets(5, [3]);
    for (let i = 0; i < 20; i += 1) sim.step(STEP);
    expect(sim.phase).toBe('replaying');

    // Undo-style retarget mid-roll falls back to the guided glide.
    sim.setTargets([quatForFace(4)]);
    expect(sim.phase).toBe('settling');
    advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expect(frontFaceValue(sim.poses[0].quaternion)).toBe(4);
    expect(sim.poses[0].position.x).toBeCloseTo(BASE_XS[0], 5);

    // Switching from one die to two while idle eases both into slots.
    sim.settleFromCurrent(2, BASE_XS, [quatForFace(2), quatForFace(5)]);
    advanceUntilIdle(sim);
    expect(sim.phase).toBe('idle');
    expect(frontFaceValue(sim.poses[0].quaternion)).toBe(2);
    expect(frontFaceValue(sim.poses[1].quaternion)).toBe(5);
    expect(sim.poses[1].position.x).toBeCloseTo(BASE_XS[1], 5);
  });

  it('re-launches cleanly while the previous roll is still replaying', () => {
    const sim = launchWithTargets(13, [6]);
    for (let i = 0; i < 20; i += 1) sim.step(STEP);
    expect(sim.phase).toBe('replaying');

    sim.launch({
      count: 1,
      baseXs: [0, 0],
      startQuats: [{ ...sim.poses[0].quaternion }, IDENTITY],
      strength: 1.2,
      direction: { x: 1, y: 0 },
      targetQuats: [quatForFace(1)],
    });
    expect(sim.phase).toBe('replaying');
    expect(sim.rollingElapsedMs).toBe(0);
    advanceUntilIdle(sim);
    expect(frontFaceValue(sim.poses[0].quaternion)).toBe(1);
  });
});
