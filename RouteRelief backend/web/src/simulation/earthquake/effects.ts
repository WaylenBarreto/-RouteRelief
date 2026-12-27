import * as THREE from 'three';

interface DustParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  maxRadius: number;
}

/**
 * Render-only seismic effects:
 * - Multi-layer billowing dust plumes fading over 3–6 seconds
 * - Permanent scattered micro-rubble boulders/shards resting on the ground
 * - Expanding P-wave & S-wave seismic ground shock rings from the epicenter
 *
 * Strictly cosmetic — never fed into backend road obstruction calculations.
 */
export class DustEffectSystem {
  readonly group: THREE.Group;
  private readonly particles: DustParticle[] = [];
  private readonly maxParticles = 320;
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dustGeo: THREE.IcosahedronGeometry;
  private readonly dustMat: THREE.MeshBasicMaterial;

  // Permanent scattered micro-rubble shards around collapse footprint
  private readonly maxMicro = 180;
  private microCount = 0;
  private readonly microMesh: THREE.InstancedMesh;
  private readonly microGeo: THREE.DodecahedronGeometry;
  private readonly microMat: THREE.MeshStandardMaterial;

  // Seismic expanding P/S wave rings
  private readonly rings: ShockRing[] = [];
  private readonly ringGeo: THREE.RingGeometry;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler();

  constructor() {
    this.group = new THREE.Group();

    this.dustGeo = new THREE.IcosahedronGeometry(1.0, 1);
    this.dustMat = new THREE.MeshBasicMaterial({
      color: 0xb5c2cb,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.dustMesh = new THREE.InstancedMesh(this.dustGeo, this.dustMat, this.maxParticles);
    this.dustMesh.count = 0;
    this.dustMesh.frustumCulled = false;

    this.microGeo = new THREE.DodecahedronGeometry(0.9, 0);
    this.microMat = new THREE.MeshStandardMaterial({
      color: 0x627480,
      roughness: 0.88,
      metalness: 0.12,
      emissive: 0x101c24,
      emissiveIntensity: 0.4,
      side: THREE.DoubleSide,
    });
    this.microMesh = new THREE.InstancedMesh(this.microGeo, this.microMat, this.maxMicro);
    this.microMesh.count = 0;
    this.microMesh.frustumCulled = false;

    this.ringGeo = new THREE.RingGeometry(0.86, 1.0, 48);
    this.ringGeo.rotateX(-Math.PI / 2);

    this.group.add(this.dustMesh, this.microMesh);
  }

  emitBurst(x: number, y: number, z: number, count = 14, spread = 4.5): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.maxParticles) break;
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 11.0;
      this.particles.push({
        x: x + (Math.random() - 0.5) * spread,
        y: Math.max(0.6, y + Math.random() * 2.0),
        z: z + (Math.random() - 0.5) * spread,
        vx: Math.cos(a) * spd,
        vy: 1.8 + Math.random() * 6.5,
        vz: Math.sin(a) * spd,
        age: 0,
        maxAge: 3.0 + Math.random() * 3.0,
        size: 2.0 + Math.random() * 4.5,
      });
    }
  }

  scatterMicroRubble(x: number, z: number, count = 24, radius = 14): void {
    for (let i = 0; i < count; i++) {
      if (this.microCount >= this.maxMicro) break;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      const s = 0.65 + Math.random() * 1.45;
      this.tmpPos.set(x + Math.cos(a) * r, s * 0.48, z + Math.sin(a) * r);
      this.tmpEuler.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(s * (0.9 + Math.random() * 0.6), s * (0.55 + Math.random() * 0.45), s * (0.9 + Math.random() * 0.6));
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.microMesh.setMatrixAt(this.microCount++, this.tmpMat);
    }
    this.microMesh.count = this.microCount;
    this.microMesh.instanceMatrix.needsUpdate = true;
  }

  emitShockRing(x: number, z: number, colorHex = 0xffaa44, maxRadius = 190, maxAge = 2.6): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(x, 0.9, z);
    this.group.add(mesh);
    this.rings.push({ mesh, age: 0, maxAge, maxRadius });
  }

  step(dt: number): void {
    // Dust particles
    let alive = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 0.955;
      p.vz *= 0.955;
      p.vy *= 0.945;

      const frac = p.age / p.maxAge;
      const s = p.size * (0.6 + frac * 2.4) * Math.max(0, 1 - frac * 0.55);
      this.tmpPos.set(p.x, p.y, p.z);
      this.tmpQuat.identity();
      this.tmpScale.set(s, s * 0.65, s);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.dustMesh.setMatrixAt(alive++, this.tmpMat);
    }
    this.dustMesh.count = alive;
    if (alive > 0) this.dustMesh.instanceMatrix.needsUpdate = true;
    this.dustMat.opacity = alive > 0 ? 0.30 : 0;

    // Seismic shockwave rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      if (r.age >= r.maxAge) {
        this.group.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const p = r.age / r.maxAge;
      const rad = 8 + p * r.maxRadius;
      r.mesh.scale.set(rad, 1, rad);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.8;
    }
  }

  clearEffects(): void {
    this.particles.length = 0;
    this.dustMesh.count = 0;
    this.microCount = 0;
    this.microMesh.count = 0;
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      (r.mesh.material as THREE.Material).dispose();
    }
    this.rings.length = 0;
  }

  dispose(): void {
    this.clearEffects();
    this.dustGeo.dispose();
    this.dustMat.dispose();
    this.microGeo.dispose();
    this.microMat.dispose();
    this.ringGeo.dispose();
    this.group.clear();
  }
}
