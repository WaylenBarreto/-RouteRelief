import * as THREE from 'three';

/**
 * Create a detailed procedural 3D city transit bus oriented along +Y (forward),
 * sitting on Z = 0 (ground plane). DoubleSide ensures correct rendering under
 * MapLibre's inverted-Y Mercator projection matrix.
 */
export function createBusMesh(accentHex: number, scale = 3.8): THREE.Group {
  const bus = new THREE.Group();
  const s = scale;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e3240,
    metalness: 0.45,
    roughness: 0.35,
    emissive: 0x0a1c28,
    emissiveIntensity: 0.65,
    side: THREE.DoubleSide,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x355164,
    metalness: 0.3,
    roughness: 0.42,
    emissive: accentHex,
    emissiveIntensity: 0.22,
    side: THREE.DoubleSide,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x091d2b,
    metalness: 0.85,
    roughness: 0.14,
    emissive: accentHex,
    emissiveIntensity: 0.55,
    side: THREE.DoubleSide,
  });
  const accentMat = new THREE.MeshBasicMaterial({ color: accentHex, side: THREE.DoubleSide });
  const headlightMat = new THREE.MeshBasicMaterial({ color: 0xf4fdff, side: THREE.DoubleSide });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2f2f, side: THREE.DoubleSide });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0e1318, roughness: 0.85, side: THREE.DoubleSide });

  // Lower chassis
  const lower = new THREE.Mesh(new THREE.BoxGeometry(2.55 * s, 11.2 * s, 1.35 * s), bodyMat);
  lower.position.set(0, 0, 1.05 * s);
  bus.add(lower);

  // Upper glass cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.48 * s, 10.7 * s, 1.25 * s), glassMat);
  cabin.position.set(0, 0, 2.25 * s);
  bus.add(cabin);

  // Roof cap + AC pods
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.52 * s, 11.0 * s, 0.28 * s), roofMat);
  roof.position.set(0, 0, 3.0 * s);
  bus.add(roof);
  const ac1 = new THREE.Mesh(new THREE.BoxGeometry(1.5 * s, 2.8 * s, 0.36 * s), roofMat);
  ac1.position.set(0, 1.4 * s, 3.28 * s);
  const ac2 = new THREE.Mesh(new THREE.BoxGeometry(1.3 * s, 1.9 * s, 0.28 * s), accentMat);
  ac2.position.set(0, -2.5 * s, 3.22 * s);
  bus.add(ac1, ac2);

  // Glowing side accent livery strips
  const stripGeo = new THREE.BoxGeometry(0.12 * s, 10.8 * s, 0.24 * s);
  const stripL = new THREE.Mesh(stripGeo, accentMat);
  stripL.position.set(-1.31 * s, 0, 1.55 * s);
  const stripR = stripL.clone();
  stripR.position.x = 1.31 * s;
  bus.add(stripL, stripR);

  // Headlights (+Y front) & taillights (-Y rear)
  const dest = new THREE.Mesh(new THREE.BoxGeometry(1.7 * s, 0.16 * s, 0.32 * s), accentMat);
  dest.position.set(0, 5.42 * s, 2.72 * s);
  bus.add(dest);
  const hlGeo = new THREE.BoxGeometry(0.45 * s, 0.15 * s, 0.22 * s);
  const hlL = new THREE.Mesh(hlGeo, headlightMat);
  hlL.position.set(-0.82 * s, 5.64 * s, 0.92 * s);
  const hlR = hlL.clone();
  hlR.position.x = 0.82 * s;
  const tlL = new THREE.Mesh(hlGeo, tailMat);
  tlL.position.set(-0.85 * s, -5.64 * s, 0.95 * s);
  const tlR = tlL.clone();
  tlR.position.x = 0.85 * s;
  bus.add(hlL, hlR, tlL, tlR);

  // Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.55 * s, 0.55 * s, 0.42 * s, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wy] of [
    [-1.22, 3.3],
    [1.22, 3.3],
    [-1.22, -3.2],
    [1.22, -3.2],
  ]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx * s, wy * s, 0.55 * s);
    bus.add(w);
  }

  // Soft ground contact glow ring
  const glowRing = new THREE.Mesh(
    new THREE.RingGeometry(4.2 * s, 6.8 * s, 24),
    new THREE.MeshBasicMaterial({
      color: accentHex,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  glowRing.position.set(0, 0, 0.45);
  bus.add(glowRing);

  bus.userData.accentMat = accentMat;
  bus.userData.glassMat = glassMat;
  bus.userData.roofMat = roofMat;
  bus.userData.glowMat = glowRing.material;
  return bus;
}

/**
 * Shared low-poly car geometry for single draw-call THREE.InstancedMesh (100+ cars at 60fps).
 */
export function createCarGeometry(scale = 2.6): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1.95 * scale, 4.4 * scale, 1.55 * scale);
  geo.translate(0, 0, 0.9 * scale);
  return geo;
}

/**
 * Create a glowing red 3D hazard warning triangle beacon + pulsing ground radar rings.
 */
export function createHazardBeacon(scale = 1.0): THREE.Group {
  const g = new THREE.Group();

  const ring1 = new THREE.Mesh(
    new THREE.RingGeometry(15 * scale, 20 * scale, 32),
    new THREE.MeshBasicMaterial({
      color: 0xff2b2b,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ring1.position.z = 1.8;
  const ring2 = new THREE.Mesh(
    new THREE.RingGeometry(28 * scale, 32 * scale, 32),
    new THREE.MeshBasicMaterial({
      color: 0xff4040,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ring2.position.z = 1.5;
  g.add(ring1, ring2);

  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.6 * scale, 8.0 * scale, 74 * scale, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xff2020,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  beam.rotation.x = Math.PI / 2;
  beam.position.z = 37 * scale;
  g.add(beam);

  const triShape = new THREE.Shape();
  const r = 15 * scale;
  triShape.moveTo(0, r);
  triShape.lineTo(-r * 0.92, -r * 0.7);
  triShape.lineTo(r * 0.92, -r * 0.7);
  triShape.closePath();

  const inner = new THREE.Path();
  const ri = r * 0.68;
  inner.moveTo(0, ri * 0.92);
  inner.lineTo(-ri * 0.88, -ri * 0.66);
  inner.lineTo(ri * 0.88, -ri * 0.66);
  inner.closePath();
  triShape.holes.push(inner);

  const triGeo = new THREE.ExtrudeGeometry(triShape, { depth: 2.5 * scale, bevelEnabled: false });
  triGeo.center();
  const tri = new THREE.Mesh(triGeo, new THREE.MeshBasicMaterial({ color: 0xff3030, side: THREE.DoubleSide }));
  tri.rotation.x = Math.PI / 2;
  tri.position.z = 56 * scale;

  const triGroup = new THREE.Group();
  triGroup.add(tri);
  const bar = new THREE.Mesh(
    new THREE.BoxGeometry(2.5 * scale, 2.5 * scale, 8.0 * scale),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
  );
  bar.position.z = 57.5 * scale;
  const dot = new THREE.Mesh(
    new THREE.BoxGeometry(2.5 * scale, 2.5 * scale, 2.5 * scale),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
  );
  dot.position.z = 50.5 * scale;
  triGroup.add(bar, dot);
  g.add(triGroup);

  g.userData.ring1 = ring1;
  g.userData.ring2 = ring2;
  g.userData.triGroup = triGroup;
  return g;
}

/**
 * Create a striped red/white road barricade with amber flashing dome lights.
 */
export function createBarricadeMesh(scale = 1.0): THREE.Group {
  const g = new THREE.Group();
  const w = 22 * scale;
  const h = 6.2 * scale;
  const stripes = 6;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xff2b2b : 0xffffff, side: THREE.DoubleSide });
    const plank = new THREE.Mesh(new THREE.BoxGeometry(sw, 2.0 * scale, 2.5 * scale), mat);
    plank.position.set(-w * 0.5 + sw * (i + 0.5), 0, h * 0.72);
    g.add(plank);
  }
  const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7, side: THREE.DoubleSide });
  for (const lx of [-w * 0.42, w * 0.42]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.6 * scale, 1.8 * scale, h), legMat);
    leg.position.set(lx, 0, h * 0.5);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.9 * scale, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xffb300, side: THREE.DoubleSide }),
    );
    dome.position.set(lx, 0, h + 1.5 * scale);
    g.add(leg, dome);
  }
  return g;
}

/**
 * Create a glowing chevron arrow pointing along +Y on the ground plane.
 */
export function createChevronMesh(colorHex: number, size = 14): THREE.Mesh {
  const s = new THREE.Shape();
  s.moveTo(0, size * 0.9);
  s.lineTo(-size * 0.85, -size * 0.45);
  s.lineTo(-size * 0.5, -size * 0.65);
  s.lineTo(0, size * 0.2);
  s.lineTo(size * 0.5, -size * 0.65);
  s.lineTo(size * 0.85, -size * 0.45);
  s.closePath();
  const geo = new THREE.ShapeGeometry(s);
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  return new THREE.Mesh(geo, mat);
}

// Point-in-polygon + distance to polygon edge for subdivided rolling wave flood grid
function pointInPoly(x: number, y: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distToRing(x: number, y: number, ring: [number, number][]): number {
  let minD = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0], ay = ring[j][1];
    const bx = ring[i][0], by = ring[i][1];
    const abx = bx - ax, aby = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * abx + (y - ay) * aby) / Math.max(1e-6, abx * abx + aby * aby)));
    const dx = x - (ax + t * abx);
    const dy = y - (ay + t * aby);
    const d = Math.hypot(dx, dy);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Build a subdivided 3D triangle mesh strictly clipped inside a polygon ring (in local meters)
 * with an `aEdgeDist` attribute so GLSL renders true rolling 3D storm waves + white shoreline foam.
 */
export function buildFloodGridGeometry(ring: [number, number][], gridSteps = 28): THREE.BufferGeometry | null {
  if (ring.length < 3) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const dx = (maxX - minX) / gridSteps;
  const dy = (maxY - minY) / gridSteps;
  if (dx < 0.1 || dy < 0.1) return null;

  const positions: number[] = [];
  const edgeDists: number[] = [];

  // Cache vertex inside checks
  const insideGrid: boolean[][] = [];
  for (let iy = 0; iy <= gridSteps; iy++) {
    const row: boolean[] = [];
    const y = minY + iy * dy;
    for (let ix = 0; ix <= gridSteps; ix++) {
      row.push(pointInPoly(minX + ix * dx, y, ring));
    }
    insideGrid.push(row);
  }

  const pushVert = (x: number, y: number) => {
    positions.push(x, y, 0);
    edgeDists.push(distToRing(x, y, ring));
  };

  for (let iy = 0; iy < gridSteps; iy++) {
    for (let ix = 0; ix < gridSteps; ix++) {
      const cx = minX + (ix + 0.5) * dx;
      const cy = minY + (iy + 0.5) * dy;
      const hit =
        insideGrid[iy][ix] ||
        insideGrid[iy][ix + 1] ||
        insideGrid[iy + 1][ix] ||
        insideGrid[iy + 1][ix + 1] ||
        pointInPoly(cx, cy, ring);
      if (!hit) continue;
      const x0 = minX + ix * dx, x1 = x0 + dx;
      const y0 = minY + iy * dy, y1 = y0 + dy;
      pushVert(x0, y0); pushVert(x1, y0); pushVert(x1, y1);
      pushVert(x0, y0); pushVert(x1, y1); pushVert(x0, y1);
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aEdgeDist', new THREE.Float32BufferAttribute(edgeDists, 1));
  return geo;
}

/**
 * Animated GLSL storm-surge floodwater shader: physical rolling 3D waves,
 * rising surge level, specular cyan crests, and bright white shoreline foam.
 */
export function createFloodWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0.0 },
      uSurge: { value: 1.0 },
      uBaseColor: { value: new THREE.Color(0x0b3652) },
      uMidColor: { value: new THREE.Color(0x16648c) },
      uCrestColor: { value: new THREE.Color(0x6bd4f5) },
      uFoamColor: { value: new THREE.Color(0xe6faff) },
    },
    vertexShader: `
      attribute float aEdgeDist;
      uniform float uTime;
      uniform float uSurge;
      varying vec2 vXY;
      varying float vEdge;
      varying float vWave;
      void main() {
        vXY = position.xy;
        vEdge = aEdgeDist;
        float w1 = sin(dot(position.xy, vec2(0.036, 0.022)) - uTime * 2.6) * 2.1;
        float w2 = sin(dot(position.xy, vec2(-0.028, 0.044)) - uTime * 3.1) * 1.4;
        float w3 = cos(dot(position.xy, vec2(0.062, -0.048)) + uTime * 3.8) * 0.65;
        float total = (w1 + w2 + w3) * uSurge;
        vWave = (w1 + w2 + w3) * 0.14 + 0.5;
        float rise = (2.8 + total) * uSurge;
        vec3 displaced = position + vec3(0.0, 0.0, max(0.3, rise));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSurge;
      uniform vec3 uBaseColor;
      uniform vec3 uMidColor;
      uniform vec3 uCrestColor;
      uniform vec3 uFoamColor;
      varying vec2 vXY;
      varying float vEdge;
      varying float vWave;

      void main() {
        // Flowing diagonal storm ripples + animated white foam along polygon boundary
        float ripple = sin(dot(vXY, vec2(0.09, 0.055)) - uTime * 3.4) * 0.5
                     + sin(dot(vXY, vec2(-0.065, 0.11)) - uTime * 4.1) * 0.5;
        float n = clamp(vWave + ripple * 0.24, 0.0, 1.0);
        float sheen = smoothstep(0.38, 0.85, n);
        float crest = smoothstep(0.72, 0.96, n);

        // Sweeping coastal surge rings moving inward from the boundary
        float shoreWave = sin(vEdge * 0.22 - uTime * 4.2) * 0.5 + 0.5;
        float foam = (1.0 - smoothstep(2.0, 26.0, vEdge)) * (0.55 + 0.45 * shoreWave);
        float rimFoam = 1.0 - smoothstep(0.0, 10.0, vEdge);

        vec3 col = mix(uBaseColor, uMidColor, sheen);
        col = mix(col, uCrestColor, crest * 0.72);
        col = mix(col, uFoamColor, clamp(foam * 0.65 + rimFoam * 0.85 + smoothstep(0.88, 0.99, n) * 0.45, 0.0, 1.0));
        float alpha = mix(0.58, 0.88, clamp(sheen * 0.5 + foam * 0.6 + rimFoam * 0.7, 0.0, 1.0)) * clamp(uSurge, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}
