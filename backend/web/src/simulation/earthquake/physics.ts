import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { createIntactBuildingMesh, disposeBuildingMesh } from './buildingMesh';
import { DustEffectSystem } from './effects';
import { generateBuildingFragments } from './fracture';
import { extractDebrisFootprints } from './roadDebris';
import type {
  BuildingSpec,
  DebrisFootprintPayload,
  EarthquakeConfig,
  EarthquakePhase,
  EarthquakeTelemetry,
  FragmentSpec,
} from './types';

let rapierInitPromise: Promise<void> | null = null;

export function ensureRapierInit(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  return rapierInitPromise;
}

interface ActiveFragment {
  spec: FragmentSpec;
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  impactedGround: boolean;
}

interface BuildingActor {
  idx: number;
  spec: BuildingSpec;
  intactMesh: THREE.Group;
  startDelaySec: number;
  localPhase: 'waiting' | 'shaking' | 'failing' | 'collapsing';
  localElapsed: number;
  headingRad: number;
  dirX: number;
  dirZ: number;
  leanAngle: number;
  lastDustAt: number;
  spawned: boolean;
}

export interface DebrisCallback {
  (phase: 'provisional' | 'settled', footprints: DebrisFootprintPayload[], simTimeSec: number): void;
}

/**
 * Rapier 3D multi-building earthquake collapse controller running in local metric Y-up
 * coordinates (x = East, y = Up, z = South) so it matches the backend's projected CRS 1:1.
 *
 * Mount `this.root` under a parent group rotated +90 deg around X inside MapLibre's
 * (+X East, +Y North, +Z Up) scene to achieve sub-meter registration across camera angles.
 */
export class EarthquakeController {
  readonly root: THREE.Group;
  private world: RAPIER.World | null = null;
  private config: EarthquakeConfig | null = null;
  private actors: BuildingActor[] = [];
  private fragments: ActiveFragment[] = [];
  private fragmentGroup: THREE.Group;
  private dust: DustEffectSystem;

  private phase: EarthquakePhase = 'idle';
  private elapsedSec = 0;
  private firstCollapseSec: number | null = null;
  private accumulator = 0;
  private fixedDt = 1 / 60;
  private settleClock = 0;
  private lastDebrisCheckSec = 0;
  private provisionalSent = false;
  private settledSent = false;
  private lastDebrisCount = 0;
  private cameraShake: [number, number, number] = [0, 0, 0];
  private onDebris: DebrisCallback | null = null;
  private onTelemetry: ((t: EarthquakeTelemetry) => void) | null = null;
  private lastTelPushMs = 0;
  private simTimeBaseSec = 28800;

  // Shockwave emitter state (epicenter P/S waves)
  private epicenterX = 0;
  private epicenterZ = 0;
  private pWaveSent = false;
  private sWaveSent = false;
  private rWaveSent = false;

  // Reusable concrete materials / geometries for disposal
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];

  constructor() {
    this.root = new THREE.Group();
    this.fragmentGroup = new THREE.Group();
    this.dust = new DustEffectSystem();
    this.root.add(this.fragmentGroup);
    this.root.add(this.dust.group);
  }

  setCallbacks(onDebris: DebrisCallback | null, onTelemetry: ((t: EarthquakeTelemetry) => void) | null): void {
    this.onDebris = onDebris;
    this.onTelemetry = onTelemetry;
  }

  getPhase(): EarthquakePhase {
    return this.phase;
  }

  getBuildingIds(): string[] {
    return this.config?.buildings.map((b) => b.buildingId) ?? [];
  }

  getBuildingId(): string | null {
    return this.config?.buildings[0]?.buildingId ?? null;
  }

  getCollapseId(): string | null {
    return this.config?.collapseId ?? null;
  }

  getCameraShake(): [number, number, number] {
    return this.cameraShake;
  }

  private getBuildingLabel(): string {
    const bs = this.config?.buildings ?? [];
    if (!bs.length) return '';
    if (bs.length === 1) return bs[0].name;
    const zones = Array.from(new Set(bs.map((b) => b.zone || 'Panjim')));
    return `${bs.length} buildings (${zones.join(', ')})`;
  }

  private buildActors(buildings: BuildingSpec[], staggerSec: number): BuildingActor[] {
    const out: BuildingActor[] = [];
    let sx = 0;
    let sz = 0;
    buildings.forEach((spec, idx) => {
      const intact = createIntactBuildingMesh(spec);
      const [cx, cz] = spec.localCentroidXZ;
      sx += cx;
      sz += cz;
      intact.position.set(cx, 0, cz);
      this.root.add(intact);

      const headingRad = spec.suggestedCollapseHeadingRad ?? (idx * 1.1);
      out.push({
        idx,
        spec,
        intactMesh: intact,
        startDelaySec: idx * staggerSec,
        localPhase: 'waiting',
        localElapsed: 0,
        headingRad,
        dirX: Math.cos(headingRad),
        dirZ: Math.sin(headingRad),
        leanAngle: 0,
        lastDustAt: 0,
        spawned: false,
      });
    });
    if (buildings.length > 0) {
      this.epicenterX = sx / buildings.length;
      this.epicenterZ = sz / buildings.length;
    } else {
      this.epicenterX = 0;
      this.epicenterZ = 0;
    }
    return out;
  }

  async prepareAndStart(config: EarthquakeConfig, simTimeSec: number): Promise<void> {
    this.disposeWorldOnly();
    await ensureRapierInit();

    this.config = config;
    this.simTimeBaseSec = simTimeSec;
    this.elapsedSec = 0;
    this.firstCollapseSec = null;
    this.accumulator = 0;
    this.settleClock = 0;
    this.lastDebrisCheckSec = 0;
    this.provisionalSent = false;
    this.settledSent = false;
    this.lastDebrisCount = 0;
    this.cameraShake = [0, 0, 0];
    this.pWaveSent = false;
    this.sWaveSent = false;
    this.rWaveSent = false;

    const staggerSec = config.buildings.length > 1 ? 0.55 : 0;

    // 1. Create intact styled building meshes at EXACT local footprints & heights
    this.actors = this.buildActors(config.buildings, staggerSec);

    // 2. Initialize single shared Rapier 3D physics world (Y-up, gravity -9.81 m/s^2, fixed 1/60s)
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = this.fixedDt;
    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.25, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(1200, 0.25, 1200).setFriction(0.92).setRestitution(0.02), ground);
    this.world = world;

    // 3. Emit immediate P-wave shock ring from epicenter & enter shaking phase
    this.dust.emitShockRing(this.epicenterX, this.epicenterZ, 0x5ce1ff, 210, 2.2);
    this.pWaveSent = true;
    this.phase = 'shaking';
    this.pushTelemetry(true);
  }

  /**
   * Show the selected building(s) highlighted with glowing amber rims before pressing Simulate.
   */
  previewBuilding(config: EarthquakeConfig): void {
    this.disposeWorldOnly();
    this.config = config;
    this.actors = this.buildActors(config.buildings, 0);
    this.phase = 'intact';
    this.pushTelemetry(true);
  }

  private spawnFragmentsForActor(actor: BuildingActor): void {
    if (!this.world || !this.config || actor.spawned) return;
    actor.spawned = true;
    const isMulti = this.config.buildings.length > 1;
    const specs = generateBuildingFragments(
      actor.spec,
      this.config.seed + actor.idx * 31,
      this.config.severity,
      isMulti,
    );
    const [cx, cz] = actor.spec.localCentroidXZ;

    // Axis perpendicular to collapse direction in (x, z) plane so building tilts toward road
    const axis = new THREE.Vector3(actor.dirZ, 0, -actor.dirX).normalize();
    const leanQuat = new THREE.Quaternion().setFromAxisAngle(axis, actor.leanAngle);
    const basePivot = new THREE.Vector3(cx, 0, cz);

    // Billowing fracture dust plumes along base and mid-floors
    this.dust.emitBurst(cx, 2.2, cz, isMulti ? 18 : 28, 10.5);
    this.dust.emitBurst(cx, actor.spec.estimatedHeightM * 0.45, cz, isMulti ? 14 : 22, 8.5);
    this.dust.emitShockRing(cx, cz, 0xff7b29, isMulti ? 120 : 155, 2.0);

    // Hide intact building mesh atomically when switching to dynamic Rapier fragments
    actor.intactMesh.visible = false;

    for (const sp of specs) {
      const [hx, hy, hz] = sp.halfExtents;
      const off = new THREE.Vector3(sp.localOffset[0], sp.localOffset[1], sp.localOffset[2]).applyQuaternion(leanQuat);
      const pos = basePivot.clone().add(off);

      // Give dynamic velocity proportional to height so debris visibly spills onto adjacent road!
      const toppleBoost =
        3.2 +
        this.config.severity * 4.5 +
        (sp.localOffset[1] / Math.max(8, actor.spec.estimatedHeightM)) * 6.5;
      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, Math.max(hy + 0.05, pos.y), pos.z)
        .setRotation({ x: leanQuat.x, y: leanQuat.y, z: leanQuat.z, w: leanQuat.w })
        .setLinvel(actor.dirX * toppleBoost, -1.2, actor.dirZ * toppleBoost)
        .setAngvel({
          x: axis.x * (0.28 + this.config.severity * 0.35),
          y: 0,
          z: axis.z * (0.28 + this.config.severity * 0.35),
        })
        .setLinearDamping(0.28)
        .setAngularDamping(0.35)
        .setCcdEnabled(true);
      const body = this.world.createRigidBody(bodyDesc);
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setDensity(sp.density)
          .setFriction(0.88)
          .setRestitution(0.03),
        body,
      );

      const geo = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2);
      const mat = new THREE.MeshStandardMaterial({
        color: sp.colorHex,
        roughness: 0.78,
        metalness: 0.16,
        emissive: 0x0f1f2a,
        emissiveIntensity: 0.42,
        side: THREE.DoubleSide,
      });
      this.sharedGeos.push(geo);
      this.sharedMats.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.quaternion.copy(leanQuat);
      this.fragmentGroup.add(mesh);

      this.fragments.push({ spec: sp, body, mesh, impactedGround: false });
    }

    if (this.firstCollapseSec === null) {
      this.firstCollapseSec = this.elapsedSec;
    }
  }

  step(dtRaw: number): void {
    if (!this.config || this.phase === 'idle' || this.phase === 'intact' || this.phase === 'cleared') return;
    const dt = Math.min(0.05, Math.max(0, dtRaw));
    this.elapsedSec += dt;
    this.dust.step(dt);

    const isMulti = this.config.buildings.length > 1;
    const shakeDur = Math.max(1.2, this.config.durationSec);
    const failDur = 0.78;
    const lowSeverity = this.config.severity < 0.25;

    // Emit secondary S-wave & surface seismic rings at epicenter
    if (!this.pWaveSent && this.elapsedSec >= 0.05) {
      this.pWaveSent = true;
      this.dust.emitShockRing(this.epicenterX, this.epicenterZ, 0x5ce1ff, 210, 2.2);
    }
    if (!this.sWaveSent && this.elapsedSec >= 0.55) {
      this.sWaveSent = true;
      this.dust.emitShockRing(this.epicenterX, this.epicenterZ, 0xff9f1c, 250, 2.7);
    }
    if (!this.rWaveSent && this.elapsedSec >= 1.25) {
      this.rWaveSent = true;
      this.dust.emitShockRing(this.epicenterX, this.epicenterZ, 0xff4757, 290, 3.0);
    }

    let maxShakeX = 0;
    let maxShakeZ = 0;
    let anyShaking = false;
    let anyFailing = false;
    let spawnedCount = 0;

    for (const actor of this.actors) {
      const activeTime = this.elapsedSec - actor.startDelaySec;
      const [cx, cz] = actor.spec.localCentroidXZ;

      // Subtle pre-arrival ground tremor even while waiting in staggered cascade
      if (activeTime < 0) {
        const pre = 0.14 * (0.4 + this.config.severity * 0.6);
        actor.intactMesh.position.set(
          cx + Math.sin(this.elapsedSec * 25 + actor.idx) * pre,
          0,
          cz + Math.cos(this.elapsedSec * 27 + actor.idx) * pre,
        );
        anyShaking = true;
        continue;
      }

      if (actor.localPhase === 'waiting') {
        actor.localPhase = 'shaking';
        actor.localElapsed = 0;
      }

      if (actor.localPhase === 'shaking') {
        anyShaking = true;
        actor.localElapsed += dt;
        const p = Math.min(1, actor.localElapsed / shakeDur);
        const amp = (0.28 + p * 0.90) * (0.45 + this.config.severity * 0.75);
        const sx = Math.sin(this.elapsedSec * 29.0 + actor.idx * 1.7) * amp;
        const sz = Math.cos(this.elapsedSec * 33.0 + actor.idx * 2.1) * amp * 0.85;
        const tilt = Math.sin(this.elapsedSec * 11.0 + actor.idx) * (0.015 + p * 0.042) * (0.4 + this.config.severity);

        actor.intactMesh.position.set(cx + sx, 0, cz + sz);
        actor.intactMesh.rotation.set(tilt * actor.dirZ, 0, -tilt * actor.dirX);

        const rimMat = actor.intactMesh.userData.rimMat as THREE.LineBasicMaterial | undefined;
        if (rimMat) {
          rimMat.color.setHex(Math.sin(this.elapsedSec * 20 + actor.idx) > 0 ? 0xff4545 : 0xffaa00);
        }
        const wallMat = actor.intactMesh.userData.wallMat as THREE.MeshStandardMaterial | undefined;
        if (wallMat) {
          wallMat.emissiveIntensity = 0.55 + Math.sin(this.elapsedSec * 17 + actor.idx * 3) * 0.25 * p;
        }
        const crackGroup = actor.intactMesh.userData.crackGroup as THREE.Group | undefined;
        if (crackGroup && p > 0.28 && !crackGroup.visible) {
          crackGroup.visible = true;
        }

        if (Math.abs(sx) > Math.abs(maxShakeX)) maxShakeX = sx;
        if (Math.abs(sz) > Math.abs(maxShakeZ)) maxShakeZ = sz;

        if (p > 0.35 && this.elapsedSec - actor.lastDustAt >= 0.24) {
          actor.lastDustAt = this.elapsedSec;
          this.dust.emitBurst(cx, 1.8, cz, isMulti ? 3 : 5, 9.5);
        }

        if (actor.localElapsed >= shakeDur) {
          if (lowSeverity) {
            actor.localPhase = 'collapsing';
            actor.spawned = true; // no physical collapse
          } else {
            actor.localPhase = 'failing';
            actor.localElapsed = 0;
          }
        }
      } else if (actor.localPhase === 'failing') {
        anyFailing = true;
        actor.localElapsed += dt;
        const p = Math.min(1, actor.localElapsed / failDur);
        const leanAngle = p * p * (0.28 + this.config.severity * 0.24);
        actor.leanAngle = leanAngle;
        actor.intactMesh.position.set(cx, 0, cz);
        const axis = new THREE.Vector3(actor.dirZ, 0, -actor.dirX).normalize();
        actor.intactMesh.quaternion.setFromAxisAngle(axis, leanAngle);
        const crackGroup = actor.intactMesh.userData.crackGroup as THREE.Group | undefined;
        if (crackGroup) crackGroup.visible = true;
        const rimMat = actor.intactMesh.userData.rimMat as THREE.LineBasicMaterial | undefined;
        if (rimMat) rimMat.color.setHex(0xff3333);

        maxShakeX = Math.max(maxShakeX, (Math.random() - 0.5) * 0.45);
        maxShakeZ = Math.max(maxShakeZ, (Math.random() - 0.5) * 0.45);

        if (actor.localElapsed >= failDur) {
          this.spawnFragmentsForActor(actor);
          actor.localPhase = 'collapsing';
          actor.localElapsed = 0;
          this.pushTelemetry(true);
        }
      }

      if (actor.spawned) spawnedCount++;
    }

    // Apply camera shake smoothly (or keep zero if noShake enabled)
    if (this.config.noShake) {
      this.cameraShake = [0, 0, 0];
    } else if (anyShaking || anyFailing) {
      this.cameraShake = [maxShakeX * 0.62, 0, maxShakeZ * 0.62];
    } else {
      this.cameraShake = [this.cameraShake[0] * 0.88, 0, this.cameraShake[2] * 0.88];
    }

    // Low-severity shaking ends without physical rubble
    if (lowSeverity && spawnedCount === this.actors.length) {
      this.cameraShake = [0, 0, 0];
      this.phase = 'blocked';
      this.pushTelemetry(true);
      return;
    }

    // Step shared Rapier 3D world once at least one building has fractured
    if (this.world && this.fragments.length > 0 && this.phase !== 'blocked') {
      this.accumulator += dt;
      let steps = 0;
      const maxStepsPerFrame = 4;
      while (this.accumulator >= this.fixedDt && steps < maxStepsPerFrame) {
        this.world.step();
        this.accumulator -= this.fixedDt;
        steps++;
      }

      let movingCount = 0;
      for (const f of this.fragments) {
        const p = f.body.translation();
        const q = f.body.rotation();
        f.mesh.position.set(p.x, p.y, p.z);
        f.mesh.quaternion.set(q.x, q.y, q.z, q.w);

        const lv = f.body.linvel();
        const av = f.body.angvel();
        const speed = Math.hypot(lv.x, lv.y, lv.z);
        const aspd = Math.hypot(av.x, av.y, av.z);
        if (!f.body.isSleeping() && (speed > 0.35 || aspd > 0.25)) {
          movingCount++;
        }

        // Emit impact dust AND permanent cosmetic micro-rubble shards on ground strike!
        if (!f.impactedGround && p.y <= f.spec.halfExtents[1] + 0.85) {
          f.impactedGround = true;
          this.dust.emitBurst(p.x, 0.8, p.z, isMulti ? 3 : 5, 3.5);
          this.dust.scatterMicroRubble(p.x, p.z, isMulti ? 3 : 6, 7.0);
        }
      }

      const sinceCollapse = this.firstCollapseSec !== null ? this.elapsedSec - this.firstCollapseSec : 0;
      const allSpawned = spawnedCount === this.actors.length;

      // Periodically inspect actual fragment debris footprints every 220 ms
      if (this.elapsedSec - this.lastDebrisCheckSec >= 0.22) {
        this.lastDebrisCheckSec = this.elapsedSec;
        const footprints = this.computeCurrentDebris();
        this.lastDebrisCount = footprints.length;
        if (!this.provisionalSent && footprints.length >= 2 && sinceCollapse >= 0.65) {
          this.provisionalSent = true;
          this.onDebris?.('provisional', footprints, this.simTimeBaseSec + this.elapsedSec);
        }
      }

      if (allSpawned) {
        if (movingCount <= Math.max(2, Math.floor(this.fragments.length * 0.08))) {
          this.phase = 'settling';
          this.settleClock += dt;
        } else {
          this.phase = 'collapsing';
          this.settleClock = 0;
        }
      } else {
        this.phase = 'collapsing';
      }

      const maxCollapseDur = isMulti ? 8.5 : 6.5;
      if (allSpawned && ((this.phase === 'settling' && this.settleClock >= 0.85) || sinceCollapse >= maxCollapseDur)) {
        this.cameraShake = [0, 0, 0];
        const finalFootprints = this.computeCurrentDebris();
        this.lastDebrisCount = finalFootprints.length;
        if (!this.settledSent && finalFootprints.length > 0) {
          this.settledSent = true;
          this.onDebris?.('settled', finalFootprints, this.simTimeBaseSec + this.elapsedSec);
        }
        this.phase = 'blocked';
        this.pushTelemetry(true);
        return;
      }
    } else if (anyFailing) {
      this.phase = 'failing';
    } else if (anyShaking) {
      this.phase = 'shaking';
    }

    this.pushTelemetry(false);
  }

  private computeCurrentDebris(): DebrisFootprintPayload[] {
    return extractDebrisFootprints(
      this.fragments.map((f) => ({
        id: f.spec.id,
        halfExtents: f.spec.halfExtents,
        translation: f.body.translation(),
        rotation: f.body.rotation(),
      })),
    );
  }

  /** Clear debris visually after backend clearance event (keeps intact buildings absent until reset). */
  markCleared(): void {
    this.fragmentGroup.visible = false;
    this.dust.clearEffects();
    this.phase = 'cleared';
    this.cameraShake = [0, 0, 0];
    this.pushTelemetry(true);
  }

  /** Full reset: dispose Rapier world, actors, fragments, dust/micro-rubble, and restore baseline. */
  reset(): void {
    this.disposeWorldOnly();
    this.dust.clearEffects();
    this.config = null;
    this.phase = 'idle';
    this.firstCollapseSec = null;
    this.cameraShake = [0, 0, 0];
    this.provisionalSent = false;
    this.settledSent = false;
    this.lastDebrisCount = 0;
    this.pushTelemetry(true);
  }

  private disposeWorldOnly(): void {
    for (const a of this.actors) {
      this.root.remove(a.intactMesh);
      disposeBuildingMesh(a.intactMesh);
    }
    this.actors = [];
    this.fragmentGroup.visible = true;
    this.fragmentGroup.clear();
    for (const g of this.sharedGeos) g.dispose();
    for (const m of this.sharedMats) m.dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.fragments = [];
    if (this.world) {
      this.world.free();
      this.world = null;
    }
  }

  dispose(): void {
    this.disposeWorldOnly();
    this.dust.dispose();
    this.root.clear();
  }

  private pushTelemetry(force: boolean): void {
    if (!this.onTelemetry) return;
    const now = performance.now();
    if (!force && now - this.lastTelPushMs < 140) return;
    this.lastTelPushMs = now;
    const settledCount = this.fragments.filter((f) => f.body.isSleeping()).length;
    const label = this.getBuildingLabel();
    const statusMap: Record<EarthquakePhase, string> = {
      idle: 'Ready — pick a zone quake, featured building, or click any 3D building',
      intact: `Selected: ${label}`,
      shaking: `Seismic wave shaking ${label} (hypothetical)…`,
      failing: 'Structural cracks widening & lean transition…',
      collapsing: `Staggered collapse active (${this.actors.filter((a) => a.spawned).length}/${this.actors.length})…`,
      settling: 'Debris & micro-rubble settling onto streets…',
      blocked: `Rubble settled (${this.lastDebrisCount} pieces in vehicle band)`,
      cleared: 'Debris cleared (buildings remain absent until reset)',
    };
    this.onTelemetry({
      collapseId: this.config?.collapseId ?? null,
      buildingIds: this.getBuildingIds(),
      buildingLabel: label,
      phase: this.phase,
      elapsedSec: this.elapsedSec,
      fragmentCount: this.fragments.length,
      settledCount,
      provisionalSent: this.provisionalSent,
      settledSent: this.settledSent,
      debrisCount: this.lastDebrisCount,
      cameraShake: this.cameraShake,
      statusText: statusMap[this.phase],
    });
  }
}
