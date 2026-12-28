import * as THREE from 'three';
import type { GlbVehicleKey } from '../response/glbVehicles';

export interface RoadEdge {
  id: number;
  pts: THREE.Vector2[];
  cum: number[];
  total: number;
  oneway: boolean;
  hw: string;
  fromNode: number;
  toNode: number;
  /** Left-hand offset magnitude in metres (0 for one-way streets so already-lane-specific geometry isn't offset twice). */
  leftOffsetM: number;
}

export interface RoadNode {
  id: number;
  x: number;
  y: number;
  outEdges: number[];
  isJunction: boolean;
}

export interface TrafficPose {
  x: number;
  y: number;
  z: number;
  headingRad: number;
  speedMps: number;
  accelMps2: number;
  braking: boolean;
  steerRad: number;
  deltaDistM: number;
}

export interface CivilianAgent {
  vehicleId: string;
  label: string;
  modelKey: GlbVehicleKey;
  edgeId: number;
  distM: number;
  speedMps: number;
  cruiseMps: number;
  accelMps2: number;
  lengthM: number;
  maxAccel: number;
  maxBrake: number;
  pose: TrafficPose;
  stoppedAtHazard: boolean;
  waitingAtJunction: boolean;
  queueing: boolean;
  reservedNodeId: number | null;
  /** Dynamic diversion tracking (zero teleportation; cooldown prevents thrashing!) */
  diverted: boolean;
  rerouteCount: number;
  lastRerouteTimeS: number;
  assignedRouteId: string | null;
  assignedRoutePts: THREE.Vector2[] | null;
  assignedRouteCum: number[] | null;
  assignedRouteTotal: number;
  assignedRouteDistM: number;
  assignedRouteColor: string | null;
  noRouteAvailable: boolean;
}

export function wrapAngleRad(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  const diff = wrapAngleRad(target - current);
  const t = 1 - Math.exp(-lambda * Math.max(0, dt));
  return wrapAngleRad(current + diff * t);
}

/**
 * Sample polyline position & smoothed forward tangent heading (yaw around +Z,
 * where local +Y is forward). Uses a short forward lookahead chord to smooth
 * vertices across 359°/0° without snapping.
 */
export function samplePolylinePose(
  pts: THREE.Vector2[],
  cum: number[],
  total: number,
  targetDist: number,
  lookAheadM = 4.5,
): { x: number; y: number; headingRad: number; turnAheadRad: number } {
  if (pts.length === 0) return { x: 0, y: 0, headingRad: 0, turnAheadRad: 0 };
  if (pts.length === 1 || total <= 1e-4) {
    return { x: pts[0].x, y: pts[0].y, headingRad: 0, turnAheadRad: 0 };
  }

  const evalPt = (d: number): { x: number; y: number; segIdx: number } => {
    const clamped = Math.max(0, Math.min(total, d));
    let lo = 0;
    let hi = cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid + 1] < clamped) lo = mid + 1;
      else hi = mid;
    }
    const segLen = Math.max(1e-6, cum[lo + 1] - cum[lo]);
    const t = (clamped - cum[lo]) / segLen;
    const a = pts[lo];
    const b = pts[lo + 1];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, segIdx: lo };
  };

  const p0 = evalPt(targetDist);
  const pBack = evalPt(Math.max(0, targetDist - 1.5));
  const pFwd = evalPt(Math.min(total, targetDist + lookAheadM));
  const dx = pFwd.x - pBack.x;
  const dy = pFwd.y - pBack.y;
  const headingRad = Math.hypot(dx, dy) > 1e-3 ? Math.atan2(-dx, dy) : 0;

  // Measure upcoming curvature ~10–18 m ahead for proactive turn braking
  const pA = evalPt(Math.min(total, targetDist + 6));
  const pB = evalPt(Math.min(total, targetDist + 16));
  const pC = evalPt(Math.min(total, targetDist + 24));
  const h1 = Math.hypot(pB.x - pA.x, pB.y - pA.y) > 0.5 ? Math.atan2(-(pB.x - pA.x), pB.y - pA.y) : headingRad;
  const h2 = Math.hypot(pC.x - pB.x, pC.y - pB.y) > 0.5 ? Math.atan2(-(pC.x - pB.x), pC.y - pB.y) : h1;
  const turnAheadRad = Math.max(Math.abs(wrapAngleRad(h1 - headingRad)), Math.abs(wrapAngleRad(h2 - h1)));

  return { x: p0.x, y: p0.y, headingRad, turnAheadRad };
}

function laneOffsetForRoad(hw: string, oneway: boolean): number {
  if (oneway) return 0; // Never offset already one-way / lane-specific geometry twice!
  if (hw.startsWith('trunk') || hw.startsWith('primary')) return 2.25;
  if (hw.startsWith('secondary')) return 1.95;
  if (hw.startsWith('tertiary')) return 1.65;
  return 1.35;
}

const CIV_KEYS: GlbVehicleKey[] = ['sedan', 'suv', 'taxi', 'van'];
const CIV_LABELS: Record<GlbVehicleKey, string> = {
  sedan: 'Sedan',
  suv: 'SUV',
  taxi: 'Taxi',
  van: 'Van',
  ambulance: 'Ambulance',
  firetruck: 'Fire Engine',
  police: 'Police',
};
const CIV_LENGTHS: Record<GlbVehicleKey, number> = {
  sedan: 4.45,
  suv: 4.65,
  taxi: 4.35,
  van: 4.95,
  ambulance: 6.0,
  firetruck: 8.6,
  police: 4.8,
};

function pointInAnyPoly(x: number, y: number, polys: [number, number][][]): boolean {
  for (let p = 0; p < polys.length; p++) {
    const ring = polys[p];
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) {
        inside = !inside;
      }
    }
    if (inside) return true;
  }
  return false;
}

function distToAnyClosedSeg(px: number, py: number, segs: [number, number, number, number][]): number {
  let minD = Infinity;
  for (let i = 0; i < segs.length; i++) {
    const [ax, ay, bx, by] = segs[i];
    const abx = bx - ax;
    const aby = by - ay;
    const u = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / Math.max(1e-4, abx * abx + aby * aby)));
    const d = Math.hypot(px - (ax + u * abx), py - (ay + u * aby));
    if (d < minD) minD = d;
  }
  return minD;
}

export interface RoadGraph {
  nodes: RoadNode[];
  edges: RoadEdge[];
}

/** Build a connected directed road graph (Indian left-hand traffic) from traffic_lanes.json. */
export function buildTrafficGraph(
  rawLanes: { pts: THREE.Vector2[]; cum: number[]; total: number; oneway: boolean; hw: string }[],
): RoadGraph {
  const nodes: RoadNode[] = [];
  const edges: RoadEdge[] = [];
  const bucketSize = 10;
  const buckets = new Map<string, number[]>();

  const getOrCreateNode = (x: number, y: number): number => {
    const bx = Math.floor(x / bucketSize);
    const by = Math.floor(y / bucketSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets.get(`${bx + dx},${by + dy}`);
        if (!list) continue;
        for (const nid of list) {
          if (Math.hypot(nodes[nid].x - x, nodes[nid].y - y) <= 9.0) {
            return nid;
          }
        }
      }
    }
    const id = nodes.length;
    nodes.push({ id, x, y, outEdges: [], isJunction: false });
    const k = `${bx},${by}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(id);
    return id;
  };

  for (const lane of rawLanes) {
    if (lane.pts.length < 2 || lane.total < 22) continue;
    const pStart = lane.pts[0];
    const pEnd = lane.pts[lane.pts.length - 1];
    const u = getOrCreateNode(pStart.x, pStart.y);
    const v = getOrCreateNode(pEnd.x, pEnd.y);
    const off = laneOffsetForRoad(lane.hw, lane.oneway);

    const fwdId = edges.length;
    edges.push({
      id: fwdId,
      pts: lane.pts,
      cum: lane.cum,
      total: lane.total,
      oneway: lane.oneway,
      hw: lane.hw,
      fromNode: u,
      toNode: v,
      leftOffsetM: off,
    });
    nodes[u].outEdges.push(fwdId);

    if (!lane.oneway) {
      const rPts = [...lane.pts].reverse();
      const rCum: number[] = [0];
      let acc = 0;
      for (let i = 1; i < rPts.length; i++) {
        acc += rPts[i].distanceTo(rPts[i - 1]);
        rCum.push(acc);
      }
      const revId = edges.length;
      edges.push({
        id: revId,
        pts: rPts,
        cum: rCum,
        total: acc,
        oneway: false,
        hw: lane.hw,
        fromNode: v,
        toNode: u,
        leftOffsetM: off,
      });
      nodes[v].outEdges.push(revId);
    }
  }

  for (const nd of nodes) {
    nd.isJunction = nd.outEdges.length >= 3;
  }

  return { nodes, edges };
}

interface Reservation {
  vehicleId: string;
  untilTimeS: number;
}

export class RealisticTrafficEngine {
  public graph: RoadGraph = { nodes: [], edges: [] };
  public agents: CivilianAgent[] = [];
  private reservations = new Map<number, Reservation>();
  private simTimeS = 0;
  public autoDiversion = true;
  public totalReroutes = 0;
  public liveEdgeCounts = new Map<number, number>();
  private readonly rerouteCooldownS = 10.0;

  public loadGraph(graph: RoadGraph, count = 42): void {
    this.graph = graph;
    this.agents = [];
    this.reservations.clear();
    if (!graph.edges.length) return;

    // Prioritize arterial roads inside central Panjim district (<950 m from origin)
    // so civilian GLB traffic stays surrounded by buildings, facilities & active routes!
    const ranked = graph.edges
      .map((e, i) => {
        const mid = e.pts[Math.floor(e.pts.length * 0.5)];
        const distFromCenter = Math.hypot(mid.x, mid.y);
        const insideDistrict = distFromCenter < 950;
        const hwBonus = e.hw.startsWith('primary') ? 320 : e.hw.startsWith('secondary') ? 220 : e.hw.startsWith('tertiary') ? 120 : 0;
        return {
          i,
          distFromCenter,
          score: (insideDistrict ? 2000 : 0) + Math.min(450, e.total) + hwBonus - distFromCenter * 0.4,
        };
      })
      .sort((a, b) => b.score - a.score);

    const centralPool = ranked.filter((r) => r.distFromCenter < 950);
    const pool = centralPool.length >= 16 ? centralPool : ranked;

    const n = Math.min(count, Math.max(12, pool.length));
    for (let k = 0; k < n; k++) {
      const edgeIdx = pool[(k * 2) % pool.length].i;
      const edge = graph.edges[edgeIdx];
      const modelKey = CIV_KEYS[k % CIV_KEYS.length];
      const startDist = edge.total * (((k * 0.29) % 0.72) + 0.14);
      const sampled = samplePolylinePose(edge.pts, edge.cum, edge.total, startDist);
      const lx = -Math.cos(sampled.headingRad) * edge.leftOffsetM;
      const ly = -Math.sin(sampled.headingRad) * edge.leftOffsetM;
      const cruiseBase = modelKey === 'van' ? 8.2 : modelKey === 'suv' ? 9.8 : 10.6;

      this.agents.push({
        vehicleId: `CIV-${String(k + 1).padStart(3, '0')}`,
        label: `${CIV_LABELS[modelKey]} ${k + 1}`,
        modelKey,
        edgeId: edge.id,
        distM: startDist,
        speedMps: cruiseBase * 0.65,
        cruiseMps: cruiseBase + (k % 5) * 0.7,
        accelMps2: 0,
        lengthM: CIV_LENGTHS[modelKey],
        maxAccel: modelKey === 'van' ? 2.1 : 2.9,
        maxBrake: modelKey === 'van' ? 4.2 : 5.2,
        stoppedAtHazard: false,
        waitingAtJunction: false,
        queueing: false,
        reservedNodeId: null,
        diverted: false,
        rerouteCount: 0,
        lastRerouteTimeS: -999,
        assignedRouteId: null,
        assignedRoutePts: null,
        assignedRouteCum: null,
        assignedRouteTotal: 0,
        assignedRouteDistM: 0,
        assignedRouteColor: null,
        noRouteAvailable: false,
        pose: {
          x: sampled.x + lx,
          y: sampled.y + ly,
          z: 0.06,
          headingRad: sampled.headingRad,
          speedMps: cruiseBase * 0.65,
          accelMps2: 0,
          braking: false,
          steerRad: 0,
          deltaDistM: 0,
        },
      });
    }
  }

  /**
   * Assign backend-calculated alternative route polylines across a subset of civilian
   * vehicles (preserving current positions — smoothly transitioning onto the nearest point
   * on the selected corridor without teleporting across buildings!).
   */
  public applyDiversionRoutes(
    routes: { routeId: string; color: string; pts: THREE.Vector2[]; cum: number[]; total: number; sharePct: number }[],
  ): number {
    if (!routes.length || !this.agents.length) return 0;
    let assigned = 0;
    // Pick up to ~half of civilian fleet closest to each route corridor, weighted by sharePct
    const pool = this.agents.slice(0, Math.min(this.agents.length, 24));
    let cursor = 0;
    for (const rt of routes) {
      if (rt.pts.length < 2 || rt.total < 20) continue;
      const quota = Math.max(1, Math.round((pool.length * Math.max(15, rt.sharePct)) / 100));
      for (let q = 0; q < quota && cursor < pool.length; q++, cursor++) {
        const ag = pool[cursor];
        // Find closest vertex along this route only if reasonably close (<280 m) so vehicles never teleport!
        let bestIdx = 0;
        let bestD = Infinity;
        for (let i = 0; i < rt.pts.length; i++) {
          const d = Math.hypot(rt.pts[i].x - ag.pose.x, rt.pts[i].y - ag.pose.y);
          if (d < bestD) {
            bestD = d;
            bestIdx = i;
          }
        }
        if (bestD > 320) continue;
        ag.assignedRouteId = rt.routeId;
        ag.assignedRoutePts = rt.pts;
        ag.assignedRouteCum = rt.cum;
        ag.assignedRouteTotal = rt.total;
        ag.assignedRouteDistM = rt.cum[bestIdx] || 0;
        ag.assignedRouteColor = rt.color;
        ag.diverted = true;
        ag.noRouteAvailable = false;
        ag.rerouteCount++;
        ag.lastRerouteTimeS = this.simTimeS;
        this.totalReroutes++;
        assigned++;
      }
    }
    return assigned;
  }

  public clearDiversionRoutes(): void {
    for (const ag of this.agents) {
      ag.assignedRouteId = null;
      ag.assignedRoutePts = null;
      ag.assignedRouteCum = null;
      ag.assignedRouteTotal = 0;
      ag.assignedRouteDistM = 0;
      ag.assignedRouteColor = null;
      ag.diverted = false;
      ag.noRouteAvailable = false;
    }
  }

  public getLiveTrafficStats(): {
    activeVehicles: number;
    vehiclesRerouted: number;
    noRouteCount: number;
    avgSpeedKmh: number;
    roadsOverCapacity: number;
  } {
    let sumSpd = 0;
    let rerouted = 0;
    let noRoute = 0;
    for (const ag of this.agents) {
      sumSpd += ag.pose.speedMps * 3.6;
      if (ag.diverted || ag.rerouteCount > 0) rerouted++;
      if (ag.noRouteAvailable) noRoute++;
    }
    let overCap = 0;
    for (const [, cnt] of this.liveEdgeCounts.entries()) {
      if (cnt >= 3) overCap++;
    }
    return {
      activeVehicles: this.agents.length,
      vehiclesRerouted: Math.max(rerouted, this.totalReroutes),
      noRouteCount: noRoute,
      avgSpeedKmh: this.agents.length ? Math.round(sumSpd / this.agents.length) : 0,
      roadsOverCapacity: overCap,
    };
  }

  /** Step all civilian agents with car-following queues, intersection reservations, turn slowing, hazard diversion & cooldowns. */
  public step(
    dt: number,
    floodPolysM: [number, number][][],
    closedSegsM: [number, number, number, number][],
    emergencyPositions: { x: number; y: number; headingRad: number; lengthM: number }[],
    congestedSegsM: [number, number, number, number][] = [],
  ): void {
    const stepDt = Math.min(0.08, Math.max(0.001, dt));
    this.simTimeS += stepDt;

    // Expire old intersection reservations
    for (const [nid, res] of this.reservations.entries()) {
      if (res.untilTimeS < this.simTimeS) {
        this.reservations.delete(nid);
      }
    }

    // Group agents by edge for O(N) same-lane car-following queue & live capacity counts
    const byEdge = new Map<number, CivilianAgent[]>();
    this.liveEdgeCounts.clear();
    for (const ag of this.agents) {
      if (ag.assignedRoutePts) continue;
      if (!byEdge.has(ag.edgeId)) byEdge.set(ag.edgeId, []);
      byEdge.get(ag.edgeId)!.push(ag);
      this.liveEdgeCounts.set(ag.edgeId, (this.liveEdgeCounts.get(ag.edgeId) || 0) + 1);
    }
    for (const list of byEdge.values()) {
      list.sort((a, b) => b.distM - a.distM); // leader first
    }

    const hasHazards = floodPolysM.length > 0 || closedSegsM.length > 0;
    const hasCongestion = congestedSegsM.length > 0;

    for (const ag of this.agents) {
      // Dedicated path-following branch for vehicles physically driving an assigned alternative route!
      if (ag.assignedRoutePts && ag.assignedRouteCum && ag.assignedRouteTotal > 1) {
        const sCur = samplePolylinePose(ag.assignedRoutePts, ag.assignedRouteCum, ag.assignedRouteTotal, ag.assignedRouteDistM, 5.0);
        const turnFactor = 1 - 0.58 * Math.min(1, sCur.turnAheadRad / 1.0);
        let tgtSpd = Math.max(3.2, ag.cruiseMps * turnFactor);
        // Check hazard directly ahead on assigned diversion route!
        if (hasHazards) {
          const probe = samplePolylinePose(ag.assignedRoutePts, ag.assignedRouteCum, ag.assignedRouteTotal, Math.min(ag.assignedRouteTotal, ag.assignedRouteDistM + 10));
          const blocked =
            (floodPolysM.length > 0 && pointInAnyPoly(probe.x, probe.y, floodPolysM)) ||
            (closedSegsM.length > 0 && distToAnyClosedSeg(probe.x, probe.y, closedSegsM) < 12);
          if (blocked) {
            // Secondary disaster hit this diversion route! Release back to graph search for live reroute (zero teleport!)
            tgtSpd = 0;
            ag.stoppedAtHazard = true;
            ag.noRouteAvailable = true;
            ag.assignedRoutePts = null;
            ag.assignedRouteCum = null;
            ag.assignedRouteTotal = 0;
            ag.assignedRouteId = null;
            continue;
          }
        }
        const spErr = tgtSpd - ag.speedMps;
        ag.accelMps2 = spErr >= 0 ? Math.min(ag.maxAccel, spErr * 1.6) : Math.max(-ag.maxBrake, spErr * 2.2);
        ag.speedMps = Math.max(0, ag.speedMps + ag.accelMps2 * stepDt);
        const dd = ag.speedMps * stepDt;
        ag.assignedRouteDistM += dd;
        if (ag.assignedRouteDistM >= ag.assignedRouteTotal) {
          ag.assignedRouteDistM = 0; // loop smoothly back onto alternative route demonstration
        }
        const sLive = samplePolylinePose(ag.assignedRoutePts, ag.assignedRouteCum, ag.assignedRouteTotal, ag.assignedRouteDistM, 5.0);
        const prevH = ag.pose.headingRad;
        const newH = ag.speedMps > 0.25 ? dampAngle(prevH, sLive.headingRad, 9.5, stepDt) : prevH;
        const offX = -Math.cos(newH) * 1.25;
        const offY = -Math.sin(newH) * 1.25;
        // Smooth blend from current physical pose toward diversion lane (prevents any snap/teleport!)
        const blend = 1 - Math.exp(-3.5 * stepDt);
        ag.pose = {
          x: ag.pose.x + (sLive.x + offX - ag.pose.x) * Math.max(blend, 0.25),
          y: ag.pose.y + (sLive.y + offY - ag.pose.y) * Math.max(blend, 0.25),
          z: 0.06,
          headingRad: newH,
          speedMps: ag.speedMps,
          accelMps2: ag.accelMps2,
          braking: ag.accelMps2 < -0.65 || ag.speedMps < 0.35,
          steerRad: Math.max(-0.48, Math.min(0.48, (wrapAngleRad(newH - prevH) / stepDt) * 0.42)),
          deltaDistM: dd,
        };
        ag.stoppedAtHazard = false;
        ag.noRouteAvailable = false;
        continue;
      }

      const edge = this.graph.edges[ag.edgeId];
      if (!edge) continue;

      const sampled = samplePolylinePose(edge.pts, edge.cum, edge.total, ag.distM);
      // 1. Target cruise speed capped by upcoming turn curvature & congestion on current edge
      const onCongested = hasCongestion && distToAnyClosedSeg(sampled.x, sampled.y, congestedSegsM) < 16;
      let targetSpeed = ag.cruiseMps * (1 - 0.68 * Math.min(1, sampled.turnAheadRad / 1.05));
      if (onCongested) targetSpeed *= 0.42;
      targetSpeed = Math.max(2.4, targetSpeed);

      ag.queueing = false;
      ag.waitingAtJunction = false;
      ag.stoppedAtHazard = false;
      ag.noRouteAvailable = false;

      // 2. Check leader ahead in the same lane (queue behind slower/stopped traffic)
      const laneList = byEdge.get(ag.edgeId) || [];
      const myIdx = laneList.indexOf(ag);
      if (myIdx > 0) {
        const leader = laneList[myIdx - 1];
        const gapM = leader.distM - ag.distM - (leader.lengthM * 0.5 + ag.lengthM * 0.5);
        const safeGap = 3.0 + ag.speedMps * 0.65;
        if (gapM < safeGap) {
          targetSpeed = Math.min(targetSpeed, Math.max(0, leader.speedMps * Math.max(0, (gapM - 1.4) / safeGap)));
          ag.queueing = true;
        }
      }

      // 3. Yield to nearby emergency vehicles directly ahead
      const fwdX = -Math.sin(ag.pose.headingRad);
      const fwdY = Math.cos(ag.pose.headingRad);
      for (const ev of emergencyPositions) {
        const rx = ev.x - ag.pose.x;
        const ry = ev.y - ag.pose.y;
        const along = rx * fwdX + ry * fwdY;
        const cross = Math.abs(-rx * fwdY + ry * fwdX);
        if (along > 0 && along < 14 && cross < 3.4) {
          targetSpeed = Math.min(targetSpeed, along < 7.5 ? 0 : 2.5);
          ag.queueing = true;
        }
      }

      // 4. Intersection reservation & stop-line wait before entering junction
      const distToEnd = edge.total - ag.distM;
      const endNode = this.graph.nodes[edge.toNode];
      if (endNode && endNode.isJunction && distToEnd < 18) {
        const res = this.reservations.get(endNode.id);
        if (!res || res.vehicleId === ag.vehicleId) {
          if (distToEnd < 10) {
            this.reservations.set(endNode.id, {
              vehicleId: ag.vehicleId,
              untilTimeS: this.simTimeS + 2.8,
            });
            ag.reservedNodeId = endNode.id;
          }
        } else if (distToEnd <= 9.5) {
          // Stop cleanly at stop line ~5.5 m before junction center!
          targetSpeed = distToEnd > 5.8 ? Math.min(targetSpeed, 2.2) : 0;
          ag.waitingAtJunction = true;
        }
      }

      // 5. Hazard avoidance ahead (flood polygon or closed edge) -> stop cleanly before hazard!
      if (hasHazards) {
        const probeD = Math.min(edge.total, ag.distM + Math.max(8, ag.speedMps * 1.4));
        const probe = samplePolylinePose(edge.pts, edge.cum, edge.total, probeD);
        const lxP = -Math.cos(probe.headingRad) * edge.leftOffsetM;
        const lyP = -Math.sin(probe.headingRad) * edge.leftOffsetM;
        const px = probe.x + lxP;
        const py = probe.y + lyP;
        const blockedAhead =
          (floodPolysM.length > 0 && pointInAnyPoly(px, py, floodPolysM)) ||
          (closedSegsM.length > 0 && distToAnyClosedSeg(px, py, closedSegsM) < 12);
        if (blockedAhead) {
          targetSpeed = 0;
          ag.stoppedAtHazard = true;
        }
      }

      // 6. Bounded acceleration & braking integration
      const speedErr = targetSpeed - ag.speedMps;
      const rawAccel = speedErr >= 0 ? Math.min(ag.maxAccel, speedErr * 1.4) : Math.max(-ag.maxBrake, speedErr * 2.2);
      ag.accelMps2 = rawAccel;
      ag.speedMps = Math.max(0, ag.speedMps + rawAccel * stepDt);

      const deltaDist = ag.speedMps * stepDt;
      ag.distM += deltaDist;

      // 7. Smooth transition onto next connected road edge at intersection (never teleport across buildings!)
      if (ag.distM >= edge.total) {
        const overshot = ag.distM - edge.total;
        if (ag.reservedNodeId === edge.toNode) {
          this.reservations.delete(edge.toNode);
          ag.reservedNodeId = null;
        }
        const candidates = (endNode?.outEdges || []).filter((eid) => {
          const ne = this.graph.edges[eid];
          if (!ne) return false;
          // Avoid immediate U-turn back along exact reverse segment unless dead-end
          if (ne.toNode === edge.fromNode && (endNode?.outEdges.length || 0) > 1) return false;
          if (!hasHazards) return true;
          const mid = samplePolylinePose(ne.pts, ne.cum, ne.total, ne.total * 0.5);
          if (floodPolysM.length > 0 && pointInAnyPoly(mid.x, mid.y, floodPolysM)) return false;
          if (closedSegsM.length > 0 && distToAnyClosedSeg(mid.x, mid.y, closedSegsM) < 14) return false;
          return true;
        });

        if (candidates.length > 0) {
          // Capacity-aware & cooldown-respecting redistribution across open alternative edges!
          // Never blindly pushes every vehicle onto the same road!
          const canReroute = this.autoDiversion && (this.simTimeS - ag.lastRerouteTimeS >= this.rerouteCooldownS);
          let bestEid = candidates[0];
          let bestScore = -999;
          const hashSeed = (ag.vehicleId.charCodeAt(4) + ag.vehicleId.charCodeAt(6)) % candidates.length;
          for (let ci = 0; ci < candidates.length; ci++) {
            const eid = candidates[ci];
            const ne = this.graph.edges[eid];
            const ns = samplePolylinePose(ne.pts, ne.cum, ne.total, Math.min(ne.total, 4));
            const align = Math.cos(wrapAngleRad(ns.headingRad - sampled.headingRad));
            const load = this.liveEdgeCounts.get(eid) || 0;
            const congPen = hasCongestion && distToAnyClosedSeg(ns.x, ns.y, congestedSegsM) < 18 ? 1.8 : 0;
            // Spread load by penalizing busy edges & rewarding remaining capacity
            const score = align - load * 0.55 - congPen + (ci === hashSeed ? 0.35 : 0);
            if (score > bestScore) {
              bestScore = score;
              bestEid = eid;
            }
          }
          if (bestEid !== candidates[0] && canReroute) {
            ag.diverted = true;
            ag.rerouteCount++;
            ag.lastRerouteTimeS = this.simTimeS;
            this.totalReroutes++;
          }
          ag.edgeId = bestEid;
          ag.distM = Math.min(this.graph.edges[bestEid].total * 0.5, overshot);
        } else if (endNode?.outEdges.length) {
          const fallback = endNode.outEdges[0];
          const fbEdge = this.graph.edges[fallback];
          const fbMid = samplePolylinePose(fbEdge.pts, fbEdge.cum, fbEdge.total, fbEdge.total * 0.5);
          const fbBlocked =
            hasHazards &&
            ((floodPolysM.length > 0 && pointInAnyPoly(fbMid.x, fbMid.y, floodPolysM)) ||
              (closedSegsM.length > 0 && distToAnyClosedSeg(fbMid.x, fbMid.y, closedSegsM) < 14));
          if (fbBlocked) {
            ag.distM = edge.total - 0.5;
            ag.speedMps = 0;
            ag.stoppedAtHazard = true;
            ag.noRouteAvailable = true;
          } else {
            ag.edgeId = fallback;
            ag.distM = 0.2;
          }
        } else {
          // Completely isolated / dead-end holding position -> NO ROUTE AVAILABLE
          ag.distM = Math.max(0, edge.total - 0.5);
          ag.speedMps = 0;
          ag.noRouteAvailable = true;
        }
      }

      // 8. Re-sample final left-hand world pose + damped heading + steering angle
      const curEdge = this.graph.edges[ag.edgeId];
      const curSample = samplePolylinePose(curEdge.pts, curEdge.cum, curEdge.total, ag.distM);
      const prevHeading = ag.pose.headingRad;
      const newHeading =
        ag.speedMps > 0.25 ? dampAngle(prevHeading, curSample.headingRad, 9.5, stepDt) : prevHeading;
      const yawDelta = wrapAngleRad(newHeading - prevHeading);
      const yawRate = yawDelta / stepDt;

      // Indian left-hand lane offset: (-cos(heading), -sin(heading)) = LEFT vector when +Y is forward!
      const offX = -Math.cos(newHeading) * curEdge.leftOffsetM;
      const offY = -Math.sin(newHeading) * curEdge.leftOffsetM;

      ag.pose = {
        x: curSample.x + offX,
        y: curSample.y + offY,
        z: 0.06,
        headingRad: newHeading,
        speedMps: ag.speedMps,
        accelMps2: ag.accelMps2,
        braking: ag.accelMps2 < -0.7 || ag.speedMps < 0.35,
        steerRad: Math.max(-0.48, Math.min(0.48, yawRate * 0.42)),
        deltaDistM: deltaDist,
      };
    }
  }
}
