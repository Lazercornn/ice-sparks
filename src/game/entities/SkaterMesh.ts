import * as THREE from 'three';
import type { SkaterState } from '../../shared/types';
import { clamp, clamp01, damp } from '../../shared/math';

/**
 * Low-Poly фигурист с процедурной анимацией:
 * крен корпуса (roll), squash & stretch на прыжке/приземлении, плотная группировка при вращении в воздухе,
 * смена стиля лезвий коньков по тиру, мах руками при Sloppy и развевающийся шарф.
 */

const SCARF_SEGMENTS = 4;
const SCARF_SEG_LEN = 0.2;

export interface SkaterVisualInput {
  x: number;
  y: number;
  z: number;
  heading: number;
  spinOffset: number;
  spinVel: number;
  vx: number;
  vz: number;
  vy: number;
  speed: number;
  lean: number;
  state: SkaterState;
  carve: number;
  wobble: number;
}

export class SkaterMesh {
  readonly root = new THREE.Group();
  private readonly leanPivot = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly upper = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly bladeMaterial: THREE.MeshStandardMaterial;
  private readonly scarfTail: THREE.Mesh[] = [];
  private readonly scarfPoints: THREE.Vector3[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  readonly scarfGroup = new THREE.Group();

  private squash = 0;
  private squashVel = 0;
  private strideCycle = 0;
  private visualLean = 0;
  private time = 0;

  private readonly neck = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  constructor() {
    const jacket = this.mat(new THREE.MeshStandardMaterial({ color: '#d9434b', roughness: 0.7, flatShading: true }));
    const pants = this.mat(new THREE.MeshStandardMaterial({ color: '#27365c', roughness: 0.8, flatShading: true }));
    const skin = this.mat(new THREE.MeshStandardMaterial({ color: '#f2c6a0', roughness: 0.8, flatShading: true }));
    const boots = this.mat(new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.6, flatShading: true }));
    this.bladeMaterial = this.mat(
      new THREE.MeshStandardMaterial({
        color: '#cfd8e6',
        emissive: '#000000',
        emissiveIntensity: 0,
        roughness: 0.18,
        metalness: 0.92,
      }),
    );
    const hat = this.mat(new THREE.MeshStandardMaterial({ color: '#2f8f83', roughness: 0.8, flatShading: true }));
    const pom = this.mat(new THREE.MeshStandardMaterial({ color: '#fff6e8', roughness: 1, flatShading: true }));
    const scarf = this.mat(new THREE.MeshStandardMaterial({ color: '#ffc23d', roughness: 0.8, flatShading: true }));
    const mitten = this.mat(new THREE.MeshStandardMaterial({ color: '#ffc23d', roughness: 0.9, flatShading: true }));

    this.root.add(this.leanPivot);
    this.leanPivot.add(this.body);

    const legGeo = this.geo(new THREE.BoxGeometry(0.16, 0.62, 0.18));
    legGeo.translate(0, -0.31, 0);
    const bootGeo = this.geo(new THREE.BoxGeometry(0.18, 0.18, 0.32));
    bootGeo.translate(0, -0.66, 0.04);
    const bladeGeo = this.geo(new THREE.BoxGeometry(0.04, 0.055, 0.44));
    bladeGeo.translate(0, -0.77, 0.04);
    for (const [leg, side] of [
      [this.legL, 1],
      [this.legR, -1],
    ] as const) {
      leg.position.set(0.12 * side, 0.8, 0);
      leg.add(this.mesh(legGeo, pants), this.mesh(bootGeo, boots), this.mesh(bladeGeo, this.bladeMaterial));
      this.body.add(leg);
    }

    this.upper.position.set(0, 0.8, 0);
    this.body.add(this.upper);
    const torsoGeo = this.geo(new THREE.CylinderGeometry(0.2, 0.25, 0.62, 6));
    torsoGeo.translate(0, 0.31, 0);
    this.upper.add(this.mesh(torsoGeo, jacket));
    const headGeo = this.geo(new THREE.IcosahedronGeometry(0.17, 0));
    const head = this.mesh(headGeo, skin);
    head.position.set(0, 0.84, 0);
    this.upper.add(head);
    const hatGeo = this.geo(new THREE.ConeGeometry(0.17, 0.3, 6));
    const hatMesh = this.mesh(hatGeo, hat);
    hatMesh.position.set(0, 1.03, -0.02);
    hatMesh.rotation.x = -0.25;
    this.upper.add(hatMesh);
    const pomGeo = this.geo(new THREE.IcosahedronGeometry(0.06, 0));
    const pomMesh = this.mesh(pomGeo, pom);
    pomMesh.position.set(0, 1.18, -0.07);
    this.upper.add(pomMesh);
    const collarGeo = this.geo(new THREE.TorusGeometry(0.15, 0.05, 4, 8));
    const collar = this.mesh(collarGeo, scarf);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.64, 0);
    this.upper.add(collar);

    const armGeo = this.geo(new THREE.BoxGeometry(0.12, 0.5, 0.12));
    armGeo.translate(0, -0.25, 0);
    const handGeo = this.geo(new THREE.IcosahedronGeometry(0.07, 0));
    handGeo.translate(0, -0.53, 0);
    for (const [arm, side] of [
      [this.armL, 1],
      [this.armR, -1],
    ] as const) {
      arm.position.set(0.27 * side, 0.58, 0);
      arm.add(this.mesh(armGeo, jacket), this.mesh(handGeo, mitten));
      this.upper.add(arm);
    }

    const segGeo = this.geo(new THREE.BoxGeometry(0.1, 0.03, SCARF_SEG_LEN));
    for (let i = 0; i < SCARF_SEGMENTS; i++) {
      const seg = this.mesh(segGeo, scarf);
      this.scarfTail.push(seg);
      this.scarfGroup.add(seg);
    }
    for (let i = 0; i <= SCARF_SEGMENTS; i++) this.scarfPoints.push(new THREE.Vector3());
  }

  /** Мгновенно обновляет цвет и свечение лезвий при покупке/экипировке коньков. */
  setBladeStyle(hexColor: string, tier: number): void {
    this.bladeMaterial.color.set(hexColor);
    if (tier >= 3) {
      this.bladeMaterial.emissive.set(hexColor);
      this.bladeMaterial.emissiveIntensity = 0.35 + (tier - 3) * 0.45;
    } else {
      this.bladeMaterial.emissive.set('#000000');
      this.bladeMaterial.emissiveIntensity = 0;
    }
  }

  snapScarf(): void {
    this.root.updateMatrixWorld(true);
    this.upper.localToWorld(this.neck.set(0, 0.66, -0.12));
    for (const p of this.scarfPoints) p.copy(this.neck);
  }

  onJump(): void {
    this.squash = -0.22;
    this.squashVel = 9;
  }

  onLand(impact: number): void {
    this.squashVel -= 2 + clamp(impact, 0, 14) * 0.35;
  }

  update(v: SkaterVisualInput, dt: number): void {
    const d = Math.min(dt, 0.05);
    this.time += d;
    this.root.position.set(v.x, v.y, v.z);
    // Явный визуальный поворот вокруг оси Y: курс движения + воздушное вращение!
    this.root.rotation.y = v.heading + v.spinOffset;

    const wobbling = v.wobble > 0.001;
    const wobbleWave = wobbling ? Math.sin(this.time * 34) * clamp01(v.wobble / 0.25) : 0;

    const airborne = v.state === 'airborne';
    const braking = v.state === 'braking';
    const grinding = v.state === 'grinding';
    const spinningInAir = airborne && Math.abs(v.spinVel) > 1.0;

    // Лёгкий наклон оси вращения и крен корпуса.
    const spinTilt = spinningInAir ? clamp(v.spinVel * 0.015, -0.18, 0.18) : 0;
    this.visualLean = damp(this.visualLean, v.lean + spinTilt + wobbleWave * 0.36, 14, d);
    this.leanPivot.rotation.z = -this.visualLean;

    // Squash & stretch + плотная группировка при вращении в воздухе.
    const target = spinningInAir
      ? -0.13
      : airborne
        ? -0.07
        : grinding
          ? -0.11
          : braking
            ? -0.12
            : -0.03 * clamp01(v.speed / 8);
    const k = 170;
    const c = 13;
    this.squashVel += (-(this.squash - target) * k - this.squashVel * c) * d;
    this.squash += this.squashVel * d;
    this.squash = clamp(this.squash, -0.35, 0.3);
    const sy = 1 + this.squash;
    const sxz = 1 - this.squash * 0.45;
    this.body.scale.set(sxz, sy, sxz);

    const forwardTilt = braking ? -0.25 : spinningInAir ? 0.22 : grinding ? 0.24 : 0.12 + 0.22 * clamp01(v.speed / 10);
    this.upper.rotation.x = damp(this.upper.rotation.x, forwardTilt, 12, d);

    const pushing = v.state === 'grounded' && v.speed > 0.3;
    this.strideCycle += d * (pushing ? 2.2 + v.speed * 0.35 : 0);
    const stride = pushing ? Math.sin(this.strideCycle) * clamp01(v.speed / 5) : 0;
    const legTuck = spinningInAir ? 0.62 : airborne ? 0.42 : grinding ? 0.22 : 0;
    this.legL.rotation.x = damp(this.legL.rotation.x, stride * 0.45 - legTuck, 16, d);
    this.legR.rotation.x = damp(
      this.legR.rotation.x,
      -stride * 0.45 + (grinding ? -0.16 : spinningInAir ? -legTuck * 0.75 : legTuck * 0.4),
      16,
      d,
    );
    this.legL.rotation.z = damp(this.legL.rotation.z, braking || grinding ? 0.18 : spinningInAir ? 0.01 : 0.04, 12, d);
    this.legR.rotation.z = damp(this.legR.rotation.z, braking || grinding ? -0.18 : spinningInAir ? -0.01 : -0.04, 12, d);

    // При вращении в воздухе фигурист группирует руки к груди (как в настоящем акселе/тулупе!), а без вращения балансирует.
    const armSpread = wobbling
      ? 1.45 + wobbleWave * 0.45
      : spinningInAir
        ? 0.18
        : airborne
          ? 1.15
          : grinding
            ? 1.32
            : braking
              ? 1.0
              : 0.25 + 0.25 * v.carve;
    this.armL.rotation.z = damp(this.armL.rotation.z, armSpread, 16, d);
    this.armR.rotation.z = damp(this.armR.rotation.z, -(wobbling ? 1.45 - wobbleWave * 0.45 : armSpread), 16, d);
    const armForward = spinningInAir ? -0.75 : 0;
    this.armL.rotation.x = damp(this.armL.rotation.x, wobbling ? wobbleWave * 0.7 : armForward || -stride * 0.6, 16, d);
    this.armR.rotation.x = damp(this.armR.rotation.x, wobbling ? -wobbleWave * 0.7 : armForward || stride * 0.6, 16, d);

    this.updateScarf(v, d);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.root.clear();
    this.scarfGroup.clear();
  }

  private updateScarf(v: SkaterVisualInput, d: number): void {
    this.root.updateMatrixWorld(true);
    this.upper.localToWorld(this.neck.set(0, 0.66, -0.12));
    const pts = this.scarfPoints;
    const first = pts[0];
    if (!first) return;
    first.copy(this.neck);

    const speed = v.speed;
    const spinFlow = clamp01(Math.abs(v.spinVel) / 8);
    const flow = Math.max(clamp01(speed / 9), spinFlow * 0.85);
    let wx = -Math.sin(v.heading + v.spinOffset);
    let wz = -Math.cos(v.heading + v.spinOffset);
    if (speed > 0.25 && spinFlow < 0.3) {
      wx = -v.vx / speed;
      wz = -v.vz / speed;
    }
    const follow = 1 - Math.exp(-18 * d);
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const p = pts[i];
      if (!prev || !p) continue;
      const flutter = Math.sin(this.time * (9 + i * 2.5) + i * 1.3) * (0.05 + 0.1 * flow) * i;
      const back = 0.25 + 0.75 * flow;
      const down = 1 - flow * 0.85 + (v.vy > 0 ? -0.3 : 0.2) * (v.state === 'airborne' ? 1 : 0);
      this.tmp.set(wx * back - wz * flutter, -Math.max(0.05, down), wz * back + wx * flutter);
      this.tmp.normalize().multiplyScalar(SCARF_SEG_LEN).add(prev);
      p.lerp(this.tmp, follow);
      this.tmp2.subVectors(p, prev);
      const len = this.tmp2.length();
      if (len > 1e-5) p.copy(prev).addScaledVector(this.tmp2, SCARF_SEG_LEN / len);
    }
    for (let i = 0; i < SCARF_SEGMENTS; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const seg = this.scarfTail[i];
      if (!a || !b || !seg) continue;
      seg.position.addVectors(a, b).multiplyScalar(0.5);
      seg.lookAt(b);
    }
  }

  private geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private mat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = true;
    return mesh;
  }
}
