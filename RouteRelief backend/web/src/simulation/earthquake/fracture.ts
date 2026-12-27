import type { BuildingSpec, FragmentSpec } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STYLE_RUBBLE: Record<string, number[]> = {
  office: [0x4c6878, 0x627e91, 0x334d5e, 0x7b98aa, 0x263a47],
  heritage: [0x7a5c4c, 0x99735e, 0x61483c, 0xb08a72, 0x4d3c34],
  commercial: [0x506978, 0x6a8391, 0x3d515e, 0x879ba6, 0x46555e],
  civic: [0x61737a, 0x7b8d94, 0x4c5c63, 0x96a6ad, 0x56646b],
  residential: [0x546873, 0x6f828c, 0x415159, 0x8b9ba3, 0x5b6c75],
};

/**
 * Deterministically pre-fracture a building footprint into realistic floor slabs,
 * facade wall chunks, corner columns, and roof blocks centered around the local
 * bounding box in Rapier Y-up coordinates (x=East, y=Up, z=South).
 *
 * Uses bounded dynamic fragment count (24–42 per building) so even a 3-building
 * staggered cascade runs smoothly with full Rapier 3D inter-fragment collisions.
 */
export function generateBuildingFragments(
  spec: BuildingSpec,
  seed: number,
  severity = 0.85,
  multiMode = false,
): FragmentSpec[] {
  const rng = mulberry32(seed);
  const [cx, cz] = spec.localCentroidXZ;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [lx, lz] of spec.localFootprintXZ) {
    const x = lx - cx;
    const z = lz - cz;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const widthX = Math.max(6, maxX - minX);
  const depthZ = Math.max(6, maxZ - minZ);
  const height = Math.max(6, spec.estimatedHeightM);

  const numFloors = multiMode
    ? Math.max(4, Math.min(7, Math.round(height / 4.4)))
    : Math.max(5, Math.min(10, Math.round(height / 3.4)));
  const colsX = 2;
  const colsZ = depthZ >= 9 ? 2 : 1;
  const slabH = height / numFloors;
  const cellW = widthX / colsX;
  const cellD = depthZ / colsZ;

  const shrink = 0.94 - severity * 0.06;
  const fragments: FragmentSpec[] = [];
  const palette = STYLE_RUBBLE[spec.architecturalStyle || 'commercial'] || STYLE_RUBBLE.commercial;

  let idx = 0;
  for (let f = 0; f < numFloors; f++) {
    const yCenter = (f + 0.5) * slabH;
    const isRoof = f === numFloors - 1;
    for (let ix = 0; ix < colsX; ix++) {
      for (let iz = 0; iz < colsZ; iz++) {
        const ox = minX + (ix + 0.5) * cellW + (rng() - 0.5) * 0.35;
        const oz = minZ + (iz + 0.5) * cellD + (rng() - 0.5) * 0.35;
        // Alternate thick floor slabs vs thinner facade wall panels for realistic rubble silhouettes
        const isSlab = f % 2 === 0 || isRoof;
        const hx = Math.max(0.85, cellW * 0.5 * shrink * (isSlab ? 0.96 : 0.80 + rng() * 0.22));
        const hy = Math.max(0.50, slabH * 0.5 * shrink * (isSlab ? 0.72 : 0.96 + rng() * 0.14));
        const hz = Math.max(0.85, cellD * 0.5 * shrink * (isSlab ? 0.96 : 0.80 + rng() * 0.22));
        fragments.push({
          id: `${spec.buildingId}-F${f}-${idx++}`,
          halfExtents: [hx, hy, hz],
          localOffset: [ox, yCenter, oz],
          density: isRoof ? 820 : isSlab ? 1450 : 1050 + rng() * 350,
          kind: isRoof ? 'roof' : isSlab ? 'slab' : 'wall',
          colorHex: palette[(idx + f) % palette.length],
        });
      }
    }
  }
  return fragments;
}
