import type { DebrisFootprintPayload } from './types';

export interface PoseInput {
  id: string;
  halfExtents: [number, number, number];
  translation: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
}

const VEHICLE_BAND_MIN_Y = 0.0;
const VEHICLE_BAND_MAX_Y = 4.5;

function rotateByQuat(
  v: [number, number, number],
  q: { x: number; y: number; z: number; w: number },
): [number, number, number] {
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (q.y * vz - q.z * vy);
  const ty = 2 * (q.z * vx - q.x * vz);
  const tz = 2 * (q.x * vy - q.y * vx);
  return [
    vx + q.w * tx + q.y * tz - q.z * ty,
    vy + q.w * ty + q.z * tx - q.x * tz,
    vz + q.w * tz + q.x * ty - q.y * tx,
  ];
}

// Andrew's monotone chain 2D convex hull in (x=East, z=South) metres
function convexHull2D(pts: [number, number][]): [number, number][] {
  if (pts.length <= 2) return pts;
  const sorted = [...pts].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: [number, number][] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * Transform each principal rigid-body cuboid collider's 8 corners by its live
 * Rapier pose, clip edges against the vehicle height band [0..4.5 m], and project
 * the clipped solid onto the ground plane as a closed convex GeoJSON Polygon in
 * local (x=East, z=South) metres.
 *
 * Floating fragments wholly above 4.5 m are omitted so aerial debris cannot close a road.
 */
export function extractDebrisFootprints(poses: PoseInput[]): DebrisFootprintPayload[] {
  const edges: [number, number][] = [
    [0, 1], [1, 3], [3, 2], [2, 0],
    [4, 5], [5, 7], [7, 6], [6, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  const out: DebrisFootprintPayload[] = [];
  for (const item of poses) {
    const [hx, hy, hz] = item.halfExtents;
    const corners: [number, number, number][] = [];
    for (const sx of [-hx, hx]) {
      for (const sy of [-hy, hy]) {
        for (const sz of [-hz, hz]) {
          const r = rotateByQuat([sx, sy, sz], item.rotation);
          corners.push([r[0] + item.translation.x, r[1] + item.translation.y, r[2] + item.translation.z]);
        }
      }
    }

    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      if (c[1] < minY) minY = c[1];
      if (c[1] > maxY) maxY = c[1];
    }

    // Ignore fragments wholly above vehicle height band or sunk below ground
    if (minY >= VEHICLE_BAND_MAX_Y || maxY <= VEHICLE_BAND_MIN_Y + 0.05) {
      continue;
    }

    const clippedPts: [number, number][] = [];
    for (const c of corners) {
      if (c[1] >= VEHICLE_BAND_MIN_Y && c[1] <= VEHICLE_BAND_MAX_Y) {
        clippedPts.push([Number(c[0].toFixed(3)), Number(c[2].toFixed(3))]);
      }
    }
    // Add plane intersection points along edges crossing 0 m or 4.5 m
    for (const [i, j] of edges) {
      const a = corners[i];
      const b = corners[j];
      for (const yPlane of [VEHICLE_BAND_MIN_Y, VEHICLE_BAND_MAX_Y]) {
        if ((a[1] < yPlane && b[1] > yPlane) || (b[1] < yPlane && a[1] > yPlane)) {
          const t = (yPlane - a[1]) / (b[1] - a[1]);
          clippedPts.push([Number((a[0] + (b[0] - a[0]) * t).toFixed(3)), Number((a[2] + (b[2] - a[2]) * t).toFixed(3))]);
        }
      }
    }

    if (clippedPts.length < 3) continue;
    const hull = convexHull2D(clippedPts);
    if (hull.length < 3) continue;
    const closed: [number, number][] = [...hull, hull[0]];
    out.push({
      type: 'Polygon',
      coordinates: [closed],
      minY: Number(minY.toFixed(2)),
      maxY: Number(maxY.toFixed(2)),
      fragmentId: item.id,
    });
  }
  return out;
}
