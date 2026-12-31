import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SkaterState } from '../../shared/types';
import { clamp, clamp01, damp, lerp } from '../../shared/math';

/**
 * Low-Poly фигуристка:
 * - Рыжие волосы-каре (#C85A32 / #D96B38) с живыми прядями, колышущимися на ветру.
 * - Вязаная тёмно-коричневая шапка-повязка (#3D2B24), объёмное длинное пальто-тедди (#4A5A50) с поясом,
 *   тёмные зимние брюки (#252A2E) и массивный длинный полосатый шарф (#A84A2F / #3A2822 / #5B6D70).
 * - Стильный боковой гринд (разворот таза и корпуса на ~70°, глубокий присед, сведённые параллельные коньки,
 *   баланс руками и плавный вход/выход за ~80 мс).
 * - Сшитые vertex-colored геометрии костей + InstancedMesh шарфа экономят ~20 draw calls.
 */

const SCARF_SEGMENTS = 6;
const SCARF_SEG_LEN = 0.21;
const SCARF_STRIPE_COLORS = ['#A84A2F', '#3A2822', '#5B6D70', '#A84A2F', '#3A2822', '#5B6D70'] as const;

function paint(raw: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw;
  if (g !== raw) raw.dispose();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const count = g.getAttribute('position').count;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.computeVertexNormals();
  return g;
}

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
  readonly scarfGroup = new THREE.Group();

  private readonly leanPivot = new THREE.Group();
  private readonly grindYawPivot = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly upper = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly hairLockL = new THREE.Group();
  private readonly hairLockR = new THREE.Group();
  private readonly hairBack = new THREE.Group();

  private readonly clothMat: THREE.MeshStandardMaterial;
  private readonly bladeMaterial: THREE.MeshStandardMaterial;
  private readonly scarfInstanced: THREE.InstancedMesh;
  private readonly scarfPoints: THREE.Vector3[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private squash = 0;
  private squashVel = 0;
  private strideCycle = 0;
  private visualLean = 0;
  private grindBlend = 0;
  private hairSway = 0;
  private time = 0;

  // Scratch-объекты (0 аллокаций в update).
  private readonly neck = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly segMid = new THREE.Vector3();
  private readonly segDir = new THREE.Vector3();
  private readonly segScale = new THREE.Vector3(1, 1, 1);
  private readonly segQuat = new THREE.Quaternion();
  private readonly segMat = new THREE.Matrix4();
  private readonly forwardAxis = new THREE.Vector3(0, 0, 1);

  constructor() {
    this.clothMat = this.mat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.03,
        flatShading: true,
      }),
    );
    this.bladeMaterial = this.mat(
      new THREE.MeshStandardMaterial({
        color: '#cfd8e6',
        emissive: '#000000',
        emissiveIntensity: 0,
        roughness: 0.18,
        metalness: 0.92,
      }),
    );

    this.root.add(this.leanPivot);
    this.leanPivot.add(this.grindYawPivot);
    this.grindYawPivot.add(this.body);

    // 1. Ноги: тёмные зимние брюки (#252A2E) + ботинки коньков + лезвия.
    const pantPart = paint(new THREE.CylinderGeometry(0.085, 0.072, 0.58, 6), '#252A2E');
    pantPart.translate(0, -0.29, 0);
    const bootPart = paint(new THREE.BoxGeometry(0.165, 0.17, 0.31), '#EDE6DC');
    bootPart.translate(0, -0.65, 0.04);
    const solePart = paint(new THREE.BoxGeometry(0.17, 0.035, 0.32), '#3D2B24');
    solePart.translate(0, -0.74, 0.04);
    const mergedLegGeo = this.geo(mergeGeometries([pantPart, bootPart, solePart], false)!);
    pantPart.dispose();
    bootPart.dispose();
    solePart.dispose();

    const bladeGeo = this.geo(new THREE.BoxGeometry(0.038, 0.055, 0.43));
    bladeGeo.translate(0, -0.775, 0.04);

    for (const [leg, side] of [
      [this.legL, 1],
      [this.legR, -1],
    ] as const) {
      leg.position.set(0.115 * side, 0.8, 0);
      leg.add(this.mesh(mergedLegGeo, this.clothMat), this.mesh(bladeGeo, this.bladeMaterial));
      this.body.add(leg);
    }

    // 2. Верх: длинное объёмное пальто-тедди (#4A5A50) с поясом, голова, вязаная повязка/шапка (#3D2B24) и рыжее каре.
    this.upper.position.set(0, 0.8, 0);
    this.body.add(this.upper);

    const upperParts: THREE.BufferGeometry[] = [];
    // Длинная расклёшенная пола пальто-тедди (закрывает бёдра)
    const coatSkirt = paint(new THREE.CylinderGeometry(0.24, 0.31, 0.34, 7), '#4A5A50');
    coatSkirt.translate(0, -0.05, -0.01);
    upperParts.push(coatSkirt);

    // Объёмный верх пальто-тедди
    const coatTorso = paint(new THREE.CylinderGeometry(0.215, 0.255, 0.56, 7), '#4A5A50');
    coatTorso.translate(0, 0.34, 0);
    upperParts.push(coatTorso);

    // Уютные лацканы пальто
    const lapel = paint(new THREE.CylinderGeometry(0.225, 0.205, 0.16, 7), '#56685D');
    lapel.translate(0, 0.54, 0.015);
    upperParts.push(lapel);

    // Тёмный пояс на талии + тёплая пряжка
    const belt = paint(new THREE.CylinderGeometry(0.252, 0.258, 0.075, 7), '#2E211C');
    belt.translate(0, 0.13, 0);
    upperParts.push(belt);
    const buckle = paint(new THREE.BoxGeometry(0.085, 0.085, 0.05), '#D4A359');
    buckle.translate(0, 0.13, 0.245);
    upperParts.push(buckle);

    // Массивный полосатый хомут шарфа вокруг шеи
    const collarA = paint(new THREE.TorusGeometry(0.165, 0.062, 5, 9), '#A84A2F');
    collarA.rotateX(Math.PI / 2 + 0.08);
    collarA.translate(0, 0.63, 0.01);
    upperParts.push(collarA);
    const collarB = paint(new THREE.TorusGeometry(0.155, 0.052, 5, 9), '#5B6D70');
    collarB.rotateX(Math.PI / 2 - 0.06);
    collarB.translate(0, 0.68, -0.01);
    upperParts.push(collarB);

    // Лицо и голова
    const head = paint(new THREE.IcosahedronGeometry(0.168, 1), '#F3C7A4');
    head.translate(0, 0.85, 0.01);
    upperParts.push(head);

    // Рыжая чёлка и верх волос (#D96B38)
    const bangs = paint(new THREE.BoxGeometry(0.24, 0.075, 0.12), '#D96B38');
    bangs.rotateX(0.18);
    bangs.translate(0, 0.94, 0.115);
    upperParts.push(bangs);

    // Вязаная тёмно-коричневая шапка-повязка (#3D2B24)
    const headband = paint(new THREE.CylinderGeometry(0.186, 0.182, 0.115, 8), '#3D2B24');
    headband.rotateX(-0.12);
    headband.translate(0, 0.96, -0.01);
    upperParts.push(headband);
    const beanieCrown = paint(new THREE.ConeGeometry(0.175, 0.21, 8), '#3D2B24');
    beanieCrown.rotateX(-0.24);
    beanieCrown.translate(0, 1.08, -0.035);
    upperParts.push(beanieCrown);

    const mergedUpperGeo = this.geo(mergeGeometries(upperParts, false)!);
    upperParts.forEach((p) => p.dispose());
    this.upper.add(this.mesh(mergedUpperGeo, this.clothMat));

    // 3. Живые пряди рыжего каре (#C85A32 / #D96B38), выглядывающие из-под шапки и колышущиеся на ветру.
    const sideLockA = paint(new THREE.BoxGeometry(0.075, 0.25, 0.13), '#C85A32');
    sideLockA.translate(0, -0.12, 0.01);
    const sideLockB = paint(new THREE.BoxGeometry(0.06, 0.2, 0.1), '#D96B38');
    sideLockB.rotateZ(0.12);
    sideLockB.translate(0.015, -0.15, 0.05);
    const sideLockGeo = this.geo(mergeGeometries([sideLockA, sideLockB], false)!);
    sideLockA.dispose();
    sideLockB.dispose();

    this.hairLockL.position.set(0.155, 0.91, 0.01);
    this.hairLockL.add(this.mesh(sideLockGeo, this.clothMat));
    this.hairLockR.position.set(-0.155, 0.91, 0.01);
    this.hairLockR.scale.x = -1;
    this.hairLockR.add(this.mesh(sideLockGeo, this.clothMat));

    const backHairA = paint(new THREE.BoxGeometry(0.3, 0.24, 0.095), '#C85A32');
    backHairA.translate(0, -0.11, 0);
    const backHairB = paint(new THREE.BoxGeometry(0.24, 0.16, 0.08), '#D96B38');
    backHairB.translate(0, -0.18, -0.015);
    const backHairGeo = this.geo(mergeGeometries([backHairA, backHairB], false)!);
    backHairA.dispose();
    backHairB.dispose();

    this.hairBack.position.set(0, 0.91, -0.145);
    this.hairBack.add(this.mesh(backHairGeo, this.clothMat));
    this.upper.add(this.hairLockL, this.hairLockR, this.hairBack);

    // 4. Объёмные рукава пальто-тедди (#4A5A50) + тёплые варежки (#A84A2F).
    const sleevePart = paint(new THREE.CylinderGeometry(0.072, 0.082, 0.46, 6), '#4A5A50');
    sleevePart.translate(0, -0.23, 0);
    const cuffPart = paint(new THREE.CylinderGeometry(0.085, 0.085, 0.065, 6), '#56685D');
    cuffPart.translate(0, -0.45, 0);
    const mittenPart = paint(new THREE.IcosahedronGeometry(0.072, 0), '#A84A2F');
    mittenPart.translate(0, -0.53, 0);
    const mergedArmGeo = this.geo(mergeGeometries([sleevePart, cuffPart, mittenPart], false)!);
    sleevePart.dispose();
    cuffPart.dispose();
    mittenPart.dispose();

    for (const [arm, side] of [
      [this.armL, 1],
      [this.armR, -1],
    ] as const) {
      arm.position.set(0.275 * side, 0.57, 0);
      arm.add(this.mesh(mergedArmGeo, this.clothMat));
      this.upper.add(arm);
    }

    // 5. Массивный длинный полосатый шарф (1 InstancedMesh на 6 сегментов: терракота / коричневый / серо-бирюзовый).
    const segGeo = this.geo(new THREE.BoxGeometry(0.15, 0.048, SCARF_SEG_LEN * 1.06));
    const scarfMat = this.mat(
      new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.02, flatShading: true }),
    );
    this.scarfInstanced = new THREE.InstancedMesh(segGeo, scarfMat, SCARF_SEGMENTS);
    this.scarfInstanced.castShadow = true;
    this.scarfInstanced.frustumCulled = false;
    const col = new THREE.Color();
    for (let i = 0; i < SCARF_SEGMENTS; i++) {
      col.set(SCARF_STRIPE_COLORS[i % SCARF_STRIPE_COLORS.length]!);
      this.scarfInstanced.setColorAt(i, col);
    }
    if (this.scarfInstanced.instanceColor) this.scarfInstanced.instanceColor.needsUpdate = true;
    this.scarfGroup.add(this.scarfInstanced);

    for (let i = 0; i <= SCARF_SEGMENTS; i++) this.scarfPoints.push(new THREE.Vector3());
  }

  /** Мгновенно обновляет цвет и свечение лезвий при покупке/экипировке коньков. */
  setBladeStyle(hexColor: string, tier: number): void {
    this.bladeMaterial.color.set(hexColor);
    if (tier >= 3) {
      this.bladeMaterial.emissive.set(hexColor);
      this.bladeMaterial.emissiveIntensity = 0.4 + (tier - 3) * 0.45;
    } else {
      this.bladeMaterial.emissive.set('#000000');
      this.bladeMaterial.emissiveIntensity = 0;
    }
  }

  snapScarf(): void {
    this.root.updateMatrixWorld(true);
    this.upper.localToWorld(this.neck.set(0, 0.65, -0.14));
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
    this.root.rotation.y = v.heading + v.spinOffset;

    const wobbling = v.wobble > 0.001;
    const wobbleWave = wobbling ? Math.sin(this.time * 34) * clamp01(v.wobble / 0.25) : 0;

    const airborne = v.state === 'airborne';
    const braking = v.state === 'braking';
    const grinding = v.state === 'grinding';
    const spinningInAir = airborne && Math.abs(v.spinVel) > 1.0;

    // Плавный вход/выход в стильный боковой гринд за ~80 мс (lambda = 28 → tau ≈ 36 мс).
    this.grindBlend = damp(this.grindBlend, grinding ? 1 : 0, 28, d);
    const gb = this.grindBlend;

    // Разворот таза и корпуса боком к перилу (~70° = 1.22 рад) + глубокий присед на согнутых коленях.
    this.grindYawPivot.rotation.y = gb * 1.22;
    this.grindYawPivot.position.y = -0.11 * gb;

    const spinTilt = spinningInAir ? clamp(v.spinVel * 0.015, -0.18, 0.18) : 0;
    this.visualLean = damp(this.visualLean, v.lean + spinTilt + wobbleWave * 0.36, 14, d);
    this.leanPivot.rotation.z = -this.visualLean;

    // Squash & stretch
    const target = spinningInAir
      ? -0.13
      : airborne
        ? -0.07
        : grinding
          ? -0.08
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

    // Торс: лёгкий контр-разворот головы/груди вдоль перил во время бокового гринда.
    const forwardTilt = braking ? -0.25 : spinningInAir ? 0.22 : lerp(0.12 + 0.22 * clamp01(v.speed / 10), 0.28, gb);
    this.upper.rotation.x = damp(this.upper.rotation.x, forwardTilt, 12, d);
    this.upper.rotation.y = -0.34 * gb;

    // Ноги: на гринде обе ступни сведены близко и параллельно друг другу с глубоким сгибом коленей!
    const hipHalfX = lerp(0.115, 0.058, gb);
    this.legL.position.x = hipHalfX;
    this.legR.position.x = -hipHalfX;
    this.legL.position.z = 0.035 * gb;
    this.legR.position.z = -0.035 * gb;

    const pushing = v.state === 'grounded' && v.speed > 0.3;
    this.strideCycle += d * (pushing ? 2.2 + v.speed * 0.35 : 0);
    const stride = pushing ? Math.sin(this.strideCycle) * clamp01(v.speed / 5) : 0;
    const airTuck = spinningInAir ? 0.62 : airborne ? 0.42 : 0;

    const legTargetL = lerp(stride * 0.45 - airTuck, -0.44, gb);
    const legTargetR = lerp(-stride * 0.45 + (spinningInAir ? -airTuck * 0.75 : airTuck * 0.4), -0.4, gb);
    this.legL.rotation.x = damp(this.legL.rotation.x, legTargetL, 18, d);
    this.legR.rotation.x = damp(this.legR.rotation.x, legTargetR, 18, d);

    const legSplay = braking ? 0.18 : spinningInAir ? 0.01 : lerp(0.035, 0.015, gb);
    this.legL.rotation.z = damp(this.legL.rotation.z, legSplay, 16, d);
    this.legR.rotation.z = damp(this.legR.rotation.z, -legSplay, 16, d);

    // Руки: широкое балансирование с лёгким покачиванием на гринде, группировка к груди во вращении.
    const grindSway = Math.sin(this.time * 6.8) * 0.14 * gb;
    const baseSpread = wobbling
      ? 1.45 + wobbleWave * 0.45
      : spinningInAir
        ? 0.18
        : airborne
          ? 1.15
          : braking
            ? 1.0
            : 0.24 + 0.24 * v.carve;
    const armSpreadL = lerp(baseSpread, 1.38 + grindSway, gb);
    const armSpreadR = lerp(wobbling ? 1.45 - wobbleWave * 0.45 : baseSpread, 1.38 - grindSway, gb);
    this.armL.rotation.z = damp(this.armL.rotation.z, armSpreadL, 16, d);
    this.armR.rotation.z = damp(this.armR.rotation.z, -armSpreadR, 16, d);

    const armForward = spinningInAir ? -0.75 : 0;
    const armPitchL = lerp(wobbling ? wobbleWave * 0.7 : armForward || -stride * 0.6, 0.18 - grindSway * 0.8, gb);
    const armPitchR = lerp(wobbling ? -wobbleWave * 0.7 : armForward || stride * 0.6, -0.18 + grindSway * 0.8, gb);
    this.armL.rotation.x = damp(this.armL.rotation.x, armPitchL, 16, d);
    this.armR.rotation.x = damp(this.armR.rotation.x, armPitchR, 16, d);

    // Живое колыхание прядей рыжего каре от скорости, ветра и прыжков.
    const flow = clamp01(v.speed / 10);
    const airHairLift = airborne ? clamp(-v.vy * 0.05, -0.28, 0.35) : 0;
    const gust = Math.sin(this.time * (7.5 + flow * 5)) * (0.04 + 0.11 * flow);
    this.hairSway = damp(this.hairSway, flow * 0.28 + airHairLift, 12, d);
    this.hairLockL.rotation.x = -this.hairSway * 0.75 + gust;
    this.hairLockR.rotation.x = -this.hairSway * 0.75 - gust * 0.8;
    this.hairLockL.rotation.z = 0.08 + flow * 0.12 + Math.abs(gust) * 0.5;
    this.hairLockR.rotation.z = -(0.08 + flow * 0.12 + Math.abs(gust) * 0.5);
    this.hairBack.rotation.x = this.hairSway + Math.sin(this.time * 9.2) * (0.03 + 0.08 * flow);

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
    this.upper.localToWorld(this.neck.set(0, 0.65, -0.14));
    const pts = this.scarfPoints;
    const first = pts[0];
    if (!first) return;
    first.copy(this.neck);

    const speed = v.speed;
    const spinFlow = clamp01(Math.abs(v.spinVel) / 8);
    const flow = Math.max(clamp01(speed / 9), spinFlow * 0.85);
    const bodyYaw = v.heading + v.spinOffset + this.grindBlend * 0.6;
    let wx = -Math.sin(bodyYaw);
    let wz = -Math.cos(bodyYaw);
    if (speed > 0.25 && spinFlow < 0.3) {
      wx = -v.vx / speed;
      wz = -v.vz / speed;
    }
    const follow = 1 - Math.exp(-17 * d);
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const p = pts[i];
      if (!prev || !p) continue;
      const flutter = Math.sin(this.time * (8.5 + i * 2.1) + i * 1.15) * (0.05 + 0.11 * flow) * i * 0.8;
      const back = 0.28 + 0.74 * flow;
      const down = 1 - flow * 0.84 + (v.vy > 0 ? -0.28 : 0.2) * (v.state === 'airborne' ? 1 : 0);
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
      if (!a || !b) continue;
      this.segMid.addVectors(a, b).multiplyScalar(0.5);
      this.segDir.subVectors(b, a);
      if (this.segDir.lengthSq() > 1e-8) {
        this.segDir.normalize();
        this.segQuat.setFromUnitVectors(this.forwardAxis, this.segDir);
      }
      this.segMat.compose(this.segMid, this.segQuat, this.segScale);
      this.scarfInstanced.setMatrixAt(i, this.segMat);
    }
    this.scarfInstanced.instanceMatrix.needsUpdate = true;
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
