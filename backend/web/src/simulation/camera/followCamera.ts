import * as maplibregl from 'maplibre-gl';
import type { LonLat } from '../../types';
import { dampAngle, wrapAngleRad } from '../traffic/trafficEngine';

export interface FollowPose {
  vehicleId: string;
  label: string;
  x: number;
  y: number;
  z: number;
  headingRad: number;
  speedMps: number;
  lengthM: number;
  heightM: number;
  isHeavy: boolean;
  statusText?: string;
  color?: string;
}

interface SavedFreeCamera {
  center: LonLat;
  zoom: number;
  pitch: number;
  bearing: number;
}

interface BuildingFootprint {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  height: number;
  ring: [number, number][];
}

function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  r: BuildingFootprint,
): number | null {
  // Liang-Barsky parametric segment clip against AABB returning earliest hit t in [0, 1]
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const checks: [number, number][] = [
    [-dx, ax - r.minX],
    [dx, r.maxX - ax],
    [-dy, ay - r.minY],
    [dy, r.maxY - ay],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1 ? t0 : null;
}

/**
 * Single authoritative third-person chase camera controller shared by the 3D scene,
 * map selection, and every fleet card.
 *
 * Uses MapLibre's native FreeCameraOptions API so 3D buildings, roads, facility markers
 * and GLB vehicles stay 100% projection-synced with zero pitch clamping or overhead hacks.
 */
export class FollowCameraController {
  private followedVehicleId: string | null = null;
  private savedFreePose: SavedFreeCamera | null = null;
  private transitionElapsed = 0;
  private readonly transitionDuration = 0.8; // ~0.8s smooth transition into chase view
  private startView: SavedFreeCamera | null = null;
  private smoothedHeading = 0;
  private smoothedVehX = 0;
  private smoothedVehY = 0;
  private smoothedVehZ = 0;
  private smoothedCamX = 0;
  private smoothedCamY = 0;
  private smoothedCamZ = 6;
  private initializedPose = false;
  private buildings: BuildingFootprint[] = [];
  private controlsDisabled = false;

  public get activeVehicleId(): string | null {
    return this.followedVehicleId;
  }

  public setBuildingFootprints(
    geojson: { features?: { properties?: { height?: number }; geometry?: { type?: string; coordinates?: any } }[] },
    toM: (lon: number, lat: number) => [number, number],
  ): void {
    const out: BuildingFootprint[] = [];
    for (const f of geojson.features || []) {
      const h = Number(f.properties?.height ?? 8);
      if (h < 3.5) continue;
      const g = f.geometry;
      if (!g || g.type !== 'Polygon' || !g.coordinates?.[0]) continue;
      const ring: [number, number][] = g.coordinates[0].map((c: [number, number]) => toM(c[0], c[1]));
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      out.push({ minX, maxX, minY, maxY, height: h, ring });
    }
    this.buildings = out;
  }

  /**
   * Begin or switch following a unique vehicleId.
   * Saves the original free-camera pose ONLY on the very first follow.
   * Switching targets cancels any old transition immediately.
   */
  public follow(map: maplibregl.Map, vehicleId: string): void {
    const isFirstFollow = this.followedVehicleId === null;
    if (isFirstFollow) {
      const c = map.getCenter();
      this.savedFreePose = {
        center: [c.lng, c.lat],
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      };
    }

    // Capture current camera pose for smooth ~0.8s entry transition
    const c = map.getCenter();
    this.startView = {
      center: [c.lng, c.lat],
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
    };

    this.followedVehicleId = vehicleId;
    this.transitionElapsed = 0;
    this.initializedPose = false;

    if (!this.controlsDisabled) {
      map.dragPan.disable();
      map.dragRotate.disable();
      map.scrollZoom.disable();
      map.doubleClickZoom.disable();
      this.controlsDisabled = true;
    }
  }

  /** Snap smoothing state immediately (used on timeline seek or jump). */
  public snap(): void {
    this.initializedPose = false;
    this.transitionElapsed = this.transitionDuration;
    this.startView = null;
  }

  /**
   * Release chase camera, restore original free-camera pose & manual orbit controls.
   * Does NOT affect the vehicle's mission status!
   */
  public release(map: maplibregl.Map | null, restorePose = true): void {
    const saved = this.savedFreePose;
    this.followedVehicleId = null;
    this.savedFreePose = null;
    this.startView = null;
    this.initializedPose = false;

    if (map && this.controlsDisabled) {
      try {
        map.dragPan.enable();
        map.dragRotate.enable();
        map.scrollZoom.enable();
        map.doubleClickZoom.enable();
      } catch {
        /* map already disposed */
      }
      this.controlsDisabled = false;
    }

    if (map && restorePose && saved) {
      try {
        map.easeTo({
          center: saved.center,
          zoom: saved.zoom,
          pitch: saved.pitch,
          bearing: saved.bearing,
          duration: 650,
        });
      } catch {
        /* ignore during unmount */
      }
    }
  }

  /** Compute wall-safe chase camera offset pulling forward or elevating over obstacles. */
  private resolveCollisionFreeCam(
    vx: number,
    vy: number,
    vz: number,
    rawCamX: number,
    rawCamY: number,
    rawCamZ: number,
  ): [number, number, number] {
    if (!this.buildings.length) return [rawCamX, rawCamY, rawCamZ];
    let bestT = 1.0;
    let maxHitH = 0;

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.height < rawCamZ - 1.0) continue;
      // Fast coarse reject
      const t = segmentIntersectsRect(vx, vy, rawCamX, rawCamY, b);
      if (t !== null && t > 0.08 && t < bestT) {
        bestT = t;
        maxHitH = Math.max(maxHitH, b.height);
      }
    }

    if (bestT < 0.999) {
      const safeT = Math.max(0.38, bestT - 0.14);
      const adjX = vx + (rawCamX - vx) * safeT;
      const adjY = vy + (rawCamY - vy) * safeT;
      // Slightly lift if building sits right behind the vehicle so car stays in lower center
      const lift = bestT < 0.55 ? Math.min(8.0, (maxHitH - vz) * 0.25 + 2.2) : 1.0;
      return [adjX, adjY, rawCamZ + lift];
    }
    return [rawCamX, rawCamY, rawCamZ];
  }

  /**
   * Update the MapLibre FreeCamera every frame AFTER vehicles have stepped.
   * Preserves heading at zero speed, stays attached on sharp turns, stops & reroutes.
   */
  public update(
    map: maplibregl.Map,
    pose: FollowPose,
    dt: number,
    toLngLat: (x: number, y: number) => LonLat,
  ): void {
    if (!this.followedVehicleId || this.followedVehicleId !== pose.vehicleId) return;
    const stepDt = Math.min(0.1, Math.max(0.001, dt));

    // Driving-simulator framing tuned from actual model bounding size so the entire
    // vehicle sits clearly in the lower centre with plenty of road & skyline ahead.
    const sizeScale = pose.isHeavy
      ? Math.max(0.95, Math.min(1.2, pose.lengthM / 8.6))
      : Math.max(0.92, Math.min(1.2, pose.lengthM / 4.6));
    const backDist = (pose.isHeavy ? 20.0 : 14.5) * sizeScale;
    const upHeight = (pose.isHeavy ? 8.2 : 6.0) * sizeScale;
    const lookAhead = (pose.isHeavy ? 10.5 : 8.5) * sizeScale;
    const aimHeight = pose.isHeavy ? 1.8 : 1.1;

    if (!this.initializedPose) {
      this.smoothedHeading = pose.headingRad;
      this.smoothedVehX = pose.x;
      this.smoothedVehY = pose.y;
      this.smoothedVehZ = pose.z;
      const fwdX = -Math.sin(pose.headingRad);
      const fwdY = Math.cos(pose.headingRad);
      this.smoothedCamX = pose.x - fwdX * backDist;
      this.smoothedCamY = pose.y - fwdY * backDist;
      this.smoothedCamZ = pose.z + upHeight;
      this.initializedPose = true;
    } else {
      // Preserve heading at zero speed so stops never whip the camera!
      if (pose.speedMps > 0.25) {
        this.smoothedHeading = dampAngle(this.smoothedHeading, pose.headingRad, 9.5, stepDt);
      }
      const posAlpha = 1 - Math.exp(-14.0 * stepDt);
      this.smoothedVehX += (pose.x - this.smoothedVehX) * posAlpha;
      this.smoothedVehY += (pose.y - this.smoothedVehY) * posAlpha;
      this.smoothedVehZ += (pose.z - this.smoothedVehZ) * posAlpha;
    }

    const fwdX = -Math.sin(this.smoothedHeading);
    const fwdY = Math.cos(this.smoothedHeading);
    const desiredCamX = this.smoothedVehX - fwdX * backDist;
    const desiredCamY = this.smoothedVehY - fwdY * backDist;
    const desiredCamZ = this.smoothedVehZ + upHeight;

    const [safeCamX, safeCamY, safeCamZ] = this.resolveCollisionFreeCam(
      this.smoothedVehX,
      this.smoothedVehY,
      this.smoothedVehZ,
      desiredCamX,
      desiredCamY,
      desiredCamZ,
    );

    const camAlpha = 1 - Math.exp(-10.5 * stepDt);
    this.smoothedCamX += (safeCamX - this.smoothedCamX) * camAlpha;
    this.smoothedCamY += (safeCamY - this.smoothedCamY) * camAlpha;
    this.smoothedCamZ += (safeCamZ - this.smoothedCamZ) * camAlpha;

    // Look point 8–11 m ahead so vehicle sits cleanly in the lower center of the viewport
    const targetX = this.smoothedVehX + fwdX * lookAhead;
    const targetY = this.smoothedVehY + fwdY * lookAhead;
    const targetZ = this.smoothedVehZ + aimHeight;

    const dx = targetX - this.smoothedCamX;
    const dy = targetY - this.smoothedCamY;
    const dz = Math.max(0.8, this.smoothedCamZ - targetZ);
    const horizDist = Math.max(1.0, Math.hypot(dx, dy));
    const distM = Math.max(8.0, Math.hypot(horizDist, dz));

    const lookLngLat = toLngLat(targetX, targetY);
    const destPitch = Math.max(18, Math.min(76.5, (Math.atan2(horizDist, dz) * 180) / Math.PI));
    const destBearing = (Math.atan2(dx, dy) * 180) / Math.PI;

    // Exact MapLibre v6 zoom matching true camera-to-target distance in metres (512px tile scale)
    const canvasH = map.getCanvas()?.clientHeight || 720;
    const fovDeg = typeof map.getVerticalFieldOfView === 'function' ? map.getVerticalFieldOfView() : 36.87;
    const fovRad = (fovDeg * Math.PI) / 180;
    const camToCenterPx = (canvasH * 0.5) / Math.max(0.05, Math.tan(fovRad * 0.5));
    const mPerPxZ0 = 78271.51696 * Math.cos((lookLngLat[1] * Math.PI) / 180);
    const destZoom = Math.max(14, Math.min(20.95, Math.log2((mPerPxZ0 * camToCenterPx) / distM)));

    let finalCenter: LonLat = lookLngLat;
    let finalZoom = destZoom;
    let finalPitch = destPitch;
    let finalBearing = destBearing;

    if (this.transitionElapsed < this.transitionDuration && this.startView) {
      this.transitionElapsed += stepDt;
      const u = Math.min(1, this.transitionElapsed / this.transitionDuration);
      const ease = 1 - Math.pow(1 - u, 3);
      finalCenter = [
        this.startView.center[0] + (lookLngLat[0] - this.startView.center[0]) * ease,
        this.startView.center[1] + (lookLngLat[1] - this.startView.center[1]) * ease,
      ];
      finalZoom = this.startView.zoom + (destZoom - this.startView.zoom) * ease;
      finalPitch = this.startView.pitch + (destPitch - this.startView.pitch) * ease;
      // Shortest-angle wrap across -180/+180 deg!
      let bDiff = ((destBearing - this.startView.bearing + 540) % 360) - 180;
      finalBearing = this.startView.bearing + bDiff * ease;
    }

    map.jumpTo({
      center: finalCenter,
      zoom: finalZoom,
      pitch: finalPitch,
      bearing: finalBearing,
    });
  }

  /** Helper for inspecting angular wrap continuity in unit checks. */
  public static debugHeadingDiff(a: number, b: number): number {
    return wrapAngleRad(a - b);
  }
}
