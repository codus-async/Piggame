import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { EngineEventType, MatchPhase, Seat } from '@shared/types';

export interface DiceSceneDie {
  value: number | null;
  bust: boolean;
  dim: boolean;
}

export interface DiceScenePlayer {
  score: number;
  current: number;
}

export interface DiceSceneState {
  dice: DiceSceneDie[];
  rolling: boolean;
  rollStrength: number;
  players: [DiceScenePlayer, DiceScenePlayer];
  targetScore: number;
  activeSeat: Seat;
  phase: MatchPhase | 'waiting';
  winner: Seat | null;
  eventSeq: number;
  eventType: EngineEventType | null;
  eventSeat: Seat | null;
}

export interface DiceSceneHandle {
  update(state: DiceSceneState): void;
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
const TABLE_WIDTH = 4.5;
const TABLE_DEPTH = 2.04;
const TABLE_THICKNESS = 0.16;
const TRAY_WIDTH = 2.6;
const TRAY_DEPTH = 1.9;
const TRAY_WALL_THICKNESS = 0.09;
const TRAY_WALL_HEIGHT = 0.115;
const TRAY_BASE_HEIGHT = 0.13;
const DIE_HALF_SIZE = 0.49;
const DIE_SEPARATION = 0.61;
const GRAVITY = 8.5;
const SETTLE_MS = 360;
const TABLE_TOP_Y = -0.59;
const TRAY_PLATE_Y = -0.55;
const DIE_BASE_Y = TRAY_PLATE_Y + 0.49;

// Resting camera pose. The pointer nudges the camera around this point for a
// lightweight parallax effect without ever losing sight of the result.
const CAMERA_BASE = new THREE.Vector3(0, 2.5, 4.35);
const CAMERA_TARGET = new THREE.Vector3(0, -0.08, 0);
const CAMERA_PARALLAX_X = 0.34;
const CAMERA_PARALLAX_Y = 0.18;
const PIG_X = 1.86;
const PIG_Z = -0.18;
const COIN_X = 1.84;
const COIN_Z = 0.38;
const PIG_BASE_SCALE = 0.84;
const COIN_COUNT = 6;

interface ThemeColors {
  dieBg: THREE.Color;
  diePip: THREE.Color;
  diePipOne: THREE.Color;
  bustBg: THREE.Color;
  surface: THREE.Color;
  traySurface: THREE.Color;
  trayRim: THREE.Color;
  tableSurface: THREE.Color;
  tableRim: THREE.Color;
  accent: THREE.Color;
  danger: THREE.Color;
}

interface DieRuntime {
  group: THREE.Group;
  shadow: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  bodyMat: THREE.MeshPhysicalMaterial;
  pipMat: THREE.MeshStandardMaterial;
  oneMat: THREE.MeshStandardMaterial;
  pipRimMat: THREE.MeshStandardMaterial;
  oneRimMat: THREE.MeshStandardMaterial;
  mode: 'idle' | 'tumble' | 'settle';
  initialised: boolean;
  targetValue: number;
  targetQuat: THREE.Quaternion;
  settleFrom: THREE.Quaternion;
  settleFromY: number;
  settleFromX: number;
  settleFromZ: number;
  settleStart: number;
  tumbleStart: number;
  angularX: number;
  angularY: number;
  angularZ: number;
  baseX: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
}

type PigAnimKind = 'none' | 'hop' | 'think' | 'shake' | 'celebrate';

interface PigRuntime {
  seat: Seat;
  group: THREE.Group;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  bodyMat: THREE.MeshStandardMaterial;
  snoutMat: THREE.MeshStandardMaterial;
  detailMat: THREE.MeshStandardMaterial;
  coinMat: THREE.MeshStandardMaterial;
  coins: THREE.Mesh[];
  coinScales: number[];
  coinTargets: number[];
  haloOpacity: number;
  haloTarget: number;
  haloRestoreAt: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseScale: number;
  baseRotY: number;
  animKind: PigAnimKind;
  animPriority: number;
  animStart: number;
  animDuration: number;
  animMagnitude: number;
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
  const surface = readColor(styles, '--pig-surface', '#fafafa');
  const border = readColor(styles, '--pig-border-strong', '#d4d4d8');
  const dark = document.documentElement.classList.contains('dark');
  return {
    dieBg: readColor(styles, '--pig-die-bg', '#ffffff'),
    diePip: readColor(styles, '--pig-die-pip', '#18181b'),
    diePipOne: readColor(styles, '--pig-die-pip-one', '#e11d48'),
    bustBg: readColor(styles, '--pig-die-bust-bg', '#fff1f2'),
    surface,
    // The scene is lit well above 1.0, so these bases are deliberately a few
    // steps darker than the CSS surface tokens; once lit they land back at the
    // same soft palette while keeping clear separation between planes.
    traySurface: surface.clone().lerp(accent, dark ? 0.18 : 0.34),
    trayRim: border.clone().lerp(accent, dark ? 0.52 : 0.62),
    tableSurface: dark
      ? surface.clone().lerp(border, 0.65)
      : border.clone().lerp(accent, 0.04),
    tableRim: border.clone().lerp(accent, dark ? 0.42 : 0.5),
    accent,
    danger: readColor(styles, '--pig-danger', '#e11d48'),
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

function flatRoundedRectGeometry(
  width: number,
  depth: number,
  radius: number,
): THREE.ShapeGeometry {
  const geometry = new THREE.ShapeGeometry(
    roundedRectShape(width, depth, radius),
    8,
  );
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function createFeltTexture(repeatX = 2, repeatY = 1.2): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#f7f7f5';
    context.fillRect(0, 0, canvas.width, canvas.height);
    // Fine, low contrast fibers add material detail without reading as a
    // visible pattern at the stage's small on-screen size.
    let seed = 9137;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    for (let i = 0; i < 2100; i += 1) {
      const x = random() * canvas.width;
      const y = random() * canvas.height;
      const length = 1 + random() * 3;
      const shade = random() > 0.5 ? 80 : 255;
      context.strokeStyle = `rgba(${shade}, ${shade}, ${shade}, ${0.025 + random() * 0.055})`;
      context.lineWidth = 0.45;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + length, y + (random() - 0.5) * 0.7);
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  return texture;
}

/** Soft, elliptical drop shadow painted beneath the tabletop slab. */
function createDropShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    context.clearRect(0, 0, 256, 256);
    context.save();
    context.translate(128, 128);
    context.scale(1, 0.55);
    const gradient = context.createRadialGradient(0, 0, 22, 0, 0, 124);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
    gradient.addColorStop(0.55, 'rgba(0, 0, 0, 0.5)');
    gradient.addColorStop(0.82, 'rgba(0, 0, 0, 0.16)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(0, 0, 124, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Soft contact shadow that keeps the dice grounded while they hop. */
function createDieShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 3, 32, 32, 31);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.9)');
    gradient.addColorStop(0.5, 'rgba(0, 0, 0, 0.55)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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
  // Neutral tone mapping keeps the theme colors faithful while giving glossy
  // highlights somewhere to roll off instead of clipping to flat white.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 2.6, 0.1, 30);
  camera.position.copy(CAMERA_BASE);
  camera.lookAt(CAMERA_TARGET);

  // A compact studio environment gives the rounded plastic dice, pips and
  // tray walls subtle reflections as the camera or dice move.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environmentScene = new RoomEnvironment();
  const environmentTexture = pmrem.fromScene(environmentScene, 0.04).texture;
  environmentScene.dispose();
  pmrem.dispose();
  scene.environment = environmentTexture;
  scene.environmentIntensity = 0.52;

  // Warm key, cool fill and a back rim light separate the pieces from the
  // tabletop and sculpt the rounded edges of the dice.
  const hemi = new THREE.HemisphereLight(0xffffff, 0x6f6f7d, 0.36);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff4e6, 2.3);
  key.position.set(2.9, 4.8, 3.7);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -3.4;
  key.shadow.camera.right = 3.4;
  key.shadow.camera.top = 2.6;
  key.shadow.camera.bottom = -2.6;
  key.shadow.camera.near = 0.1;
  key.shadow.camera.far = 13;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.015;
  key.shadow.radius = 5;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe9ff, 0.42);
  fill.position.set(-3.2, 1.8, 2.4);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 0.9);
  rim.position.set(-1.4, 2.6, -4.2);
  scene.add(rim);

  let theme = readTheme();

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    materials.push(mat);
    return mat;
  };
  const trackTexture = <T extends THREE.Texture>(texture: T): T => {
    textures.push(texture);
    return texture;
  };
  textures.push(environmentTexture);

  // A soft ambient shadow grounds the tabletop against the board behind it.
  const dropShadowTexture = trackTexture(createDropShadowTexture());
  const dropShadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: dropShadowTexture,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const dropShadow = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(TABLE_WIDTH + 1.35, TABLE_DEPTH + 1.05)),
    dropShadowMat,
  );
  dropShadow.rotation.x = -Math.PI / 2;
  dropShadow.position.y = TABLE_TOP_Y - TABLE_THICKNESS - 0.02;
  dropShadow.renderOrder = -2;
  scene.add(dropShadow);

  // Table: a thick rounded slab with a finer felt inlay. The lit edge and
  // visible thickness give the stage depth instead of reading as a flat decal.
  const tableSlabMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: theme.tableRim,
      roughness: 0.62,
      metalness: 0.02,
      envMapIntensity: 0.55,
    }),
  );
  const tableSlab = new THREE.Mesh(
    trackGeo(
      new RoundedBoxGeometry(
        TABLE_WIDTH + 0.1,
        TABLE_THICKNESS,
        TABLE_DEPTH + 0.1,
        5,
        0.075,
      ),
    ),
    tableSlabMat,
  );
  tableSlab.position.y = TABLE_TOP_Y - TABLE_THICKNESS / 2;
  tableSlab.castShadow = true;
  tableSlab.receiveShadow = true;
  scene.add(tableSlab);

  const tableGeo = trackGeo(
    flatRoundedRectGeometry(TABLE_WIDTH, TABLE_DEPTH, 0.26),
  );
  const tableFelt = trackTexture(createFeltTexture(3.2, 1.5));
  const tableMat = trackMat(new THREE.MeshStandardMaterial({
    color: theme.tableSurface,
    map: tableFelt,
    roughness: 0.93,
    metalness: 0,
    envMapIntensity: 0.35,
  }));
  const table = new THREE.Mesh(tableGeo, tableMat);
  table.receiveShadow = true;
  table.position.y = TABLE_TOP_Y + 0.002;
  scene.add(table);

  // Dice tray: a beveled outer base, an inset felt bed and four rounded walls.
  // Grouped so the whole tray can react to rolls and impacts.
  const trayGroup = new THREE.Group();
  const trayBaseMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: theme.trayRim,
      roughness: 0.52,
      metalness: 0.03,
      envMapIntensity: 0.65,
    }),
  );
  const trayBase = new THREE.Mesh(
    trackGeo(
      new RoundedBoxGeometry(
        TRAY_WIDTH + 0.06,
        TRAY_BASE_HEIGHT,
        TRAY_DEPTH + 0.06,
        4,
        0.055,
      ),
    ),
    trayBaseMat,
  );
  trayBase.position.y = TRAY_PLATE_Y - 0.001 - TRAY_BASE_HEIGHT / 2;
  trayBase.castShadow = true;
  trayBase.receiveShadow = true;
  trayGroup.add(trayBase);

  const plateGeo = trackGeo(
    flatRoundedRectGeometry(TRAY_WIDTH - 0.12, TRAY_DEPTH - 0.12, 0.15),
  );
  const felt = trackTexture(createFeltTexture(2, 1.4));
  const plateMat = trackMat(new THREE.MeshStandardMaterial({
    color: theme.traySurface,
    map: felt,
    roughness: 0.95,
    metalness: 0,
    envMapIntensity: 0.3,
  }));
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.receiveShadow = true;
  plate.position.y = TRAY_PLATE_Y;
  trayGroup.add(plate);

  const wallMat = trackMat(new THREE.MeshStandardMaterial({
    color: theme.trayRim,
    roughness: 0.5,
    metalness: 0.04,
    envMapIntensity: 0.75,
  }));
  const wallY = TRAY_PLATE_Y - 0.001 + TRAY_WALL_HEIGHT / 2;
  const wallRadius = Math.min(0.032, TRAY_WALL_HEIGHT * 0.32);
  const longWallGeo = trackGeo(new RoundedBoxGeometry(
    TRAY_WIDTH,
    TRAY_WALL_HEIGHT,
    TRAY_WALL_THICKNESS,
    4,
    wallRadius,
  ));
  const shortWallGeo = trackGeo(new RoundedBoxGeometry(
    TRAY_WALL_THICKNESS,
    TRAY_WALL_HEIGHT,
    TRAY_DEPTH - TRAY_WALL_THICKNESS * 2 + 0.01,
    4,
    wallRadius,
  ));
  for (const side of [-1, 1]) {
    const longWall = new THREE.Mesh(longWallGeo, wallMat);
    longWall.position.set(0, wallY, side * (TRAY_DEPTH / 2 - TRAY_WALL_THICKNESS / 2));
    longWall.castShadow = true;
    longWall.receiveShadow = true;
    trayGroup.add(longWall);

    const shortWall = new THREE.Mesh(shortWallGeo, wallMat);
    shortWall.position.set(side * (TRAY_WIDTH / 2 - TRAY_WALL_THICKNESS / 2), wallY, 0);
    shortWall.castShadow = true;
    shortWall.receiveShadow = true;
    trayGroup.add(shortWall);
  }
  scene.add(trayGroup);

  // Shared geometry and materials for two softly rounded dice.
  const dieGeo = trackGeo(new RoundedBoxGeometry(0.98, 0.98, 0.98, 6, 0.11));
  // Slightly raised, soft-edged pips catch a highlight of their own instead
  // of reading as flat printed circles at glancing angles.
  const pipGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.068, 0.016, 18));
  pipGeo.rotateX(Math.PI / 2);
  const onePipGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.084, 0.016, 20));
  onePipGeo.rotateX(Math.PI / 2);
  const pipRimGeo = trackGeo(new THREE.RingGeometry(0.064, 0.088, 22));
  const onePipRimGeo = trackGeo(new THREE.RingGeometry(0.08, 0.104, 22));
  const dieShadowGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
  dieShadowGeo.rotateX(-Math.PI / 2);
  const dieShadowTexture = trackTexture(createDieShadowTexture());

  const spinPresets: Array<[number, number, number]> = [
    [11.5, 8.2, 5.7],
    [-9.6, 12.4, 7.2],
  ];

  const diceRts: DieRuntime[] = [];
  for (let index = 0; index < 2; index += 1) {
    const group = new THREE.Group();
    const bodyMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: theme.dieBg,
        roughness: 0.3,
        metalness: 0,
        clearcoat: 0.72,
        clearcoatRoughness: 0.2,
        reflectivity: 0.55,
        envMapIntensity: 0.9,
      }),
    );
    const pipMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: theme.diePip,
        roughness: 0.34,
        metalness: 0,
        envMapIntensity: 0.7,
      }),
    );
    const oneMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: theme.diePipOne,
        roughness: 0.34,
        metalness: 0,
        envMapIntensity: 0.7,
      }),
    );
    const pipRimMat = trackMat(new THREE.MeshStandardMaterial({
      color: theme.diePip.clone().lerp(theme.dieBg, 0.24),
      roughness: 0.5,
      envMapIntensity: 0.5,
    }));
    const oneRimMat = trackMat(new THREE.MeshStandardMaterial({
      color: theme.diePipOne.clone().lerp(theme.dieBg, 0.2),
      roughness: 0.5,
      envMapIntensity: 0.5,
    }));
    const bodyMesh = new THREE.Mesh(dieGeo, bodyMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    group.add(bodyMesh);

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
          .multiplyScalar(0.495)
          .addScaledVector(basis.u, (cx - 50) / 100)
          .addScaledVector(basis.v, -(cy - 50) / 100);
        pip.quaternion.copy(faceQuat);
        group.add(pip);

        const bevel = new THREE.Mesh(
          isOne ? onePipRimGeo : pipRimGeo,
          isOne ? oneRimMat : pipRimMat,
        );
        bevel.position
          .copy(basis.normal)
          .multiplyScalar(0.4895)
          .addScaledVector(basis.u, (cx - 50) / 100)
          .addScaledVector(basis.v, -(cy - 50) / 100);
        bevel.quaternion.copy(faceQuat);
        group.add(bevel);
      }
    }

    group.visible = false;
    scene.add(group);

    const shadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: dieShadowTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const shadow = new THREE.Mesh(dieShadowGeo, shadowMat);
    shadow.position.y = TRAY_PLATE_Y + 0.004;
    shadow.visible = false;
    shadow.renderOrder = 1;
    scene.add(shadow);

    diceRts.push({
      group,
      shadow,
      shadowMat,
      bodyMat,
      pipMat,
      oneMat,
      pipRimMat,
      oneRimMat,
      mode: 'idle',
      initialised: false,
      targetValue: 5,
      targetQuat: FACE_TO_QUATERNION[5].clone(),
      settleFrom: new THREE.Quaternion(),
      settleFromY: 0,
      settleFromX: 0,
      settleFromZ: 0,
      settleStart: 0,
      tumbleStart: 0,
      angularX: spinPresets[index][0],
      angularY: spinPresets[index][1],
      angularZ: spinPresets[index][2],
      baseX: 0,
      velocityX: 0,
      velocityY: 0,
      velocityZ: 0,
    });
  }

  // Shared piggy-bank and coin geometry. Each player gets a piggy bank that
  // reacts to turns, rolls, holds, busts and wins; coin stacks show banked
  // score progress toward the target.
  const pigBodyGeo = trackGeo(new THREE.SphereGeometry(0.36, 18, 12));
  const pigSnoutGeo = trackGeo(
    new THREE.CylinderGeometry(0.125, 0.145, 0.13, 16),
  );
  const pigEarGeo = trackGeo(new THREE.ConeGeometry(0.105, 0.17, 6));
  const pigLegGeo = trackGeo(new THREE.CylinderGeometry(0.07, 0.07, 0.17, 10));
  const pigEyeGeo = trackGeo(new THREE.SphereGeometry(0.032, 8, 6));
  const pigSlotGeo = trackGeo(new THREE.BoxGeometry(0.25, 0.03, 0.055));
  const pigNostrilGeo = trackGeo(new THREE.CircleGeometry(0.021, 8));
  const coinGeo = trackGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.052, 18));
  const haloGeo = trackGeo(new THREE.RingGeometry(0.36, 0.43, 36));
  haloGeo.rotateX(-Math.PI / 2);

  const pigs: PigRuntime[] = [];
  for (let seatIndex = 0; seatIndex < 2; seatIndex += 1) {
    const seat = seatIndex as Seat;
    const group = new THREE.Group();
    const bodyMat = trackMat(
      new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.04 }),
    );
    const snoutMat = trackMat(
      new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.02 }),
    );
    const detailMat = trackMat(
      new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0 }),
    );
    const coinMat = trackMat(
      new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.3 }),
    );

    const body = new THREE.Mesh(pigBodyGeo, bodyMat);
    body.position.set(0, 0.42, 0);
    body.scale.set(1.14, 0.94, 1);
    group.add(body);

    for (const x of [-0.21, 0.21]) {
      for (const z of [-0.13, 0.13]) {
        const leg = new THREE.Mesh(pigLegGeo, bodyMat);
        leg.position.set(x, 0.085, z);
        group.add(leg);
      }
    }

    const snout = new THREE.Mesh(pigSnoutGeo, snoutMat);
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, 0.4, 0.39);
    group.add(snout);

    for (const x of [-0.045, 0.045]) {
      const nostril = new THREE.Mesh(pigNostrilGeo, detailMat);
      nostril.position.set(x, 0.4, 0.461);
      group.add(nostril);
    }

    for (const x of [-0.165, 0.165]) {
      const eye = new THREE.Mesh(pigEyeGeo, detailMat);
      eye.position.set(x, 0.53, 0.305);
      group.add(eye);
    }

    for (const direction of [-1, 1]) {
      const ear = new THREE.Mesh(pigEarGeo, bodyMat);
      ear.position.set(direction * 0.19, 0.735, 0.03);
      ear.rotation.z = -direction * 0.32;
      group.add(ear);
    }

    const slot = new THREE.Mesh(pigSlotGeo, detailMat);
    slot.position.set(0, 0.762, 0);
    group.add(slot);

    const baseX = seat === 0 ? -PIG_X : PIG_X;
    const baseRotY = seat === 0 ? 0.24 : -0.24;
    group.position.set(baseX, TABLE_TOP_Y, PIG_Z);
    group.rotation.y = baseRotY;
    group.scale.setScalar(PIG_BASE_SCALE);
    // Pig motion remains available to the game state, without drawing pigs on
    // the dice stage.

    const haloMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: theme.accent,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(baseX, TABLE_TOP_Y + 0.006, PIG_Z);
    halo.visible = false;

    const coins: THREE.Mesh[] = [];
    for (let i = 0; i < COIN_COUNT; i += 1) {
      const coin = new THREE.Mesh(coinGeo, coinMat);
      coin.position.set(
        seat === 0 ? -COIN_X : COIN_X,
        TABLE_TOP_Y + 0.032 + i * 0.062,
        COIN_Z,
      );
      coin.visible = false;
      coins.push(coin);
    }

    pigs.push({
      seat,
      group,
      halo,
      haloMat,
      bodyMat,
      snoutMat,
      detailMat,
      coinMat,
      coins,
      coinScales: new Array<number>(COIN_COUNT).fill(0),
      coinTargets: new Array<number>(COIN_COUNT).fill(0),
      haloOpacity: 0,
      haloTarget: 0,
      haloRestoreAt: 0,
      baseX,
      baseY: TABLE_TOP_Y,
      baseZ: PIG_Z,
      baseScale: PIG_BASE_SCALE,
      baseRotY,
      animKind: 'none',
      animPriority: 0,
      animStart: 0,
      animDuration: 0,
      animMagnitude: 0,
    });
  }

  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const boundsMatrix = new THREE.Matrix4();
  const halfExtentsA = new THREE.Vector3();
  const halfExtentsB = new THREE.Vector3();

  function getDieHalfExtents(
    quaternion: THREE.Quaternion,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const e = boundsMatrix.makeRotationFromQuaternion(quaternion).elements;
    return out.set(
      DIE_HALF_SIZE * (Math.abs(e[0]) + Math.abs(e[4]) + Math.abs(e[8])),
      DIE_HALF_SIZE * (Math.abs(e[1]) + Math.abs(e[5]) + Math.abs(e[9])),
      DIE_HALF_SIZE * (Math.abs(e[2]) + Math.abs(e[6]) + Math.abs(e[10])),
    );
  }

  let lastState: DiceSceneState | null = null;
  let prevRolling = false;
  let prevActiveSeat: Seat | null = null;
  let prevWinner: Seat | null = null;
  let prevEventSeq = -1;
  let prevScores: [number, number] = [0, 0];
  let prevCurrents: [number, number] = [0, 0];
  let initialized = false;

  let trayKickStart = -1;
  let trayKickDuration = 420;
  let trayKickStrength = 0;
  let running = false;
  let disposed = false;
  let rafId = 0;
  let lastFrameTime = 0;
  let resizeObserver: ResizeObserver | null = null;
  const parallaxCurrent = { x: 0, y: 0 };
  const parallaxTarget = { x: 0, y: 0 };

  function applyDieShadow(rt: DieRuntime): void {
    const lift = Math.max(0, rt.group.position.y - DIE_BASE_Y);
    const spread = 1 + lift * 0.55;
    rt.shadow.position.x = rt.group.position.x - lift * 0.3;
    rt.shadow.position.z = rt.group.position.z - lift * 0.22;
    rt.shadow.scale.set(0.92 * spread, 1, 0.92 * spread);
    rt.shadowMat.opacity = Math.max(0.08, 0.3 - lift * 0.15);
  }

  function applyCamera(): void {
    camera.position.set(
      CAMERA_BASE.x + parallaxCurrent.x * CAMERA_PARALLAX_X,
      CAMERA_BASE.y - parallaxCurrent.y * CAMERA_PARALLAX_Y,
      CAMERA_BASE.z,
    );
    camera.lookAt(
      CAMERA_TARGET.x + parallaxCurrent.x * 0.12,
      CAMERA_TARGET.y - parallaxCurrent.y * 0.05,
      CAMERA_TARGET.z,
    );
  }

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
    rt.pipRimMat.color.copy(pip).lerp(body, 0.24);
    rt.oneRimMat.color.copy(one).lerp(body, 0.2);
  }

  function applyPigPalette(pig: PigRuntime, state: DiceSceneState): void {
    const active =
      state.phase === 'playing' && state.activeSeat === pig.seat;
    const winner =
      state.phase === 'finished' && state.winner === pig.seat;

    const body = theme.dieBg
      .clone()
      .lerp(theme.trayRim, 0.38)
      .lerp(theme.accent, active || winner ? 0.62 : 0);
    const snout = body.clone().lerp(theme.dieBg, 0.3);
    const detail = theme.diePip.clone().lerp(body, 0.2);
    pig.bodyMat.color.copy(body);
    pig.snoutMat.color.copy(snout);
    pig.detailMat.color.copy(detail);

    pig.haloMat.color
      .copy(theme.trayRim)
      .lerp(theme.accent, active || winner ? 1 : 0);
    pig.haloRestoreAt = 0;
    pig.haloTarget = winner ? 0.95 : active ? 0.62 : 0.2;
    pig.coinMat.color
      .copy(theme.tableRim)
      .lerp(theme.accent, active || winner ? 1 : 0.45);
  }

  function refreshPalette(): void {
    tableSlabMat.color.copy(theme.tableRim);
    tableMat.color.copy(theme.tableSurface);
    trayBaseMat.color.copy(theme.trayRim);
    wallMat.color.copy(theme.trayRim);
    plateMat.color.copy(theme.traySurface);
    const dark = document.documentElement.classList.contains('dark');
    dropShadowMat.opacity = dark ? 0.56 : 0.34;
    scene.environmentIntensity = dark ? 0.46 : 0.52;
    renderer.toneMappingExposure = dark ? 1.08 : 1.0;
    if (!lastState) return;
    for (let i = 0; i < diceRts.length; i += 1) {
      const view = lastState.dice[i];
      if (view) applyDieColors(diceRts[i], view, lastState.rolling);
    }
    for (const pig of pigs) applyPigPalette(pig, lastState);
  }

  function triggerTrayPulse(
    now: number,
    color: THREE.Color,
    strength: number,
    duration = 650,
  ): void {
    // Turn changes and results no longer add a glow to the dice table.
    void now;
    void color;
    void strength;
    void duration;
  }

  function triggerTrayKick(
    now: number,
    strength: number,
    duration = 420,
  ): void {
    trayKickStrength = strength;
    trayKickDuration = duration;
    trayKickStart = now;
  }

  function spawnRing(
    now: number,
    color: THREE.Color,
    options: { maxScale?: number; maxOpacity?: number; duration?: number; delay?: number } = {},
  ): void {
    // Result feedback stays in the game UI; the 3D stage remains focused on
    // die motion and its contact shadows.
    void now;
    void color;
    void options;
  }

  function triggerPig(
    pig: PigRuntime,
    kind: PigAnimKind,
    now: number,
    duration: number,
    magnitude: number,
    priority: number,
  ): void {
    const stillPlaying =
      pig.animKind !== 'none' && now < pig.animStart + pig.animDuration;
    if (stillPlaying && priority < pig.animPriority) return;
    pig.animKind = kind;
    pig.animPriority = priority;
    pig.animStart = now;
    pig.animDuration = duration;
    pig.animMagnitude = magnitude;
  }

  function flashPigDamage(pig: PigRuntime, now: number): void {
    pig.haloMat.color.copy(theme.danger);
    pig.haloOpacity = 1;
    pig.haloTarget = 0.45;
    pig.haloRestoreAt = now + 520;
  }

  function resetPigPose(pig: PigRuntime): void {
    pig.group.position.set(pig.baseX, pig.baseY, pig.baseZ);
    pig.group.rotation.set(0, pig.baseRotY, 0);
    pig.group.scale.setScalar(pig.baseScale);
  }

  function posePig(pig: PigRuntime, now: number): boolean {
    if (pig.animKind === 'none') return false;
    const t = (now - pig.animStart) / pig.animDuration;
    if (t >= 1) {
      pig.animKind = 'none';
      pig.animPriority = 0;
      resetPigPose(pig);
      return false;
    }
    const m = pig.animMagnitude;
    const wave = Math.sin(Math.PI * t);
    let x = pig.baseX;
    let y = pig.baseY;
    let rz = 0;
    let ry = pig.baseRotY;
    let scale = pig.baseScale;

    if (pig.animKind === 'hop') {
      y += wave * m;
      scale *= 1 + wave * 0.09;
      rz = Math.sin(Math.PI * 2 * t) * 0.07;
    } else if (pig.animKind === 'think') {
      y += wave * m;
      rz = Math.sin(Math.PI * 2 * t) * 0.06;
    } else if (pig.animKind === 'shake') {
      x += Math.sin(t * Math.PI * 10) * m * (1 - t);
      rz = Math.sin(t * Math.PI *10) * 0.11 * (1 - t);
      scale *= 1 - wave * 0.05;
    } else if (pig.animKind === 'celebrate') {
      y += Math.abs(Math.sin(t * Math.PI * 3)) * m;
      ry = pig.baseRotY + t * Math.PI * 4;
      scale *= 1 + Math.sin(t * Math.PI * 6) * 0.07;
    }

    pig.group.position.set(x, y, pig.baseZ);
    pig.group.rotation.set(0, ry, rz);
    pig.group.scale.setScalar(scale);
    return true;
  }

  function resultColor(state: DiceSceneState): THREE.Color {
    const dangerous =
      state.eventType === 'bust' ||
      state.eventType === 'snakeEyes' ||
      state.dice.some(die => die.bust);
    return (dangerous ? theme.danger : theme.accent).clone();
  }

  function handleEvent(state: DiceSceneState, now: number): void {
    const type = state.eventType;
    const seat = state.eventSeat;
    const pig = seat === null ? null : pigs[seat];
    if (!type) return;

    if (type === 'roll') {
      const color = resultColor(state);
      triggerTrayKick(now, 0.75, 400);
      spawnRing(now, color, { maxScale: 4.2, maxOpacity: 0.48 });
      if (pig) {
        if (state.dice.some(die => die.bust)) {
          triggerPig(pig, 'shake', now, 460, 0.09, 3);
          flashPigDamage(pig, now);
        } else {
          triggerPig(pig, 'hop', now, 380, 0.16, 1);
        }
      }
      triggerTrayPulse(now, color, 0.45, 540);
      return;
    }
    if (type === 'doubles') {
      spawnRing(now, theme.accent, { maxScale: 4.6, maxOpacity: 0.55 });
      spawnRing(now, theme.accent, {
        maxScale: 3.2,
        maxOpacity: 0.4,
        duration: 460,
        delay: 110,
      });
      if (pig) triggerPig(pig, 'hop', now, 520, 0.28, 2);
      triggerTrayPulse(now, theme.accent, 0.7, 650);
      return;
    }
    if (type === 'bust' || type === 'snakeEyes') {
      const strong = type === 'snakeEyes';
      triggerTrayKick(now, strong ? 1.5 : 1.05, strong ? 560 : 470);
      spawnRing(now, theme.danger, {
        maxScale: strong ? 5.2 : 4.6,
        maxOpacity: strong ? 0.72 : 0.6,
        duration: strong ? 680 : 560,
      });
      if (strong) {
        spawnRing(now, theme.danger, {
          maxScale: 3.4,
          maxOpacity: 0.45,
          duration: 520,
          delay: 100,
        });
      }
      if (pig) {
        triggerPig(pig, 'shake', now, strong ? 620 : 500, strong ? 0.14 : 0.1, 3);
        flashPigDamage(pig, now);
      }
      triggerTrayPulse(now, theme.danger, strong ? 0.95 : 0.75, 700);
      return;
    }
    if (type === 'hold') {
      triggerTrayKick(now, 0.7, 440);
      spawnRing(now, theme.accent, { maxScale: 4.8, maxOpacity: 0.6, duration: 680 });
      spawnRing(now, theme.accent, {
        maxScale: 3.4,
        maxOpacity: 0.42,
        duration: 540,
        delay: 120,
      });
      if (pig) triggerPig(pig, 'hop', now, 560, 0.32, 2);
      triggerTrayPulse(now, theme.accent, 0.85, 760);
      return;
    }
    if (type === 'win') {
      triggerTrayKick(now, 1.1, 520);
      spawnRing(now, theme.accent, { maxScale: 5.4, maxOpacity: 0.68, duration: 860 });
      spawnRing(now, theme.accent, {
        maxScale: 4.2,
        maxOpacity: 0.5,
        duration: 760,
        delay: 180,
      });
      const winnerSeat = state.winner ?? seat;
      if (winnerSeat !== null) {
        triggerPig(pigs[winnerSeat], 'celebrate', now, 2200, 0.42, 4);
      }
      triggerTrayPulse(now, theme.accent, 1, 1100);
      return;
    }
    if (type === 'undo') {
      spawnRing(now, theme.trayRim, { maxScale: 3, maxOpacity: 0.38, duration: 440 });
      if (pig) triggerPig(pig, 'think', now, 320, 0.08, 1);
      return;
    }
    if (type === 'timeout' || type === 'matchStart' || type === 'rematch') {
      triggerTrayPulse(now, theme.accent, 0.5, 600);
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

    // Ease the camera toward the pointer-driven parallax target. The loop only
    // stays alive while the camera is actually settling.
    const camFactor = dt > 0 ? 1 - Math.exp(-dt * 9) : 0;
    const nextCamX =
      parallaxCurrent.x + (parallaxTarget.x - parallaxCurrent.x) * camFactor;
    const nextCamY =
      parallaxCurrent.y + (parallaxTarget.y - parallaxCurrent.y) * camFactor;
    if (Math.abs(nextCamX - parallaxCurrent.x) > 0.0004) {
      parallaxCurrent.x = nextCamX;
      applyCamera();
      active = true;
    } else if (parallaxCurrent.x !== parallaxTarget.x) {
      parallaxCurrent.x = parallaxTarget.x;
      applyCamera();
    }
    if (Math.abs(nextCamY - parallaxCurrent.y) > 0.0004) {
      parallaxCurrent.y = nextCamY;
      applyCamera();
      active = true;
    } else if (parallaxCurrent.y !== parallaxTarget.y) {
      parallaxCurrent.y = parallaxTarget.y;
      applyCamera();
    }

    // Dice tumble and settle.
    for (let i = 0; i < diceRts.length; i += 1) {
      const rt = diceRts[i];
      if (!rt.group.visible) continue;

      if (rt.mode === 'tumble') {
        active = true;
        if (dt > 0) {
          // Angular inertia fades over the roll instead of spinning at one
          // constant speed until the result suddenly arrives.
          const elapsed = (now - rt.tumbleStart) / 1000;
          const strength = Math.max(0.65, Math.min(1.55, lastState?.rollStrength ?? 0.9));
          const inertia = Math.exp(-elapsed * 0.62) * (0.82 + strength * 0.28);
          tmpEuler.set(
            rt.angularX * inertia * dt,
            rt.angularY * inertia * dt,
            rt.angularZ * inertia * dt,
          );
          tmpQuat.setFromEuler(tmpEuler);
          rt.group.quaternion.multiply(tmpQuat).normalize();

          rt.velocityY -= GRAVITY * dt;
          rt.group.position.x += rt.velocityX * dt;
          rt.group.position.y += rt.velocityY * dt;
          rt.group.position.z += rt.velocityZ * dt;
        }
        const halfExtents = getDieHalfExtents(rt.group.quaternion, halfExtentsA);
        const floorY = TRAY_PLATE_Y + halfExtents.y;
        if (rt.group.position.y < floorY) {
          rt.group.position.y = floorY;
          if (rt.velocityY < 0) {
            const impact = -rt.velocityY;
            rt.velocityY = impact > 0.48 ? impact * 0.34 : 0;
            rt.velocityX *= impact > 0.8 ? 0.93 : 0.84;
            rt.velocityZ *= impact > 0.8 ? 0.93 : 0.84;
          }
        }

        const wallLimitX = Math.max(
          0,
          TRAY_WIDTH / 2 - TRAY_WALL_THICKNESS - halfExtents.x,
        );
        const wallLimitZ = Math.max(
          0,
          TRAY_DEPTH / 2 - TRAY_WALL_THICKNESS - halfExtents.z,
        );
        if (Math.abs(rt.group.position.x) > wallLimitX) {
          rt.group.position.x = Math.sign(rt.group.position.x) * wallLimitX;
          rt.velocityX = -Math.sign(rt.group.position.x) * Math.abs(rt.velocityX) * 0.52;
        }
        if (Math.abs(rt.group.position.z) > wallLimitZ) {
          rt.group.position.z = Math.sign(rt.group.position.z) * wallLimitZ;
          rt.velocityZ = -Math.sign(rt.group.position.z) * Math.abs(rt.velocityZ) * 0.52;
        }
      } else if (rt.mode === 'settle') {
        active = true;
        const t = Math.min(1, (now - rt.settleStart) / SETTLE_MS);
        const eased = 1 - Math.pow(1 - t, 3);
        rt.group.quaternion.slerpQuaternions(
          rt.settleFrom,
          rt.targetQuat,
          eased,
        );
        const startY = Math.max(DIE_BASE_Y, rt.settleFromY);
        rt.group.position.y =
          startY + (DIE_BASE_Y - startY) * eased + Math.sin(Math.PI * eased) * 0.045;
        rt.group.position.x =
          rt.settleFromX + (rt.baseX - rt.settleFromX) * eased;
        rt.group.position.z = rt.settleFromZ * (1 - eased);
        const settlingExtents = getDieHalfExtents(rt.group.quaternion, halfExtentsA);
        rt.group.position.y = Math.max(
          rt.group.position.y,
          TRAY_PLATE_Y + settlingExtents.y,
        );
        if (t >= 1) {
          rt.group.quaternion.copy(rt.targetQuat);
          rt.group.position.set(rt.baseX, DIE_BASE_Y, 0);
          rt.mode = 'idle';
        }
      }

      applyDieShadow(rt);
    }

    // An oriented-box approximation keeps two dice from passing through one
    // another without adding a full physics engine to this small scene.
    const first = diceRts[0];
    const second = diceRts[1];
    if (first.mode === 'tumble' && second.mode === 'tumble') {
      getDieHalfExtents(first.group.quaternion, halfExtentsA);
      getDieHalfExtents(second.group.quaternion, halfExtentsB);
      const delta = second.group.position.clone().sub(first.group.position);
      const overlaps = [
        halfExtentsA.x + halfExtentsB.x - Math.abs(delta.x),
        halfExtentsA.y + halfExtentsB.y - Math.abs(delta.y),
        halfExtentsA.z + halfExtentsB.z - Math.abs(delta.z),
      ];
      if (overlaps.every(overlap => overlap > 0)) {
        const axis = overlaps.indexOf(Math.min(...overlaps));
        const direction = delta.getComponent(axis) >= 0 ? 1 : -1;
        const correction = (overlaps[axis] + 0.002) / 2;
        first.group.position.setComponent(
          axis,
          first.group.position.getComponent(axis) - direction * correction,
        );
        second.group.position.setComponent(
          axis,
          second.group.position.getComponent(axis) + direction * correction,
        );

        const firstVelocity = axis === 0
          ? first.velocityX
          : axis === 1
            ? first.velocityY
            : first.velocityZ;
        const secondVelocity = axis === 0
          ? second.velocityX
          : axis === 1
            ? second.velocityY
            : second.velocityZ;
        const relativeVelocity = (secondVelocity - firstVelocity) * direction;
        if (relativeVelocity < 0) {
          const impulse = -(1 + 0.42) * relativeVelocity / 2;
          const nextFirst = firstVelocity - impulse * direction;
          const nextSecond = secondVelocity + impulse * direction;
          if (axis === 0) {
            first.velocityX = nextFirst;
            second.velocityX = nextSecond;
          } else if (axis === 1) {
            first.velocityY = nextFirst;
            second.velocityY = nextSecond;
          } else {
            first.velocityZ = nextFirst;
            second.velocityZ = nextSecond;
          }
        }
      }
    }

    // Tray kick: a quick press-down and settle after impact.
    if (trayKickStart >= 0) {
      const t = (now - trayKickStart) / trayKickDuration;
      if (t >= 1) {
        trayKickStart = -1;
        trayGroup.position.y = 0;
        trayGroup.rotation.set(0, 0, 0);
      } else {
        active = true;
        const e = Math.sin(Math.PI * t);
        trayGroup.position.y = -e * 0.03 * trayKickStrength;
        trayGroup.rotation.x = Math.sin(t * Math.PI * 2) * 0.018 * trayKickStrength;
        trayGroup.rotation.z = Math.sin(t * Math.PI * 2) * 0.01 * trayKickStrength;
      }
    }

    // Tray accent pulse.
    // Piggy banks, their turn halos and coin stacks.
    for (const pig of pigs) {
      if (pig.haloRestoreAt > 0 && now >= pig.haloRestoreAt && lastState) {
        applyPigPalette(pig, lastState);
      }
      if (pig.haloRestoreAt > 0) active = true;

      if (Math.abs(pig.haloOpacity - pig.haloTarget) > 0.004) {
        const factor = dt > 0 ? 1 - Math.exp(-dt * 11) : 0;
        pig.haloOpacity += (pig.haloTarget - pig.haloOpacity) * factor;
        if (Math.abs(pig.haloOpacity - pig.haloTarget) <= 0.004) {
          pig.haloOpacity = pig.haloTarget;
        }
        active = true;
      }
      if (pig.haloOpacity > 0.01) {
        pig.halo.visible = true;
        pig.haloMat.opacity = pig.haloOpacity;
      } else {
        pig.halo.visible = false;
      }

      for (let i = 0; i < pig.coins.length; i += 1) {
        const target = pig.coinTargets[i];
        let scale = pig.coinScales[i];
        if (Math.abs(scale - target) > 0.004) {
          const factor = dt > 0 ? 1 - Math.exp(-dt * 13) : 0;
          scale += (target - scale) * factor;
          if (Math.abs(scale - target) <= 0.004) scale = target;
          pig.coinScales[i] = scale;
          active = true;
        }
        const coin = pig.coins[i];
        if (scale > 0.02) {
          coin.visible = true;
          coin.scale.set(scale, scale, scale);
          coin.rotation.y = (1 - scale) * 2.4;
        } else {
          coin.visible = false;
        }
      }

      if (posePig(pig, now)) active = true;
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

  function update(state: DiceSceneState): void {
    if (disposed) return;
    lastState = state;
    const now = performance.now();
    const { dice, rolling } = state;
    const count = Math.min(2, dice.length);
    let needsAnimation = false;

    // Update dice transforms / targets.
    for (let i = 0; i < diceRts.length; i += 1) {
      const rt = diceRts[i];
      const view = dice[i];
      if (!view || i >= count) {
        rt.group.visible = false;
        rt.shadow.visible = false;
        if (rt.mode !== 'idle') rt.mode = 'idle';
        continue;
      }
      rt.group.visible = true;
      rt.shadow.visible = true;
      rt.baseX = count > 1 ? (i === 0 ? -DIE_SEPARATION : DIE_SEPARATION) : 0;

      applyDieColors(rt, view, rolling);

      if (rolling) {
        if (!rt.initialised) {
          rt.initialised = true;
          rt.group.position.set(rt.baseX, DIE_BASE_Y, 0);
        }
        if (rt.mode !== 'tumble') {
          rt.mode = 'tumble';
          rt.tumbleStart = now;
          const strength = Math.max(0.65, Math.min(1.55, state.rollStrength));
          rt.velocityX = (count > 1 ? (i === 0 ? 1.45 : -1.45) : 0.65) * strength;
          // Keep the hop low enough to stay inside the compact dice stage;
          // stronger flicks still add horizontal and angular energy.
          rt.velocityY = (1.15 + strength * 0.32) + i * 0.08;
          rt.velocityZ = (i === 0 ? -0.78 : 0.72) * strength;
        }
        applyDieShadow(rt);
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
        rt.group.position.set(rt.baseX, DIE_BASE_Y, 0);
        rt.targetValue = value;
        rt.targetQuat.copy(target);
        rt.mode = 'idle';
      } else if (
        rt.mode === 'tumble' ||
        rt.targetValue !== value ||
        (rt.mode === 'idle' &&
          (Math.abs(rt.group.position.x - rt.baseX) > 0.001 ||
            Math.abs(rt.group.position.y) > 0.001 ||
            Math.abs(rt.group.position.z) > 0.001 ||
            !rt.group.quaternion.equals(rt.targetQuat)))
      ) {
        rt.targetValue = value;
        rt.targetQuat.copy(target);
        rt.settleFrom.copy(rt.group.quaternion);
        rt.settleFromX = rt.group.position.x;
        rt.settleFromY = rt.group.position.y;
        rt.settleFromZ = rt.group.position.z;
        rt.settleStart = now;
        rt.mode = 'settle';
        needsAnimation = true;
      }
      applyDieShadow(rt);
    }

    // Update pigs' palettes and coin targets.
    for (const pig of pigs) {
      applyPigPalette(pig, state);
      const player = state.players[pig.seat];
      const pct = Math.max(
        0,
        Math.min(1, state.targetScore > 0 ? player.score / state.targetScore : 0),
      );
      for (let i = 0; i < COIN_COUNT; i += 1) {
        const threshold = (i + 1) / COIN_COUNT;
        const target = pct + 0.0001 >= threshold ? 1 : 0;
        if (!initialized) {
          pig.coinTargets[i] = target;
          pig.coinScales[i] = target;
        } else if (pig.coinTargets[i] !== target) {
          pig.coinTargets[i] = target;
          needsAnimation = true;
        }
      }
      if (!initialized) {
        pig.haloTarget = pig.haloOpacity;
      }
    }

    if (!initialized) {
      // First frame: set halo state directly without animating from zero.
      for (const pig of pigs) {
        const active = state.phase === 'playing' && state.activeSeat === pig.seat;
        const winner = state.phase === 'finished' && state.winner === pig.seat;
        const opacity = winner ? 0.95 : active ? 0.62 : 0.2;
        pig.haloOpacity = opacity;
        pig.haloTarget = opacity;
        pig.haloMat.opacity = opacity;
        pig.halo.visible = opacity > 0.01;
        for (let i = 0; i < pig.coins.length; i += 1) {
          const scale = pig.coinTargets[i];
          pig.coins[i].visible = scale > 0.02;
          pig.coins[i].scale.setScalar(scale);
        }
        resetPigPose(pig);
      }
    } else {
      // Rolling starts: immediate tactile feedback before the result arrives.
      if (rolling && !prevRolling) {
        triggerTrayKick(now, 0.55, 360);
        const activePig = pigs[state.activeSeat];
        triggerPig(activePig, 'think', now, 300, 0.07, 0);
        triggerTrayPulse(now, theme.accent, 0.4, 500);
      }

      // Authoritative event reactions.
      if (state.eventSeq !== prevEventSeq && state.eventSeq > 0) {
        handleEvent(state, now);
      }

      // Turn changes: the incoming player's piggy bank hops to life.
      if (
        prevActiveSeat !== null &&
        state.activeSeat !== prevActiveSeat &&
        state.phase === 'playing'
      ) {
        triggerPig(pigs[state.activeSeat], 'hop', now, 440, 0.24, 2);
        triggerTrayPulse(now, theme.accent, 0.35, 520);
      }

      // Banked / current score changes.
      for (const pig of pigs) {
        const player = state.players[pig.seat];
        if (player.score !== prevScores[pig.seat]) {
          if (player.score > prevScores[pig.seat]) {
            triggerPig(pig, 'hop', now, 500, 0.3, 2);
          } else {
            triggerPig(pig, 'shake', now, 520, 0.1, 3);
            flashPigDamage(pig, now);
          }
        }
        if (player.current !== prevCurrents[pig.seat]) {
          if (player.current > prevCurrents[pig.seat]) {
            triggerPig(pig, 'hop', now, 300, 0.12, 1);
          }
        }
      }

      // Winner state.
      if (
        state.phase === 'finished' &&
        state.winner !== null &&
        state.winner !== prevWinner
      ) {
        triggerPig(pigs[state.winner], 'celebrate', now, 2200, 0.42, 4);
      }

      // Halos and coins transitioning need the loop.
      for (const pig of pigs) {
        if (Math.abs(pig.haloOpacity - pig.haloTarget) > 0.004) needsAnimation = true;
        for (let i = 0; i < pig.coins.length; i += 1) {
          if (Math.abs(pig.coinScales[i] - pig.coinTargets[i]) > 0.004) {
            needsAnimation = true;
          }
        }
        if (pig.animKind !== 'none') needsAnimation = true;
      }
      if (trayKickStart >= 0) needsAnimation = true;
    }

    prevRolling = rolling;
    prevActiveSeat = state.activeSeat;
    prevWinner = state.winner;
    prevEventSeq = state.eventSeq;
    prevScores = [state.players[0].score, state.players[1].score];
    prevCurrents = [state.players[0].current, state.players[1].current];
    initialized = true;

    if (needsAnimation) {
      startLoop();
    } else {
      renderStatic();
    }
  }

  const themeObserver = new MutationObserver(() => {
    theme = readTheme();
    refreshPalette();
    renderStatic();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-accent'],
  });

  // Subtle pointer parallax: moving across the stage shifts the camera a few
  // degrees, so tray walls and die edges reveal their depth.
  const stage = canvas.parentElement;
  function handleParallaxMove(event: PointerEvent): void {
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nextX = Math.max(
      -1,
      Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1),
    );
    const nextY = Math.max(
      -1,
      Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1),
    );
    if (
      Math.abs(nextX - parallaxTarget.x) < 0.004 &&
      Math.abs(nextY - parallaxTarget.y) < 0.004
    ) {
      return;
    }
    parallaxTarget.x = nextX;
    parallaxTarget.y = nextY;
    startLoop();
  }
  function resetParallax(): void {
    if (parallaxTarget.x === 0 && parallaxTarget.y === 0) return;
    parallaxTarget.x = 0;
    parallaxTarget.y = 0;
    startLoop();
  }

  stage?.addEventListener('pointermove', handleParallaxMove, { passive: true });
  stage?.addEventListener('pointerleave', resetParallax);
  stage?.addEventListener('pointerup', resetParallax);
  stage?.addEventListener('pointercancel', resetParallax);
  window.addEventListener('blur', resetParallax);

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
      stage?.removeEventListener('pointermove', handleParallaxMove);
      stage?.removeEventListener('pointerleave', resetParallax);
      stage?.removeEventListener('pointerup', resetParallax);
      stage?.removeEventListener('pointercancel', resetParallax);
      window.removeEventListener('blur', resetParallax);
      window.removeEventListener('resize', resize);
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const texture of textures) texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
