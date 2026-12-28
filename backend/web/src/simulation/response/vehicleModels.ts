import * as THREE from 'three';
import type { ResponseVehicleType } from './types';

function addWheels(
  g: THREE.Group,
  s: number,
  positions: [number, number][],
  radius = 0.5,
  width = 0.36,
): THREE.Mesh[] {
  const geo = new THREE.CylinderGeometry(radius * s, radius * s, width * s, 10);
  geo.rotateZ(Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0x0b1014, roughness: 0.88, side: THREE.DoubleSide });
  const wheels: THREE.Mesh[] = [];
  for (const [wx, wy] of positions) {
    const w = new THREE.Mesh(geo, mat);
    w.position.set(wx * s, wy * s, radius * s);
    g.add(w);
    wheels.push(w);
  }
  return wheels;
}

function addStrobe(
  g: THREE.Group,
  s: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  w = 0.72,
  d = 0.52,
  h = 0.28,
): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide });
  const m = new THREE.Mesh(new THREE.BoxGeometry(w * s, d * s, h * s), mat);
  m.position.set(x * s, y * s, z * s);
  g.add(m);
  return m;
}

function addHeadTailLights(
  g: THREE.Group,
  s: number,
  frontY: number,
  rearY: number,
  halfW: number,
  z = 0.85,
): THREE.MeshBasicMaterial[] {
  const hlMat = new THREE.MeshBasicMaterial({ color: 0xf4feff, side: THREE.DoubleSide });
  const tlMat = new THREE.MeshBasicMaterial({ color: 0x6b1111, side: THREE.DoubleSide });
  const geo = new THREE.BoxGeometry(0.42 * s, 0.14 * s, 0.22 * s);
  for (const sx of [-halfW * 0.65, halfW * 0.65]) {
    const hl = new THREE.Mesh(geo, hlMat);
    hl.position.set(sx * s, frontY * s, z * s);
    const tl = new THREE.Mesh(geo, tlMat);
    tl.position.set(sx * s, rearY * s, z * s);
    g.add(hl, tl);
  }
  return [tlMat];
}

function addGroundHalo(g: THREE.Group, s: number, colorHex: number, inner = 3.6, outer = 6.2): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(inner * s, outer * s, 28),
    new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ring.position.set(0, 0, 0.55);
  g.add(ring);
  return ring;
}

/**
 * Create a distinct, recognizable procedural 3D emergency vehicle oriented along +Y forward,
 * sitting on Z=0. All materials use DoubleSide to avoid backface culling under MapLibre's
 * inverted-Y Mercator projection matrix.
 *
 * Exposes `userData.wheels`, `userData.strobesA`, `userData.strobesB`, and `userData.halo`
 * for real-time wheel spin and alternating emergency flashing lights.
 */
export function createEmergencyVehicleMesh(type: ResponseVehicleType, scale = 3.7): THREE.Group {
  const g = new THREE.Group();
  const s = scale;
  const strobesA: THREE.Mesh[] = [];
  const strobesB: THREE.Mesh[] = [];
  let wheels: THREE.Mesh[] = [];
  let wheelRadiusM = 0.5 * s;
  let brakeLightMats: THREE.MeshBasicMaterial[] = [];
  let lengthM = 6.0 * s;
  let widthM = 2.4 * s;
  let heightM = 2.8 * s;
  let haloColor = 0x3b82f6;

  const darkGlass = new THREE.MeshStandardMaterial({
    color: 0x0a1c29,
    metalness: 0.85,
    roughness: 0.15,
    emissive: 0x164259,
    emissiveIntensity: 0.45,
    side: THREE.DoubleSide,
  });

  if (type === 'fire_engine') {
    haloColor = 0xff3b3b;
    const redMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      metalness: 0.38,
      roughness: 0.32,
      emissive: 0x610a0a,
      emissiveIntensity: 0.55,
      side: THREE.DoubleSide,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.65,
      roughness: 0.3,
      side: THREE.DoubleSide,
    });
    const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

    // Heavy cab + pump body
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.6 * s, 2.9 * s, 2.6 * s), redMat);
    cab.position.set(0, 3.0 * s, 1.85 * s);
    const wind = new THREE.Mesh(new THREE.BoxGeometry(2.4 * s, 0.25 * s, 0.95 * s), darkGlass);
    wind.position.set(0, 4.42 * s, 2.35 * s);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.55 * s, 6.2 * s, 2.25 * s), redMat);
    body.position.set(0, -1.55 * s, 1.7 * s);
    const shutter = new THREE.Mesh(new THREE.BoxGeometry(2.62 * s, 3.6 * s, 1.15 * s), metalMat);
    shutter.position.set(0, -1.3 * s, 1.55 * s);
    // White safety stripe
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.64 * s, 9.0 * s, 0.26 * s), whiteMat);
    stripe.position.set(0, 0.0, 1.08 * s);
    // Extending aerial ladder rack on roof
    const ladderL = new THREE.Mesh(new THREE.BoxGeometry(0.18 * s, 7.2 * s, 0.28 * s), metalMat);
    ladderL.position.set(-0.45 * s, -0.7 * s, 3.05 * s);
    const ladderR = ladderL.clone();
    ladderR.position.x = 0.45 * s;
    g.add(cab, wind, body, shutter, stripe, ladderL, ladderR);
    for (let y = -3.8; y <= 2.4; y += 0.9) {
      const rung = new THREE.Mesh(new THREE.BoxGeometry(0.9 * s, 0.14 * s, 0.14 * s), metalMat);
      rung.position.set(0, y * s, 3.05 * s);
      g.add(rung);
    }

    wheels = addWheels(g, s, [
      [-1.3, 2.9], [1.3, 2.9],
      [-1.3, -1.6], [1.3, -1.6],
      [-1.3, -3.2], [1.3, -3.2],
    ], 0.56, 0.42);
    strobesA.push(addStrobe(g, s, -0.75, 3.6, 3.32, 0xff1f1f, 0.95));
    strobesB.push(addStrobe(g, s, 0.75, 3.6, 3.32, 0xffffff, 0.95));
    strobesB.push(addStrobe(g, s, 0, -4.3, 2.98, 0xffaa00, 0.75));
    addHeadTailLights(g, s, 4.48, -4.68, 1.25, 0.98);
  } else if (type === 'ambulance') {
    haloColor = 0x2dd4bf;
    const whiteMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      metalness: 0.25,
      roughness: 0.35,
      emissive: 0x334155,
      emissiveIntensity: 0.35,
      side: THREE.DoubleSide,
    });
    const tealMat = new THREE.MeshBasicMaterial({ color: 0x14b8a6, side: THREE.DoubleSide });
    const crossMat = new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide });

    // Front van hood + cab + high-top medical box
    const hood = new THREE.Mesh(new THREE.BoxGeometry(2.3 * s, 1.4 * s, 1.3 * s), whiteMat);
    hood.position.set(0, 2.9 * s, 1.1 * s);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.36 * s, 1.8 * s, 2.2 * s), whiteMat);
    cab.position.set(0, 1.55 * s, 1.6 * s);
    const wind = new THREE.Mesh(new THREE.BoxGeometry(2.1 * s, 0.2 * s, 0.8 * s), darkGlass);
    wind.position.set(0, 2.48 * s, 2.1 * s);
    const box = new THREE.Mesh(new THREE.BoxGeometry(2.55 * s, 4.9 * s, 2.65 * s), whiteMat);
    box.position.set(0, -1.65 * s, 1.85 * s);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.62 * s, 4.8 * s, 0.35 * s), tealMat);
    stripe.position.set(0, -1.65 * s, 1.55 * s);
    // Crisp red cross on roof (instantly identifiable from oblique 3D camera!)
    const crossA = new THREE.Mesh(new THREE.BoxGeometry(1.4 * s, 0.42 * s, 0.16 * s), crossMat);
    crossA.position.set(0, -1.65 * s, 3.24 * s);
    const crossB = new THREE.Mesh(new THREE.BoxGeometry(0.42 * s, 1.4 * s, 0.16 * s), crossMat);
    crossB.position.set(0, -1.65 * s, 3.24 * s);
    g.add(hood, cab, wind, box, stripe, crossA, crossB);

    wheels = addWheels(g, s, [[-1.2, 2.1], [1.2, 2.1], [-1.2, -2.5], [1.2, -2.5]], 0.48, 0.36);
    strobesA.push(addStrobe(g, s, -0.65, 1.75, 2.86, 0xff2b2b, 0.85));
    strobesB.push(addStrobe(g, s, 0.65, 1.75, 2.86, 0x38bdf8, 0.85));
    strobesA.push(addStrobe(g, s, 0, -3.9, 3.28, 0xff2b2b, 0.72));
    addHeadTailLights(g, s, 3.62, -4.12, 1.15, 0.85);
  } else if (type === 'police') {
    haloColor = 0x3b82f6;
    const navyMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.6,
      roughness: 0.28,
      emissive: 0x0f2544,
      emissiveIntensity: 0.55,
      side: THREE.DoubleSide,
    });
    const whiteMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      metalness: 0.35,
      roughness: 0.35,
      emissive: 0x1e3a5f,
      emissiveIntensity: 0.25,
      side: THREE.DoubleSide,
    });
    const bumperMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.7, side: THREE.DoubleSide });

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.15 * s, 5.1 * s, 1.05 * s), navyMat);
    chassis.position.set(0, 0, 0.92 * s);
    const doorWhite = new THREE.Mesh(new THREE.BoxGeometry(2.2 * s, 2.2 * s, 0.98 * s), whiteMat);
    doorWhite.position.set(0, -0.1 * s, 0.95 * s);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.96 * s, 3.1 * s, 0.9 * s), darkGlass);
    cabin.position.set(0, -0.25 * s, 1.8 * s);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.92 * s, 2.8 * s, 0.16 * s), whiteMat);
    roof.position.set(0, -0.25 * s, 2.3 * s);
    const pushBar = new THREE.Mesh(new THREE.BoxGeometry(1.65 * s, 0.26 * s, 0.65 * s), bumperMat);
    pushBar.position.set(0, 2.66 * s, 0.95 * s);
    g.add(chassis, doorWhite, cabin, roof, pushBar);

    wheels = addWheels(g, s, [[-1.08, 1.6], [1.08, 1.6], [-1.08, -1.6], [1.08, -1.6]], 0.44, 0.34);
    strobesA.push(addStrobe(g, s, -0.58, 0.15, 2.55, 0x2563eb, 0.85, 0.46, 0.28));
    strobesB.push(addStrobe(g, s, 0.58, 0.15, 2.55, 0xef4444, 0.85, 0.46, 0.28));
    addHeadTailLights(g, s, 2.58, -2.58, 1.0, 0.82);
  } else if (type === 'rescue') {
    haloColor = 0xf97316;
    const orangeMat = new THREE.MeshStandardMaterial({
      color: 0xea580c,
      metalness: 0.3,
      roughness: 0.42,
      emissive: 0x5c2105,
      emissiveIntensity: 0.5,
      side: THREE.DoubleSide,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, side: THREE.DoubleSide });
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.35 * s, 2.2 * s, 2.2 * s), orangeMat);
    cab.position.set(0, 2.0 * s, 1.6 * s);
    const wind = new THREE.Mesh(new THREE.BoxGeometry(2.15 * s, 0.2 * s, 0.82 * s), darkGlass);
    wind.position.set(0, 3.12 * s, 2.08 * s);
    const rig = new THREE.Mesh(new THREE.BoxGeometry(2.42 * s, 4.4 * s, 2.1 * s), orangeMat);
    rig.position.set(0, -1.4 * s, 1.55 * s);
    const rack = new THREE.Mesh(new THREE.BoxGeometry(2.1 * s, 3.8 * s, 0.3 * s), darkMat);
    rack.position.set(0, -1.3 * s, 2.75 * s);
    g.add(cab, wind, rig, rack);

    wheels = addWheels(g, s, [[-1.22, 2.0], [1.22, 2.0], [-1.22, -2.1], [1.22, -2.1]], 0.52, 0.38);
    wheelRadiusM = 0.52 * s;
    lengthM = 6.7 * s;
    widthM = 2.42 * s;
    heightM = 2.9 * s;
    strobesA.push(addStrobe(g, s, -0.65, 2.2, 2.9, 0xfbbf24, 0.82));
    strobesB.push(addStrobe(g, s, 0.65, 2.2, 2.9, 0x3b82f6, 0.82));
    brakeLightMats = addHeadTailLights(g, s, 3.12, -3.62, 1.12, 0.88);
  } else if (type === 'clearance_truck') {
    haloColor = 0xf59e0b;
    const yellowMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      metalness: 0.32,
      roughness: 0.45,
      emissive: 0x523e04,
      emissiveIntensity: 0.45,
      side: THREE.DoubleSide,
    });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.72, roughness: 0.38, side: THREE.DoubleSide });

    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.45 * s, 2.4 * s, 2.4 * s), yellowMat);
    cab.position.set(0, 2.3 * s, 1.75 * s);
    const wind = new THREE.Mesh(new THREE.BoxGeometry(2.2 * s, 0.2 * s, 0.88 * s), darkGlass);
    wind.position.set(0, 3.52 * s, 2.25 * s);
    const bed = new THREE.Mesh(new THREE.BoxGeometry(2.5 * s, 5.0 * s, 0.75 * s), steelMat);
    bed.position.set(0, -1.55 * s, 0.95 * s);
    // Angled crane arm on flatbed
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.45 * s, 4.2 * s, 0.45 * s), yellowMat);
    arm.position.set(0, -1.2 * s, 2.35 * s);
    arm.rotation.x = 0.36;
    // Heavy steel front debris plow / dozer blade
    const plow = new THREE.Mesh(new THREE.BoxGeometry(3.2 * s, 0.42 * s, 1.15 * s), steelMat);
    plow.position.set(0, 4.15 * s, 0.8 * s);
    plow.rotation.z = 0.14;
    g.add(cab, wind, bed, arm, plow);

    wheels = addWheels(g, s, [
      [-1.25, 2.3], [1.25, 2.3],
      [-1.25, -1.4], [1.25, -1.4],
      [-1.25, -2.9], [1.25, -2.9],
    ], 0.56, 0.42);
    wheelRadiusM = 0.56 * s;
    lengthM = 8.4 * s;
    widthM = 2.6 * s;
    heightM = 3.3 * s;
    strobesA.push(addStrobe(g, s, -0.55, 2.45, 3.16, 0xffb300, 0.78));
    strobesB.push(addStrobe(g, s, 0.55, 2.45, 3.16, 0xff6b00, 0.78));
    brakeLightMats = addHeadTailLights(g, s, 3.55, -4.08, 1.2, 1.0);
  } else {
    // evac_bus
    haloColor = 0xfbbf24;
    const whiteMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.3,
      roughness: 0.36,
      emissive: 0x3f2e08,
      emissiveIntensity: 0.35,
      side: THREE.DoubleSide,
    });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide });
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.55 * s, 9.6 * s, 1.3 * s), whiteMat);
    body.position.set(0, 0, 1.05 * s);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(2.48 * s, 9.2 * s, 1.2 * s), darkGlass);
    glass.position.set(0, 0, 2.22 * s);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.52 * s, 9.5 * s, 0.28 * s), whiteMat);
    roof.position.set(0, 0, 2.95 * s);
    const bandL = new THREE.Mesh(new THREE.BoxGeometry(0.14 * s, 9.4 * s, 0.36 * s), amberMat);
    bandL.position.set(-1.32 * s, 0, 1.45 * s);
    const bandR = bandL.clone();
    bandR.position.x = 1.32 * s;
    g.add(body, glass, roof, bandL, bandR);

    wheels = addWheels(g, s, [[-1.24, 2.8], [1.24, 2.8], [-1.24, -2.8], [1.24, -2.8]], 0.54, 0.4);
    wheelRadiusM = 0.54 * s;
    lengthM = 9.6 * s;
    widthM = 2.55 * s;
    heightM = 3.2 * s;
    strobesA.push(addStrobe(g, s, 0, 3.2, 3.26, 0xfbbf24, 1.0, 0.55));
    strobesB.push(addStrobe(g, s, 0, -3.2, 3.26, 0xffaa00, 1.0, 0.55));
    brakeLightMats = addHeadTailLights(g, s, 4.82, -4.82, 1.18, 0.95);
  }

  const halo = addGroundHalo(g, s, haloColor, type === 'evac_bus' ? 4.4 : 3.2, type === 'evac_bus' ? 6.8 : 5.4);
  halo.position.z = 0.08;
  g.userData.wheels = wheels;
  g.userData.wheelRadiusM = wheelRadiusM;
  g.userData.brakeLightMats = brakeLightMats;
  g.userData.lengthM = lengthM;
  g.userData.widthM = widthM;
  g.userData.heightM = heightM;
  g.userData.strobesA = strobesA;
  g.userData.strobesB = strobesB;
  g.userData.halo = halo;
  return g;
}

/**
 * Create a compact glowing 3D station pad marker indicating an emergency base & fleet count.
 */
export function createStationMarkerMesh(stationType: string, scale = 1.0): THREE.Group {
  const g = new THREE.Group();
  const colorMap: Record<string, number> = {
    hospital: 0x2dd4bf,
    fire_station: 0xef4444,
    police_station: 0x3b82f6,
    rescue_depot: 0xf97316,
    works_depot: 0xf59e0b,
    transit_depot: 0xfbbf24,
  };
  const col = colorMap[stationType] ?? 0x38bdf8;
  const pad = new THREE.Mesh(
    new THREE.RingGeometry(11 * scale, 16 * scale, 24),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false }),
  );
  pad.position.z = 1.2;
  const pillar = new THREE.Mesh(
    new THREE.CylinderGeometry(1.4 * scale, 2.2 * scale, 26 * scale, 8),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false }),
  );
  pillar.rotation.x = Math.PI / 2;
  pillar.position.z = 13 * scale;
  const cap = new THREE.Mesh(
    new THREE.OctahedronGeometry(5.5 * scale, 0),
    new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }),
  );
  cap.position.z = 28 * scale;
  g.add(pad, pillar, cap);
  g.userData.cap = cap;
  return g;
}

/**
 * Create a pulsing safe-side perimeter staging marker ring (emerald/cyan diamond).
 */
export function createStagingMarkerMesh(scale = 1.0): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: 0x00f5a0,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(8 * scale, 12 * scale, 4), mat);
  ring.position.z = 2.0;
  const pin = new THREE.Mesh(
    new THREE.ConeGeometry(4.2 * scale, 12 * scale, 4),
    new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide }),
  );
  pin.rotation.x = -Math.PI / 2;
  pin.position.z = 12 * scale;
  g.add(ring, pin);
  g.userData.ring = ring;
  return g;
}
