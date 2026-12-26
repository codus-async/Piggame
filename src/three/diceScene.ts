import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export interface DiceSceneDie {
  value: number | null;
  bust: boolean;
  dim: boolean;
}

export interface DiceSceneHandle {
  update(dice: DiceSceneDie[], rolling: boolean): void;
  dispose(): void;
}

/** Pip positions in face-local percentage coordinates (0-100), matching Die.tsx. */
const PIP_LAYOUTS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
};

interface FaceBasis {
  normal: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
}

/**
 * Standard opposite faces sum to 7. For each face, `u` points right and `v`
 * points up when viewing that face from outside the die.
 */
const FACE_BASES: Record<number, FaceBasis> = {
  1: {
    normal: new THREE.Vector3(0, 0, 1),
    u: new THREE.Vector3(1, 0, 0),
    v: new THREE.Vector3(0, 1, 0),
  },
  6: {
    normal: new THREE.Vector3(0, 0, -1),
    u: new THREE.Vector3(-1, 0, 0),
    v: new THREE.Vector3(0, 1, 0),
  },
  2: {
    normal: new THREE.Vector3(1, 0, 0),
    u: new THREE.Vector3(0, 0, -1),
    v: new THREE.Vector3(0, 1, 0),
  },
  5: {
    normal: new THREE.Vector3(-1, 0, 0),
    u: new THREE.Vector3(0, 0, 1),
    v: new THREE.Vector3(0, 1, 0),
  },
  3: {
    normal: new THREE.Vector3(0, 1, 0),
    u: new THREE.Vector3(1, 0, 0),
    v: new THREE.Vector3(0, 0, -1),
  },
  4: {
    normal: new THREE.Vector3(0, -1, 0),
    u: new THREE.Vector3(1, 0, 0),
    v: new THREE.Vector3(0, 0, 1),
  },
};

/** Rotation that turns each numbered face toward +Z (the camera). */
const FACE_TO_QUATERNION: Record<number, THREE.Quaternion> = {
  1: new THREE.Quaternion(),
  6: new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI,
  ),
  2: new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    -Math.PI / 2,
  ),
  5: new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI / 2,
  ),
  3: new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    Math.PI / 2,
  ),
  4: new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2,
  ),
};

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const TRAY_WIDTH = 2.9;
const TRAY_DEPTH = 1.35;
const DIE_SEPARATION = 0.72;
const SETTLE_MS = 240;

interface ThemeColors {
  dieBg: THREE.Color;
  diePip: THREE.Color;
  diePipOne: THREE.Color;
  bustBg: THREE.Color;
  traySurface: THREE.Color;
  trayRim: THREE.Color;
}

interface DieRuntime {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  pipMat: THREE.MeshStandardMaterial;
  oneMat: THREE.MeshStandardMaterial;
  mode: 'idle' | 'tumble' | 'settle';
  initialised: boolean;
  targetValue: number;
  targetQuat: THREE.Quaternion;
  settleFrom: THREE.Quaternion;
  settleFromY: number;
  settleFromX: number;
  settleStart: number;
  tumbleStart: number;
  angularX: number;
  angularY: number;
  angularZ: number;
  bounceFreq: number;
  driftPhase: number;
  baseX: number;
}

function readColor(
  styles: CSSStyleDeclaration,
  name: string,
  fallback: string,
): THREE.Color {
  const raw = styles.getPropertyValue(name).trim();
  try {
    return new THREE.Color(raw || fallback);
  } catch {
    return new THREE.Color(fallback);
  }
}

function readTheme(): ThemeColors {
  const styles = getComputedStyle(document.documentElement);
  const accent = readColor(styles, '--pig-accent', '#e11d48');
  return {
    dieBg: readColor(styles, '--pig-die-bg', '#ffffff'),
    diePip: readColor(styles, '--pig-die-pip', '#18181b'),
    diePipOne: readColor(styles, '--pig-die-pip-one', '#e11d48'),
    bustBg: readColor(styles, '--pig-die-bust-bg', '#fff1f2'),
    // A soft accent tint makes the tray readable against both the board
    // background and the mobile center strip.
    traySurface: readColor(styles, '--pig-surface', '#fafafa').lerp(
      accent,
      0.1,
    ),
    trayRim: readColor(styles, '--pig-border-strong', '#d4d4d8').lerp(
      accent,
      0.35,
    ),
  };
}

function roundedRectShape(
  width: number,
  height: number,
  radius: number,
): THREE.Shape {
  const shape = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + r);
  shape.lineTo(x + width, y + height - r);
  shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  shape.lineTo(x + r, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

export function createDiceScene(
  canvas: HTMLCanvasElement,
): DiceSceneHandle | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
  } catch {
    return null;
  }

  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 2.3, 0.1, 30);
  camera.position.set(0, 1.72, 3.3);
  camera.lookAt(0, -0.04, 0);

  // Cheap, shadowless lighting: looks good on dice and keeps mobile GPUs cool.
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8b8b95, 1.5);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 2.35);
  key.position.set(2.6, 4.6, 4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.7);
  fill.position.set(-3, 1.4, 2.4);
  scene.add(fill);

  let theme = readTheme();

  // Tray: a thin rounded rim with a lighter inset plate, both unlit so the
  // surface always matches the current theme exactly.
  const trayGroup = new THREE.Group();
  const rimGeo = new THREE.ShapeGeometry(
    roundedRectShape(TRAY_WIDTH, TRAY_DEPTH, 0.22),
    8,
  );
  rimGeo.rotateX(-Math.PI / 2);
  const rimMat = new THREE.MeshBasicMaterial({
    color: theme.trayRim,
    toneMapped: false,
  });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.position.y = -0.56;
  trayGroup.add(rim);

  const plateGeo = new THREE.ShapeGeometry(
    roundedRectShape(TRAY_WIDTH - 0.06, TRAY_DEPTH - 0.06, 0.19),
    8,
  );
  plateGeo.rotateX(-Math.PI / 2);
  const plateMat = new THREE.MeshBasicMaterial({
    color: theme.traySurface,
    toneMapped: false,
  });
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.y = -0.548;
  trayGroup.add(plate);
  scene.add(trayGroup);

  // Shared geometries/materials: two low-poly rounded dice with geometric pips.
  const dieGeo = new RoundedBoxGeometry(0.98, 0.98, 0.98, 3, 0.13);
  const pipGeo = new THREE.CircleGeometry(0.078, 12);
  const onePipGeo = new THREE.CircleGeometry(0.1, 14);

  const spinPresets: Array<[number, number, number]> = [
    [11.5, 8.2, 5.7],
    [-9.6, 12.4, 7.2],
  ];
  const bouncePresets = [11.5, 13.2];

  const diceRts: DieRuntime[] = [];
  for (let index = 0; index < 2; index += 1) {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: theme.dieBg,
      roughness: 0.46,
      metalness: 0.02,
    });
    const pipMat = new THREE.MeshStandardMaterial({
      color: theme.diePip,
      roughness: 0.58,
      metalness: 0,
    });
    const oneMat = new THREE.MeshStandardMaterial({
      color: theme.diePipOne,
      roughness: 0.58,
      metalness: 0,
    });
    group.add(new THREE.Mesh(dieGeo, bodyMat));

    for (let value = 1; value <= 6; value += 1) {
      const basis = FACE_BASES[value];
      const faceQuat = new THREE.Quaternion().setFromUnitVectors(
        Z_AXIS,
        basis.normal,
      );
      const layout = PIP_LAYOUTS[value];
      for (let p = 0; p < layout.length; p += 1) {
        const [cx, cy] = layout[p];
        const isOne = value === 1;
        const pip = new THREE.Mesh(
          isOne ? onePipGeo : pipGeo,
          isOne ? oneMat : pipMat,
        );
        pip.position
          .copy(basis.normal)
          .multiplyScalar(0.497)
          .addScaledVector(basis.u, (cx - 50) / 100)
          .addScaledVector(basis.v, -(cy - 50) / 100);
        pip.quaternion.copy(faceQuat);
        group.add(pip);
      }
    }

    group.visible = false;
    scene.add(group);

    diceRts.push({
      group,
      bodyMat,
      pipMat,
      oneMat,
      mode: 'idle',
      initialised: false,
      targetValue: 5,
      targetQuat: FACE_TO_QUATERNION[5].clone(),
      settleFrom: new THREE.Quaternion(),
      settleFromY: 0,
      settleFromX: 0,
      settleStart: 0,
      tumbleStart: 0,
      angularX: spinPresets[index][0],
      angularY: spinPresets[index][1],
      angularZ: spinPresets[index][2],
      bounceFreq: bouncePresets[index],
      driftPhase: index * 1.7,
      baseX: 0,
    });
  }

  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();

  let lastDice: DiceSceneDie[] = [];
  let lastRolling = false;
  let running = false;
  let disposed = false;
  let rafId = 0;
  let lastFrameTime = 0;
  let resizeObserver: ResizeObserver | null = null;

  function applyDieColors(
    rt: DieRuntime,
    view: DiceSceneDie,
    rolling: boolean,
  ): void {
    const placeholder = !rolling && view.value === null;
    const muted = view.dim || placeholder;
    const body = (view.bust ? theme.bustBg : theme.dieBg).clone();
    const pip = (view.bust ? theme.diePipOne : theme.diePip).clone();
    const one = theme.diePipOne.clone();
    if (muted) {
      const amount = view.dim ? 0.45 : 0.3;
      body.lerp(theme.traySurface, amount);
      pip.lerp(theme.traySurface, amount);
      one.lerp(theme.traySurface, amount);
    }
    rt.bodyMat.color.copy(body);
    rt.pipMat.color.copy(pip);
    rt.oneMat.color.copy(one);
  }

  function applyAllColors(): void {
    for (let i = 0; i < diceRts.length; i += 1) {
      const view = lastDice[i];
      if (view) applyDieColors(diceRts[i], view, lastRolling);
    }
  }

  function renderStatic(): void {
    if (disposed || running) return;
    renderer.render(scene, camera);
  }

  function resize(): void {
    if (disposed) return;
    const parent = canvas.parentElement ?? canvas;
    const width = Math.max(1, parent.clientWidth);
    const height = Math.max(1, parent.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderStatic();
  }

  function loop(now: number): void {
    if (!running || disposed) return;
    const dt = lastFrameTime ? Math.min(0.05, (now - lastFrameTime) / 1000) : 0;
    lastFrameTime = now;
    let active = false;

    for (let i = 0; i < diceRts.length; i += 1) {
      const rt = diceRts[i];
      if (!rt.group.visible) continue;

      if (rt.mode === 'tumble') {
        active = true;
        if (dt > 0) {
          tmpEuler.set(
            rt.angularX * dt,
            rt.angularY * dt,
            rt.angularZ * dt,
          );
          tmpQuat.setFromEuler(tmpEuler);
          rt.group.quaternion.multiply(tmpQuat).normalize();
        }
        const elapsed = (now - rt.tumbleStart) / 1000;
        rt.group.position.y = Math.abs(Math.sin(elapsed * rt.bounceFreq)) * 0.24;
        rt.group.position.x =
          rt.baseX + Math.sin(elapsed * 2.4 + rt.driftPhase) * 0.045;
      } else if (rt.mode === 'settle') {
        active = true;
        const t = Math.min(1, (now - rt.settleStart) / SETTLE_MS);
        const eased = 1 - Math.pow(1 - t, 3);
        rt.group.quaternion.slerpQuaternions(
          rt.settleFrom,
          rt.targetQuat,
          eased,
        );
        rt.group.position.y = Math.sin(Math.PI * eased) * 0.2;
        rt.group.position.x =
          rt.settleFromX + (rt.baseX - rt.settleFromX) * eased;
        if (t >= 1) {
          rt.group.quaternion.copy(rt.targetQuat);
          rt.group.position.set(rt.baseX, 0, 0);
          rt.mode = 'idle';
        }
      }
    }

    renderer.render(scene, camera);
    if (active) {
      rafId = requestAnimationFrame(loop);
    } else {
      running = false;
      lastFrameTime = 0;
    }
  }

  function startLoop(): void {
    if (running || disposed) return;
    running = true;
    lastFrameTime = 0;
    rafId = requestAnimationFrame(loop);
  }

  function update(dice: DiceSceneDie[], rolling: boolean): void {
    if (disposed) return;
    lastDice = dice;
    lastRolling = rolling;
    const now = performance.now();
    const count = Math.min(2, dice.length);
    let needsAnimation = false;

    for (let i = 0; i < diceRts.length; i += 1) {
      const rt = diceRts[i];
      const view = dice[i];
      if (!view || i >= count) {
        rt.group.visible = false;
        if (rt.mode !== 'idle') rt.mode = 'idle';
        continue;
      }
      rt.group.visible = true;
      rt.baseX = count > 1 ? (i === 0 ? -DIE_SEPARATION : DIE_SEPARATION) : 0;

      applyDieColors(rt, view, rolling);

      if (rolling) {
        if (!rt.initialised) {
          rt.initialised = true;
          rt.group.position.set(rt.baseX, 0, 0);
        }
        if (rt.mode !== 'tumble') {
          rt.mode = 'tumble';
          rt.tumbleStart = now;
        }
        needsAnimation = true;
        continue;
      }

      const raw = view.value;
      const value =
        typeof raw === 'number' && raw >= 1 && raw <= 6
          ? Math.trunc(raw)
          : 5;
      const target = FACE_TO_QUATERNION[value];

      if (!rt.initialised) {
        rt.initialised = true;
        rt.group.quaternion.copy(target);
        rt.group.position.set(rt.baseX, 0, 0);
        rt.targetValue = value;
        rt.targetQuat.copy(target);
        rt.mode = 'idle';
      } else if (
        rt.mode === 'tumble' ||
        rt.targetValue !== value ||
        (rt.mode === 'idle' &&
          (Math.abs(rt.group.position.x - rt.baseX) > 0.001 ||
            Math.abs(rt.group.position.y) > 0.001 ||
            !rt.group.quaternion.equals(rt.targetQuat)))
      ) {
        rt.targetValue = value;
        rt.targetQuat.copy(target);
        rt.settleFrom.copy(rt.group.quaternion);
        rt.settleFromX = rt.group.position.x;
        rt.settleFromY = rt.group.position.y;
        rt.settleStart = now;
        rt.mode = 'settle';
        needsAnimation = true;
      }
    }

    if (needsAnimation) {
      startLoop();
    } else {
      renderStatic();
    }
  }

  const themeObserver = new MutationObserver(() => {
    theme = readTheme();
    rimMat.color.copy(theme.trayRim);
    plateMat.color.copy(theme.traySurface);
    applyAllColors();
    renderStatic();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-accent'],
  });

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => resize());
    resizeObserver.observe(canvas.parentElement ?? canvas);
  }
  window.addEventListener('resize', resize);

  resize();

  return {
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      cancelAnimationFrame(rafId);
      themeObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', resize);
      for (const rt of diceRts) {
        rt.bodyMat.dispose();
        rt.pipMat.dispose();
        rt.oneMat.dispose();
      }
      dieGeo.dispose();
      pipGeo.dispose();
      onePipGeo.dispose();
      rimGeo.dispose();
      plateGeo.dispose();
      rimMat.dispose();
      plateMat.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
