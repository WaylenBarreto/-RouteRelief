import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ResponseVehicleType } from './types';

export type GlbVehicleKey =
  | 'ambulance'
  | 'firetruck'
  | 'police'
  | 'sedan'
  | 'suv'
  | 'taxi'
  | 'van';

export const GLB_VEHICLE_URLS: Record<GlbVehicleKey, string> = {
  ambulance: '/models/vehicles/ambulance.glb',
  firetruck: '/models/vehicles/firetruck.glb',
  police: '/models/vehicles/police.glb',
  sedan: '/models/vehicles/sedan.glb',
  suv: '/models/vehicles/suv.glb',
  taxi: '/models/vehicles/taxi.glb',
  van: '/models/vehicles/van.glb',
};

/** Credible real-world lengths in metres for each GLB model. */
export const GLB_TARGET_LENGTH_M: Record<GlbVehicleKey, number> = {
  ambulance: 6.0,
  firetruck: 8.6,
  police: 4.8,
  sedan: 4.45,
  suv: 4.65,
  taxi: 4.35,
  van: 4.95,
};

export function mapResponseTypeToGlbKey(type: ResponseVehicleType): GlbVehicleKey | null {
  switch (type) {
    case 'ambulance':
      return 'ambulance';
    case 'fire_engine':
      return 'firetruck';
    case 'police':
      return 'police';
    default:
      return null;
  }
}

export interface WheelRig {
  object: THREE.Object3D;
  radiusM: number;
  isFront: boolean;
  isLeft: boolean;
  spinRad: number;
}

export interface VehicleRig {
  root: THREE.Group;
  modelKey: GlbVehicleKey | 'rescue' | 'clearance_truck' | 'evac_bus';
  wheels: WheelRig[];
  frontWheels: WheelRig[];
  brakeLightMats: THREE.MeshBasicMaterial[];
  strobesA: THREE.Mesh[];
  strobesB: THREE.Mesh[];
  halo: THREE.Mesh | null;
  lengthM: number;
  widthM: number;
  heightM: number;
  isHeavy: boolean;
}

interface CachedTemplate {
  scene: THREE.Group;
  scaleFactor: number;
  centerOffset: THREE.Vector3;
  minY: number;
  lengthM: number;
  widthM: number;
  heightM: number;
  wheelRadii: Record<string, number>;
}

const loader = new GLTFLoader();
const templateCache = new Map<GlbVehicleKey, Promise<CachedTemplate>>();

/**
 * Rolling wheel matcher strictly accepting only the 4 rolling wheels:
 *   wheel-front-left, wheel-front-right, wheel-back-left, wheel-back-right
 * Explicitly ignores the SUV spare tyre ("wheel-back").
 */
const ROLLING_WHEEL_RE = /^wheel-(front|back)-(left|right)$/i;

function computeNodeRadius(node: THREE.Object3D): number {
  const box = new THREE.Box3().setFromObject(node);
  if (box.isEmpty()) return 0.3;
  const size = new THREE.Vector3();
  box.getSize(size);
  return Math.max(0.12, Math.max(size.y, size.z) * 0.5);
}

/**
 * Preload a GLB once and cache its normalized metrics & materials.
 * Preserves embedded colormap textures while setting DoubleSide so MapLibre's
 * inverted-Y Mercator projection never back-face culls vehicle panels.
 */
export function preloadGlbVehicle(key: GlbVehicleKey): Promise<CachedTemplate> {
  const existing = templateCache.get(key);
  if (existing) return existing;

  const p = new Promise<CachedTemplate>((resolve, reject) => {
    loader.load(
      GLB_VEHICLE_URLS[key],
      (gltf) => {
        const raw = gltf.scene;
        raw.updateMatrixWorld(true);

        // Preserve embedded textures and make DoubleSide for MapLibre inverted-Y projection
        raw.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.frustumCulled = false;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const updated = mats.map((m) => {
            const mat = m.clone() as THREE.MeshStandardMaterial;
            mat.side = THREE.DoubleSide;
            if (mat.map) {
              mat.map.colorSpace = THREE.SRGBColorSpace;
              mat.map.anisotropy = 4;
              mat.map.needsUpdate = true;
            }
            if ('roughness' in mat) {
              mat.roughness = Math.min(0.65, Math.max(0.32, mat.roughness ?? 0.5));
            }
            if ('metalness' in mat) {
              mat.metalness = Math.min(0.35, mat.metalness ?? 0.15);
            }
            mat.needsUpdate = true;
            return mat;
          });
          mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
        });

        const rawBox = new THREE.Box3().setFromObject(raw);
        const rawSize = new THREE.Vector3();
        const rawCenter = new THREE.Vector3();
        rawBox.getSize(rawSize);
        rawBox.getCenter(rawCenter);

        // Kenney GLB forward axis is +Z, up is +Y, left is +X.
        const rawLen = Math.max(0.5, rawSize.z);
        const targetLen = GLB_TARGET_LENGTH_M[key];
        const scaleFactor = targetLen / rawLen;

        // Measure each rolling wheel radius in world metres (scaled)
        const wheelRadii: Record<string, number> = {};
        raw.traverse((node) => {
          if (ROLLING_WHEEL_RE.test(node.name)) {
            wheelRadii[node.name] = computeNodeRadius(node) * scaleFactor;
          }
        });

        resolve({
          scene: raw,
          scaleFactor,
          centerOffset: rawCenter,
          minY: rawBox.min.y,
          lengthM: targetLen,
          widthM: rawSize.x * scaleFactor,
          heightM: rawSize.y * scaleFactor,
          wheelRadii,
        });
      },
      undefined,
      (err) => {
        templateCache.delete(key);
        reject(err);
      },
    );
  });

  templateCache.set(key, p);
  return p;
}

/** Preload all 7 supplied GLB assets in parallel once at startup. */
export function preloadAllGlbVehicles(): Promise<void> {
  const keys = Object.keys(GLB_VEHICLE_URLS) as GlbVehicleKey[];
  return Promise.allSettled(keys.map((k) => preloadGlbVehicle(k))).then(() => undefined);
}

/**
 * Instantiate an independent clone of a GLB vehicle oriented for MapLibre's
 * local scene frame (+Y forward, +Z up, +X right) with tyres resting flush on Z = 0.
 */
export async function createGlbVehicleRig(
  key: GlbVehicleKey,
  opts?: {
    isEmergency?: boolean;
    haloColor?: number;
    vehicleId?: string;
    scaleBoost?: number;
  },
): Promise<VehicleRig> {
  const tpl = await preloadGlbVehicle(key);
  const boost = opts?.scaleBoost ?? 1.0;
  const s = tpl.scaleFactor * boost;

  const root = new THREE.Group();
  root.userData.vehicleId = opts?.vehicleId ?? null;
  root.userData.modelKey = key;

  // Proper rotation (det = +1) mapping GLB (+Z fwd, +Y up, +X left) -> Scene (+Y fwd, +Z up, +X right):
  //   Apply Rx(+pi/2) then Rz(pi) using ZYX order: (x, y, z) -> (-x, z, y)
  const orient = new THREE.Group();
  orient.rotation.order = 'ZYX';
  orient.rotation.x = Math.PI / 2;
  orient.rotation.z = Math.PI;
  root.add(orient);

  const clone = tpl.scene.clone(true);
  clone.scale.setScalar(s);
  // Center horizontally around X/Z and place bottom of tyres flush on local Y = 0 (world Z = 0!)
  clone.position.set(
    -tpl.centerOffset.x * s,
    -tpl.minY * s,
    -tpl.centerOffset.z * s,
  );
  orient.add(clone);

  // Collect independent rolling wheels (strictly excludes SUV spare "wheel-back")
  const wheels: WheelRig[] = [];
  const frontWheels: WheelRig[] = [];
  clone.traverse((node) => {
    const m = ROLLING_WHEEL_RE.exec(node.name);
    if (!m) return;
    const isFront = m[1].toLowerCase() === 'front';
    const isLeft = m[2].toLowerCase() === 'left';
    const radiusM = (tpl.wheelRadii[node.name] ?? 0.3 * tpl.scaleFactor) * boost;
    // Apply yaw steering (Y) first, then axle roll spin (X)
    node.rotation.order = 'YXZ';
    const wr: WheelRig = {
      object: node,
      radiusM: Math.max(0.15, radiusM),
      isFront,
      isLeft,
      spinRad: 0,
    };
    wheels.push(wr);
    if (isFront) frontWheels.push(wr);
  });

  const lengthM = tpl.lengthM * boost;
  const widthM = tpl.widthM * boost;
  const heightM = tpl.heightM * boost;

  // Add subtle flush rear brake lights positioned strictly from actual bounding box
  const brakeLightMats: THREE.MeshBasicMaterial[] = [];
  const tailGeo = new THREE.BoxGeometry(widthM * 0.2, 0.05 * boost, 0.1 * boost);
  for (const sx of [-widthM * 0.3, widthM * 0.3]) {
    const bMat = new THREE.MeshBasicMaterial({ color: 0x5c0f0f, side: THREE.DoubleSide });
    const tl = new THREE.Mesh(tailGeo, bMat);
    tl.position.set(sx, -lengthM * 0.495, Math.max(0.42, heightM * 0.34));
    root.add(tl);
    brakeLightMats.push(bMat);
  }

  // Headlights (crisp flush warm-white glow on front bumper)
  const hlMat = new THREE.MeshBasicMaterial({ color: 0xfefce8, side: THREE.DoubleSide });
  const hlGeo = new THREE.BoxGeometry(widthM * 0.18, 0.05 * boost, 0.1 * boost);
  for (const sx of [-widthM * 0.3, widthM * 0.3]) {
    const hl = new THREE.Mesh(hlGeo, hlMat);
    hl.position.set(sx, lengthM * 0.495, Math.max(0.4, heightM * 0.34));
    root.add(hl);
  }

  // Emergency roof strobes & crisp ground ring for ambulance, firetruck, police
  const strobesA: THREE.Mesh[] = [];
  const strobesB: THREE.Mesh[] = [];
  let halo: THREE.Mesh | null = null;

  if (opts?.isEmergency) {
    const barZ = heightM + 0.12 * boost;
    const barY = key === 'firetruck' ? lengthM * 0.22 : key === 'ambulance' ? lengthM * 0.12 : 0.0;
    const ledGeo = new THREE.BoxGeometry(widthM * 0.32, 0.28 * boost, 0.2 * boost);

    if (key === 'ambulance') {
      const mA = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: 0xff2222, side: THREE.DoubleSide }));
      const mB = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: 0x06b6d4, side: THREE.DoubleSide }));
      mA.position.set(-widthM * 0.22, barY, barZ);
      mB.position.set(widthM * 0.22, barY, barZ);
      root.add(mA, mB);
      strobesA.push(mA);
      strobesB.push(mB);
    } else if (key === 'firetruck') {
      const mA = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: 0xff1f1f, side: THREE.DoubleSide }));
      const mB = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide }));
      mA.position.set(-widthM * 0.24, barY, barZ);
      mB.position.set(widthM * 0.24, barY, barZ);
      root.add(mA, mB);
      strobesA.push(mA);
      strobesB.push(mB);
    } else {
      const mA = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: 0x2563eb, side: THREE.DoubleSide }));
      const mB = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: 0xff2222, side: THREE.DoubleSide }));
      mA.position.set(-widthM * 0.2, barY, barZ);
      mB.position.set(widthM * 0.2, barY, barZ);
      root.add(mA, mB);
      strobesA.push(mA);
      strobesB.push(mB);
    }

    const haloCol = opts.haloColor ?? (key === 'firetruck' ? 0xf97316 : key === 'ambulance' ? 0x0891b2 : 0x3b82f6);
    halo = new THREE.Mesh(
      new THREE.RingGeometry(lengthM * 0.56, lengthM * 0.72, 28),
      new THREE.MeshBasicMaterial({
        color: haloCol,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    halo.position.set(0, 0, 0.06);
    root.add(halo);
  }

  root.userData.wheels = wheels.map((w) => w.object);
  root.userData.strobesA = strobesA;
  root.userData.strobesB = strobesB;
  root.userData.halo = halo;

  return {
    root,
    modelKey: key,
    wheels,
    frontWheels,
    brakeLightMats,
    strobesA,
    strobesB,
    halo,
    lengthM,
    widthM,
    heightM,
    isHeavy: key === 'firetruck',
  };
}

/** Update wheel roll spin, front steering angle, brake lights, and emergency strobes. */
export function animateVehicleRig(
  rig: VehicleRig,
  deltaDistM: number,
  steerAngleRad: number,
  braking: boolean,
  strobePhase: boolean,
  reduceEffects: boolean,
): void {
  if (Math.abs(deltaDistM) > 1e-5) {
    for (const w of rig.wheels) {
      w.spinRad = (w.spinRad + deltaDistM / w.radiusM) % (Math.PI * 2);
      w.object.rotation.x = w.spinRad;
    }
  }
  const clampedSteer = Math.max(-0.52, Math.min(0.52, steerAngleRad));
  for (const fw of rig.frontWheels) {
    fw.object.rotation.y = clampedSteer;
  }
  const brakeHex = braking ? 0xff2b2b : 0x6b1111;
  for (const bm of rig.brakeLightMats) {
    bm.color.setHex(brakeHex);
  }
  for (const sm of rig.strobesA) sm.visible = reduceEffects || strobePhase;
  for (const sm of rig.strobesB) sm.visible = reduceEffects || !strobePhase;
}

/** Compute live bounding sphere/box selection highlight toggle */
export function setRigSelected(rig: VehicleRig, selected: boolean): void {
  if (!rig.halo) return;
  const mat = rig.halo.material as THREE.MeshBasicMaterial;
  mat.opacity = selected ? 0.9 : 0.42;
}
