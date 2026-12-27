import * as THREE from 'three';
import type { BuildingSpec } from './types';

const STYLE_PALETTES: Record<string, { wall: string; ledge: string; winLit: string; winDark: string; emissive: number }> = {
  office: { wall: '#1f394c', ledge: '#3c627a', winLit: '#8ee6ff', winDark: '#091826', emissive: 0x206080 },
  heritage: { wall: '#543c32', ledge: '#8c6652', winLit: '#ffd996', winDark: '#1d1411', emissive: 0x5c3620 },
  commercial: { wall: '#283d4d', ledge: '#4c6d82', winLit: '#c9f0ff', winDark: '#0b1924', emissive: 0x26546e },
  civic: { wall: '#38464d', ledge: '#6e818a', winLit: '#ffeab8', winDark: '#111b20', emissive: 0x3b525c },
  residential: { wall: '#2c3d46', ledge: '#516773', winLit: '#ffe0a3', winDark: '#0d1920', emissive: 0x2b4552 },
};

/**
 * Create a realistic procedural multi-storey building mesh matching the real OSM
 * footprint & height in Rapier Y-up coordinates (x=East, y=Up, z=South).
 * Includes architectural facade texture, floor slab ledges, rooftop parapet,
 * elevator penthouse, HVAC units, aviation warning light, and crack glow state.
 */
export function createIntactBuildingMesh(spec: BuildingSpec): THREE.Group {
  const group = new THREE.Group();
  const [cx, cz] = spec.localCentroidXZ;
  const h = Math.max(4, spec.estimatedHeightM);
  const ring = spec.localFootprintXZ;
  const baseRing =
    ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;

  const pal = STYLE_PALETTES[spec.architecturalStyle || 'commercial'] || STYLE_PALETTES.commercial;

  // Build THREE.Shape in (x, -z) so rotating X by -PI/2 maps directly to (x, 0, z)
  const shape = new THREE.Shape();
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  baseRing.forEach(([lx, lz], idx) => {
    const sx = lx - cx;
    const sz = lz - cz;
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sz < minZ) minZ = sz;
    if (sz > maxZ) maxZ = sz;
    if (idx === 0) shape.moveTo(sx, -sz);
    else shape.lineTo(sx, -sz);
  });
  shape.closePath();

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  extrudeGeo.rotateX(-Math.PI / 2);

  // High-detail procedural facade texture with warm/cool lit windows & subtle cracks
  const winCanvas = document.createElement('canvas');
  winCanvas.width = 256;
  winCanvas.height = 256;
  const ctx = winCanvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = pal.wall;
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 24) {
      // Concrete slab band + subtle underside shadow
      ctx.fillStyle = pal.ledge;
      ctx.fillRect(0, y, 256, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(0, y + 4, 256, 2);
      for (let x = 8; x < 248; x += 22) {
        const hash = (x * 13 + y * 29 + spec.buildingId.charCodeAt(0) * 7) % 17;
        const isLit = hash > 6;
        ctx.fillStyle = isLit ? pal.winLit : pal.winDark;
        ctx.fillRect(x, y + 8, 13, 12);
        // Window mullion
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(x + 6, y + 8, 1.5, 12);
      }
    }
  }
  const tex = new THREE.CanvasTexture(winCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.055, 0.055);

  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xaec2cf,
    map: tex,
    emissive: pal.emissive,
    emissiveIntensity: 0.62,
    metalness: spec.architecturalStyle === 'office' ? 0.55 : 0.25,
    roughness: spec.architecturalStyle === 'office' ? 0.35 : 0.62,
    side: THREE.DoubleSide,
  });

  group.add(new THREE.Mesh(extrudeGeo, wallMat));

  // Rooftop details: parapet ledge, elevator penthouse, HVAC pods, warning beacon
  const roofW = Math.max(4, maxX - minX);
  const roofD = Math.max(4, maxZ - minZ);
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x3b4f5e,
    roughness: 0.75,
    metalness: 0.2,
    side: THREE.DoubleSide,
  });
  const penthouse = new THREE.Mesh(
    new THREE.BoxGeometry(Math.min(5.2, roofW * 0.38), 2.8, Math.min(4.8, roofD * 0.36)),
    roofMat,
  );
  penthouse.position.set(0, h + 1.4, 0);
  group.add(penthouse);

  const hvac = new THREE.Mesh(
    new THREE.BoxGeometry(Math.min(2.6, roofW * 0.22), 1.4, Math.min(2.0, roofD * 0.18)),
    new THREE.MeshStandardMaterial({ color: 0x5c7280, roughness: 0.6, side: THREE.DoubleSide }),
  );
  hvac.position.set(roofW * 0.18, h + 0.7, -roofD * 0.15);
  group.add(hvac);

  if (h >= 24) {
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.22, 4.0, 6),
      new THREE.MeshBasicMaterial({ color: 0x94a3b8 }),
    );
    pole.position.set(0, h + 4.8, 0);
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff3b3b }),
    );
    beacon.position.set(0, h + 6.9, 0);
    group.add(pole, beacon);
  }

  // Glowing floor divider ledges (highlights concrete storeys cleanly)
  const bandMat = new THREE.LineBasicMaterial({ color: 0x5cc4e8, transparent: true, opacity: 0.4 });
  const floors = Math.max(2, Math.min(12, spec.levels));
  for (let f = 1; f < floors; f++) {
    const fy = (f / floors) * h;
    const pts = baseRing.map(([lx, lz]) => new THREE.Vector3(lx - cx, fy, lz - cz));
    pts.push(pts[0].clone());
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), bandMat));
  }

  // Glowing selection outline rim around roof
  const roofEdges = baseRing.map(([lx, lz]) => new THREE.Vector3(lx - cx, h + 0.35, lz - cz));
  roofEdges.push(roofEdges[0].clone());
  const rim = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(roofEdges),
    new THREE.LineBasicMaterial({ color: 0xffb300 }),
  );
  group.add(rim);

  // Diagonal structural crack lines (hidden until shaking intensifies!)
  const crackGroup = new THREE.Group();
  crackGroup.visible = false;
  const crackMat = new THREE.LineBasicMaterial({ color: 0xff6b2b, transparent: true, opacity: 0.92 });
  for (let i = 0; i < Math.min(baseRing.length, 4); i++) {
    const [ax, az] = baseRing[i];
    const [bx, bz] = baseRing[(i + 1) % baseRing.length];
    const midX = (ax + bx) * 0.5 - cx;
    const midZ = (az + bz) * 0.5 - cz;
    const cPts = [
      new THREE.Vector3(midX - 1.2, h * 0.15, midZ - 1.2),
      new THREE.Vector3(midX + 0.5, h * 0.36, midZ + 0.4),
      new THREE.Vector3(midX - 0.8, h * 0.58, midZ - 0.6),
      new THREE.Vector3(midX + 1.0, h * 0.78, midZ + 0.8),
    ];
    crackGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cPts), crackMat));
  }
  group.add(crackGroup);

  group.userData.rimMat = rim.material;
  group.userData.wallMat = wallMat;
  group.userData.crackGroup = crackGroup;
  group.userData.texture = tex;
  return group;
}

export function disposeBuildingMesh(group: THREE.Group): void {
  const tex = group.userData.texture as THREE.Texture | undefined;
  tex?.dispose();
  group.traverse((obj) => {
    const m = obj as THREE.Mesh | THREE.Line;
    m.geometry?.dispose();
    if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
    else m.material?.dispose();
  });
}
